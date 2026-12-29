import { randomUUID } from "node:crypto";
import type { SupportedLang, TeamDirectory } from "@sasha/business-config";
import type { DbClient } from "@sasha/db/client";
import {
  addSuppression,
  isSuppressed,
  removeSuppression,
} from "@sasha/db/contact-suppressions";
import {
  claimNotice,
  countOwnerRequestsSent,
  markOwnerRequestSent,
  noticeSentAt,
  releaseNotice,
  saveOwnerRequest,
  STOP_NOTICE,
} from "@sasha/db/owner-requests";
import { getFeatureSwitches } from "@sasha/db/settings";
import type { IncomingMessage } from "../conversation/types.js";
import { buildSystemPrompt } from "../conversation/system-prompt.js";
import { render, type Edits } from "../conversation/instruction.js";
import { TEXTS } from "../conversation/texts.js";
import {
  buildTurnContext,
  appendTurnContext,
} from "../conversation/turn-context.js";
import { gatherModuleTools } from "../conversation/gather-tools.js";
import { sanitizeAndWrapUserMessage } from "../conversation/sanitize-user-input.js";
import { filterAiOutput } from "../conversation/filter-ai-output.js";
import { enforceForbiddenTerms } from "../conversation/forbidden-terms.js";
import type { BotInstance, InstanceId } from "../instances/types.js";
import {
  FIXED_MESSAGES,
  fallbackReply,
  guessLang,
  inLanguage,
  languageQuestion,
  notPassedOnThis,
  reachDirectly,
  requestNotice,
  soleLang,
  stopNotice,
  turnLimitNotice,
  type Bilingual,
} from "../messages.js";
import type { ChannelKind, PinoLike, Lang, Turn } from "../modules/types.js";
import { activeFor, isOn, type Started } from "../modules/index.js";
import { createSessionCloser } from "../modules/session-close/index.js";
import { resolveInstance } from "../routing/instance-router.js";
import type { AiResponse } from "../services/ai/types.js";
import {
  recordAiCall,
  type ICountedAiClient,
} from "../services/ai-call-log.js";
import type { IBudgetGuard } from "../services/budget/types.js";
import { chatIdToPhone, phoneToChatId } from "../services/channel/chat-id.js";
import type { IChannelClient } from "../services/channel/types.js";
import type { IClientStore } from "../services/client-store/types.js";
import { optOutCommand, optOutLang } from "../services/opt-out.js";
import { safeError } from "../utils/safe-error.js";
import { createStopRecorder } from "../modules/stop-request/index.js";
import { createRequestRecorder } from "../modules/owner-request/index.js";
import { buildIntroduction } from "../modules/persona-identity/prompt.js";
import type { ISessionStore, Session } from "../services/session/types.js";
import type { Transcribe } from "../services/transcription.js";
import {
  answerLang,
  detectLang,
  keepsLang,
  tellsNoLanguage,
  lastWish,
  wishedLang,
} from "../utils/lang-detect.js";
import { normalizePhone } from "../utils/phone.js";

export interface HandlerDeps {
  db: DbClient;
  channelClient: IChannelClient;
  aiClient: ICountedAiClient;
  sessionStore: ISessionStore;
  clientStore: IClientStore;
  budgetGuard: IBudgetGuard;
  /** Must hold "main", the customers' channel. */
  instances: Record<InstanceId, BotInstance>;
  team: TeamDirectory;
  /** The business's own texts, as this message began with them. */
  edits: Edits;
  /** The started modules. */
  modules: Started[];
  transcribe?: Transcribe;
  log: PinoLike;
  ownerRequestsPerHour: number;
  userInputMaxChars: number;
  outputMaxChars: number;
}

/** How many earlier messages the model reads, unless the channel says. */
const HISTORY_MESSAGES = 20;
const MAX_TOOL_STEPS = 3;
/** Between the clock of WhatsApp's timestamps and the database's. */
const CLOCK_SLACK_MS = 5_000;
const LANGUAGE_NAMES = new Intl.DisplayNames(["en"], { type: "language" });

/** A step whose failure must not lose the answer. */
async function safe(
  step: string,
  log: PinoLike,
  run: () => Promise<unknown>
): Promise<void> {
  try {
    await run();
  } catch (err) {
    log.warn({ step, error: safeError(err) }, "step failed");
  }
}

export async function send(
  deps: Pick<HandlerDeps, "channelClient" | "log">,
  chatId: string,
  text: string
): Promise<boolean> {
  const result = await deps.channelClient.sendMessage(chatId, text);
  if (!result.success) {
    deps.log.warn({ error: result.error }, "reply was not sent");
  }
  return result.success;
}

/** A sentence of ours, sent and kept in the history. */
export async function sendFixed(
  deps: HandlerDeps,
  session: Session,
  said: string,
  reply: string
): Promise<void> {
  await send(deps, session.chatId, reply);
  await safe("history", deps.log, async () => {
    await deps.sessionStore.appendMessage(session.key, {
      role: "user",
      content: said,
    });
    await deps.sessionStore.appendMessage(session.key, {
      role: "assistant",
      content: reply,
    });
    await deps.sessionStore.touchSession(session.key);
  });
}

/**
 * Never throws. When something of ours is down before an answer exists, the
 * person is told to write again.
 */
export async function handleIncomingMessage(
  msg: IncomingMessage,
  deps: HandlerDeps
): Promise<void> {
  try {
    await answer(msg, deps);
  } catch (err) {
    deps.log.error({ error: safeError(err) }, "message was not handled");
    await send(
      deps,
      msg.chatId,
      fallbackReply(
        deps.edits,
        soleLang(deps.instances["main"]!.business) ?? guessLang(msg.text),
        deps.instances["main"]!.business
      )
    );
  }
}

/** What the person wrote earlier in this conversation. */
async function said(deps: HandlerDeps, session: Session): Promise<string[]> {
  const history = await deps.sessionStore.getHistory(session.key);
  return history.filter((m) => m.role === "user").map((m) => m.content);
}

/** The opt-out code leaves the team alone: its words go to the model. */
export function isTeamPhone(from: string, team: HandlerDeps["team"]): boolean {
  const phone = normalizePhone(from);
  return (
    team.phonesWithRole("admin").includes(phone) ||
    team.phonesWithRole("worker").includes(phone)
  );
}

/** True when the message was a request to stop or to start again. */
async function handleOptOut(
  msg: IncomingMessage,
  session: Session,
  deps: HandlerDeps
): Promise<boolean> {
  const phone = normalizePhone(msg.from);
  const command = optOutCommand(msg.text);
  if (!command || isTeamPhone(phone, deps.team)) return false;

  const stopped = await isSuppressed(deps.db, phone);
  // "start" from someone who never stopped is an ordinary message.
  if (command === "resume" && !stopped) return false;
  const { business } = deps.instances["main"]!;
  const spoken = session.detectedLang;
  // Words of another language name it. Hebrew and English ones do not decide:
  // "stop" and "start" are what our sentences ask everyone to type.
  const words = optOutLang(msg.text);
  const theirs =
    words !== "he" &&
    words !== "en" &&
    (business.supportedLangs?.includes(words!) ?? true)
      ? words
      : null;
  const lang =
    soleLang(business) ??
    theirs ??
    lastWish(
      [...(await said(deps, session)), msg.text],
      business.supportedLangs
    ) ??
    (spoken && keepsLang(msg.text)
      ? spoken
      : answerLang(msg.text, spoken ?? business.defaultLang));
  if (command === "resume") {
    await removeSuppression(deps.db, phone);
    await sendFixed(
      deps,
      session,
      msg.text,
      inLanguage(FIXED_MESSAGES.resumed, lang, business)
    );
    return true;
  }
  // Confirmed once; a second "stop" gets silence.
  if (stopped) return true;
  await sendFixed(deps, session, msg.text, await saveStop(msg, deps, lang));
  return true;
}

/** Saves the wish, tells the owner, and returns the confirmation to send. */
async function saveStop(
  msg: IncomingMessage,
  deps: HandlerDeps,
  lang: string
): Promise<string> {
  const phone = normalizePhone(msg.from);
  await addSuppression(deps.db, phone, "asked in chat");
  await noticeOfStop(msg, deps);
  return inLanguage(
    FIXED_MESSAGES.stopped,
    lang,
    deps.instances["main"]!.business
  );
}

/**
 * Stopping and starting again and again must not fill the owner's phone: one
 * notice an hour for one person.
 */
async function noticeOfStop(
  msg: IncomingMessage,
  deps: HandlerDeps
): Promise<void> {
  const phone = normalizePhone(msg.from);
  // When it cannot be counted, the owner hears it rather than not.
  let due = true;
  await safe("stop notice count", deps.log, async () => {
    const since = new Date(Date.now() - HOUR);
    due = await claimNotice(deps.db, phone, STOP_NOTICE, since);
  });
  if (!due) return;
  const main = deps.instances["main"]!;
  const told = await tellOwners(
    deps,
    stopNotice(main.business.defaultLang, chatIdToPhone(msg.chatId))
  );
  if (told) return;
  deps.log.warn({}, "owner not told of a stop request");
  await safe("stop notice release", deps.log, () =>
    releaseNotice(deps.db, phone, STOP_NOTICE)
  );
}

/** True when the message was taken for at least one owner. */
async function tellOwners(deps: HandlerDeps, text: string): Promise<boolean> {
  let told = false;
  for (const admin of deps.team.phonesWithRole("admin")) {
    const result = await deps.channelClient.sendOwnerNotice(
      phoneToChatId(admin),
      text
    );
    told ||= result.success;
  }
  return told;
}

const HOUR = 3_600_000;

/** How long a conversation at its reply limit is left unanswered. */
const TURN_LIMIT_PAUSE_MS = HOUR;
/** Says since when a conversation is at its limit. */
const turnLimitKey = (conversationId: string): string =>
  `turn-limit|${conversationId}`;
/** Says that the owner heard of it. */
const turnLimitToldKey = (conversationId: string): string =>
  `turn-limit-told|${conversationId}`;
/** A turn under these keys is taken once and never again. */
const ONCE = new Date(0);

/**
 * For a message to a conversation at its reply limit. Tells the owner of a
 * customer's once, trying again while that fails, and returns the sentence for
 * the person: the first time only, null after it.
 */
async function atTurnLimit(
  msg: IncomingMessage,
  session: Session,
  deps: HandlerDeps,
  customer: boolean,
  lang: string
): Promise<string | null> {
  const phone = normalizePhone(msg.from);
  const { business } = deps.instances["main"]!;
  const mark = turnLimitKey(session.conversationId);
  const first = await claimNotice(deps.db, phone, mark, ONCE);
  const toldKey = turnLimitToldKey(session.conversationId);
  let told = false;
  if (customer && (await claimNotice(deps.db, phone, toldKey, ONCE))) {
    told = await tellOwners(
      deps,
      turnLimitNotice(business.defaultLang, chatIdToPhone(msg.chatId))
    );
    if (!told) {
      deps.log.warn({}, "owner not told of the turn limit");
      await safe("turn limit release", deps.log, () =>
        releaseNotice(deps.db, phone, toldKey)
      );
    }
  }
  if (!first) return null;
  if (told) return inLanguage(FIXED_MESSAGES.turnLimit, lang, business);
  const { contact } = business;
  return [
    inLanguage(FIXED_MESSAGES.turnLimitNotTold, lang, business),
    contact ? reachDirectly(lang, contact, business) : null,
  ]
    .filter(Boolean)
    .join(" ");
}

/**
 * Where this conversation is with the pause at its reply limit: null when it
 * never reached the limit, or that cannot be read.
 */
async function turnLimitPause(
  from: string,
  session: Session,
  deps: HandlerDeps
): Promise<"running" | "over" | null> {
  let pause: "running" | "over" | null = null;
  await safe("turn limit mark", deps.log, async () => {
    const at = await noticeSentAt(
      deps.db,
      normalizePhone(from),
      turnLimitKey(session.conversationId)
    );
    if (at === null) return;
    pause =
      Date.now() - at.getTime() < TURN_LIMIT_PAUSE_MS ? "running" : "over";
  });
  return pause;
}

/** True in the hour of silence after this conversation's reply limit. */
export async function inTurnLimitPause(
  from: string,
  session: Session,
  deps: HandlerDeps
): Promise<boolean> {
  // A completed conversation starts anew with the next message: no pause.
  return (
    session.status === "active" &&
    (await turnLimitPause(from, session, deps)) === "running"
  );
}

interface Passed {
  /** How many reached the owner. */
  sent: number;
  /** Saved, over the owner's limit for this person. */
  held: number;
  /** Not saved, or the owner could not be told. */
  failed: string[];
}

/**
 * Saves every request, then tells the owner in one notice, up to the hourly
 * limit. A saved one that was not sent stays marked as not sent.
 */
async function passToOwner(
  msg: IncomingMessage,
  deps: HandlerDeps,
  requests: string[]
): Promise<Passed> {
  const phone = normalizePhone(msg.from);
  let used = 0;
  try {
    used = await countOwnerRequestsSent(
      deps.db,
      phone,
      new Date(Date.now() - HOUR)
    );
  } catch (err) {
    deps.log.warn({ error: safeError(err) }, "requests not counted");
  }
  const failed: string[] = [];
  const saved: { id: number; request: string }[] = [];
  for (const request of requests) {
    try {
      const id = await saveOwnerRequest(deps.db, phone, request);
      saved.push({ id, request });
    } catch (err) {
      deps.log.error({ error: safeError(err) }, "owner not told of a request");
      failed.push(request);
    }
  }
  const now = saved.slice(0, Math.max(0, deps.ownerRequestsPerHour - used));
  const held = saved.length - now.length;
  if (held > 0) deps.log.info({ held }, "requests over the hourly limit");
  if (now.length === 0) return { sent: 0, held, failed };

  const told = await tellOwners(
    deps,
    requestNotice(
      deps.instances["main"]!.business.defaultLang,
      chatIdToPhone(msg.chatId),
      now.map((s) => s.request)
    )
  );
  if (!told) {
    deps.log.warn({}, "owner not told of a request");
    failed.push(...now.map((s) => s.request));
    return { sent: 0, held, failed };
  }
  for (const { id } of now) {
    await safe("request mark", deps.log, () =>
      markOwnerRequestSent(deps.db, id)
    );
  }
  return { sent: now.length, held, failed };
}

/**
 * The model saw a wish to stop. She says it is done only when it was saved;
 * empty when it had been confirmed before.
 */
async function saveStopFromModel(
  msg: IncomingMessage,
  deps: HandlerDeps,
  lang: string
): Promise<string> {
  try {
    if (await isSuppressed(deps.db, normalizePhone(msg.from))) return "";
    return await saveStop(msg, deps, lang);
  } catch (err) {
    deps.log.error({ error: safeError(err) }, "stop request not saved");
    return inLanguage(
      FIXED_MESSAGES.stopNotSaved,
      lang,
      deps.instances["main"]!.business
    );
  }
}

/** False while the owner has switched the AI conversation off: nobody is answered. */
export async function aiSwitchedOn(deps: HandlerDeps): Promise<boolean> {
  try {
    return (await getFeatureSwitches(deps.db)).aiConversationEnabled;
  } catch (err) {
    deps.log.warn(
      { error: safeError(err) },
      "the AI switch cannot be read, taken as on"
    );
    return true;
  }
}

/** The owner's and the team's channels by their id; every other is customers'. */
function audienceOf({ id }: BotInstance): ChannelKind {
  return id === "owner" || id === "worker" ? id : "customer";
}

/** The started modules that are on for this channel, asked at every turn. */
function running(turn: Turn, deps: HandlerDeps): Started[] {
  const { business } = turn.instance;
  const audience = audienceOf(turn.instance);
  return deps.modules.filter(
    (m) => isOn(m, business) && m.module.channels.includes(audience)
  );
}

/** What the first module that wants this message makes of it. */
async function intercept(
  turn: Turn,
  modules: Started[]
): Promise<false | "handled" | "silence"> {
  for (const { runtime } of modules) {
    const taken = await runtime.intercept?.(turn);
    if (taken) return taken;
  }
  return false;
}

/** As `intercept`; the words are kept before its failure goes on. */
async function interceptOrKeep(
  turn: Turn,
  modules: Started[],
  log: PinoLike,
  keep: () => Promise<void>
): Promise<false | "handled" | "silence"> {
  try {
    return await intercept(turn, modules);
  } catch (err) {
    await safe("history", log, keep);
    throw err;
  }
}

/**
 * For a message without words, which gets a sentence of ours and no model: true
 * when a module has the conversation, and then she says nothing. `record` stands
 * for the message in the history; null keeps nothing.
 */
export async function heldByModule(
  msg: IncomingMessage,
  session: Session,
  deps: HandlerDeps,
  record: string | null
): Promise<boolean> {
  const instance = await resolveInstance(
    msg.text,
    session.key,
    session.instanceId,
    { instances: deps.instances, sessionStore: deps.sessionStore },
    msg.from
  );
  const turn: Turn = { message: msg, session, instance };
  const keep = async (): Promise<void> => {
    if (record === null) return;
    await deps.sessionStore.appendMessage(session.key, {
      role: "user",
      content: record,
    });
    await deps.sessionStore.touchSession(session.key);
  };
  const modules = running(turn, deps);
  const taken = await interceptOrKeep(turn, modules, deps.log, keep);
  if (taken === "silence") await safe("history", deps.log, keep);
  return taken !== false;
}

/**
 * True when she is silent to this person on purpose: the AI conversation is
 * switched off, the reply limit pause is running, or a module has the
 * conversation. Keeps nothing of the message and only reads the session: one
 * who has none is in no pause and held by no module.
 */
export async function silentOnPurpose(
  from: string,
  chatId: string,
  deps: HandlerDeps
): Promise<boolean> {
  if (!(await aiSwitchedOn(deps))) return true;
  const session = await deps.sessionStore.find({ phoneNumber: from, chatId });
  if (!session) return false;
  if (await inTurnLimitPause(from, session, deps)) return true;
  const message = { from, chatId, timestamp: Date.now(), text: "" };
  // Routing may rebind a session; not from here.
  const sessionStore = {
    ...deps.sessionStore,
    setInstanceId: async (): Promise<void> => {},
  };
  return heldByModule(message, session, { ...deps, sessionStore }, null);
}

async function answer(msg: IncomingMessage, deps: HandlerDeps): Promise<void> {
  const { sessionStore, aiClient, budgetGuard, instances, team, log } = deps;

  const writer = { phoneNumber: msg.from, chatId: msg.chatId };
  let session = await sessionStore.getOrCreate(writer);
  if ((await turnLimitPause(msg.from, session, deps)) === "over") {
    await sessionStore.completeSession(session.key);
    session = await sessionStore.getOrCreate(writer);
  }
  // A message taken up after a restart may be in the history already.
  let unsaved = msg.text;
  if (msg.recovered) {
    const since = new Date(msg.timestamp - CLOCK_SLACK_MS);
    const said = await sessionStore.getHistorySince(session.key, since);
    const last = said.at(-1);
    const asked = said.at(-2);
    if (last?.role === "assistant" && asked?.content === msg.text) {
      // Answered and not marked: perhaps never sent.
      await send(deps, msg.chatId, last.content);
      return;
    }
    if (last?.role === "user") {
      if (msg.text === last.content) unsaved = "";
      else if (msg.text.startsWith(`${last.content}\n`)) {
        unsaved = msg.text.slice(last.content.length + 1);
      }
    }
  }
  const keepSaid = async (): Promise<void> => {
    if (!unsaved) return;
    await sessionStore.appendMessage(session.key, {
      role: "user",
      content: unsaved,
    });
  };
  if (await handleOptOut(msg, session, deps)) return;

  if (!(await aiSwitchedOn(deps))) {
    await keepSaid();
    await sessionStore.touchSession(session.key);
    log.info({}, "ai conversation is switched off");
    return;
  }

  const instance = await resolveInstance(
    msg.text,
    session.key,
    session.instanceId,
    { instances, sessionStore },
    msg.from
  );
  const turn: Turn = { message: msg, session, instance };
  const modulesNow = running(turn, deps);
  const taken = await interceptOrKeep(turn, modulesNow, log, keepSaid);
  if (taken === "handled") return;

  const { business, modules, lifecycleEmitter } = instance;
  const audience = audienceOf(instance);
  const earlier = await sessionStore.getHistory(session.key);
  const fresh = earlier.length === 0;

  await keepSaid();

  const name = msg.senderName ? { senderName: msg.senderName } : {};
  const announce = (lang: Lang) => {
    const who = { customerPhone: msg.from, chatId: msg.chatId, lang };
    if (fresh) {
      lifecycleEmitter.emit({
        type: "session.created",
        ...who,
        ...name,
        firstMessage: msg.text,
      });
    }
    lifecycleEmitter.emit({
      type: "customer.message",
      ...who,
      ...name,
      text: msg.text,
      ...(msg.adReferral ? { adReferral: msg.adReferral } : {}),
    });
    return who;
  };

  const sole = soleLang(business);
  if (taken === "silence") {
    // Recorded and announced; no model is asked, not even for the language.
    announce((sole ?? session.detectedLang ?? business.defaultLang) as Lang);
    await safe("touch", log, () => sessionStore.touchSession(session.key));
    await safe("listeners", log, () => lifecycleEmitter.drain());
    return;
  }
  const phone = normalizePhone(msg.from);
  const customer =
    !team.phonesWithRole("admin").includes(phone) &&
    !team.phonesWithRole("worker").includes(phone);
  /** Whose calls to the model these are. */
  const call = {
    sessionKey: session.key,
    conversationId: session.conversationId,
    chatId: msg.chatId,
  };
  // Before the language is looked at: a model may be asked for that.
  const limit = budgetGuard.checkBefore({
    sessionTurnCount: earlier.filter((m) => m.role === "assistant").length,
  });
  if (limit.reason === "session_turns") {
    log.warn({ reason: limit.reason }, "ai budget blocked");
    const spoken = (sole ??
      session.detectedLang ??
      answerLang(msg.text, business.defaultLang)) as Lang;
    const who = announce(spoken);
    const reply = await atTurnLimit(msg, session, deps, customer, spoken);
    if (reply) {
      await safe("history", log, () =>
        sessionStore.appendMessage(session.key, {
          role: "assistant",
          content: reply,
        })
      );
      await send(deps, msg.chatId, reply);
      lifecycleEmitter.emit({ type: "assistant.message", ...who, text: reply });
    }
    await safe("touch", log, () => sessionStore.touchSession(session.key));
    await safe("listeners", log, () => lifecycleEmitter.drain());
    return;
  }
  let lang = (sole ?? session.detectedLang ?? business.defaultLang) as Lang;
  const only = business.supportedLangs;
  const wish = lastWish(
    [
      ...earlier.filter((m) => m.role === "user").map((m) => m.content),
      msg.text,
    ],
    only
  );
  if (sole) {
    // One language: nothing to detect and nothing to ask.
  } else if (wish) {
    // Asked for, so letters no longer move the conversation.
    if (wish !== session.detectedLang) {
      await sessionStore.setDetectedLang(session.key, wish);
    }
    lang = wish;
  } else if (fresh || session.detectedLang === null) {
    // A first message of a thumb or a number tells nothing: no notice for it.
    const silent = tellsNoLanguage(msg.text);
    // Over the budget or with the breaker open, the letters alone decide.
    const detected = silent
      ? undefined
      : await detectLang(msg.text, limit.allowed ? aiClient : null, call);
    if (detected === "failed") {
      // Guessed from the letters and not kept, so it is asked again.
      const guess = answerLang(msg.text, lang) as SupportedLang;
      if (!only || only.includes(guess)) lang = guess;
    } else if (only && !silent && (!detected || !only.includes(detected))) {
      const notice = business.unsupportedLangMessage ?? languageQuestion(only);
      await send(deps, msg.chatId, notice);
      await sessionStore.appendMessage(session.key, {
        role: "assistant",
        content: notice,
      });
      await sessionStore.touchSession(session.key);
      return;
    }
    if (detected && detected !== "failed") {
      await sessionStore.setDetectedLang(session.key, detected);
      lang = detected;
    }
  } else if (!keepsLang(msg.text) && !wishedLang(msg.text)) {
    const next = answerLang(msg.text, lang) as SupportedLang;
    if (next !== lang && (!only || only.includes(next))) {
      await sessionStore.setDetectedLang(session.key, next);
      lang = next;
    }
  }

  const who = announce(lang);

  const services: Record<string, Record<string, unknown>> = {};
  // A switched-off module's data is not read: a saved name would also stop her
  // from saying who she is.
  const remembers = activeFor(modules, business, audience).some(
    (e) => e.module.id === "customer-memory"
  );
  const client = remembers ? await deps.clientStore.getByPhone(phone) : null;
  if (client?.name || client?.email) {
    services["customer-memory"] = {
      knownCustomer: {
        ...(client.name ? { name: client.name } : {}),
        ...(client.email ? { email: client.email } : {}),
      },
    };
  }
  const closer = createSessionCloser();
  services["session-close"] = { closer };

  const stop = createStopRecorder();
  const passing = createRequestRecorder();
  if (customer) {
    services["stop-request"] = { recorder: stop };
    services["owner-request"] = { recorder: passing };
  }

  const addenda: Bilingual[] = instance.extraSystemPrompt
    ? [instance.extraSystemPrompt]
    : [];
  for (const { module, runtime } of modulesNow) {
    const added = await runtime.prepare?.(turn);
    if (added?.services) {
      services[module.id] = { ...services[module.id], ...added.services };
    }
    if (added?.addendum) addenda.push(added.addendum);
  }

  // Known from before: whoever gets a returning-customer block, and whoever a
  // reply of the model has reached, in this conversation or an earlier one. A
  // fixed sentence of ours does not say who she is.
  const introduce =
    customer &&
    services["customer-memory"] === undefined &&
    !(await sessionStore.hasModelReply(session.key));

  const now = new Date(msg.timestamp);
  const moduleArgs = {
    business,
    team,
    lang,
    channel: { type: "whatsapp_dm" as const },
    modules,
    audience,
    services,
    log,
    now,
    userPhone: msg.from,
  };
  const promptArgs = {
    ...moduleArgs,
    ...(addenda.length
      ? {
          extraSystemPrompt: {
            en: addenda.map((a) => a.en).join("\n\n"),
            he: addenda.map((a) => a.he).join("\n\n"),
          },
        }
      : {}),
  };
  const systemPrompt = buildSystemPrompt({
    ...promptArgs,
    edits: deps.edits,
  });
  // The filter keeps our words in. Words only the business wrote are its own to
  // say, so it reads the instructions as they are without any edit.
  const ownInstructions = buildSystemPrompt(promptArgs);
  const gathered = gatherModuleTools({ ...moduleArgs, userText: msg.text });
  const tools = Object.keys(gathered).length ? gathered : undefined;

  const history = await sessionStore.getHistory(session.key);
  const messages = appendTurnContext(
    history
      .slice(-(instance.promptHistoryMessages ?? HISTORY_MESSAGES))
      .map((m) =>
        m.role === "user"
          ? {
              ...m,
              content: sanitizeAndWrapUserMessage(m.content, {
                maxLength: deps.userInputMaxChars,
              }),
            }
          : m
      ),
    [
      buildTurnContext(moduleArgs),
      render(TEXTS.answerIn, "en", {
        language: LANGUAGE_NAMES.of(lang)!,
      }),
      introduce ? buildIntroduction(business, lang) : null,
      msg.unseenAttachment ? render(TEXTS.unseen, "en") : null,
    ]
      .filter(Boolean)
      .join("\n")
  );

  const busy = fallbackReply(deps.edits, lang, business);
  const sendBusy = async (): Promise<void> => {
    await send(deps, msg.chatId, busy);
    lifecycleEmitter.emit({ type: "assistant.message", ...who, text: busy });
  };
  const check = budgetGuard.checkBefore({
    sessionTurnCount: history.filter((m) => m.role === "assistant").length,
  });
  if (!check.allowed) {
    log.warn({ reason: check.reason }, "ai budget blocked");
    await sendBusy();
    return;
  }

  const started = Date.now();
  let response: AiResponse;
  /** The model failed, but not before it heard a wish or a request. */
  let unanswered = false;
  try {
    response = await aiClient.chat({
      messages,
      systemPrompt,
      maxRetries: 4,
      call,
      ...(tools ? { tools, maxSteps: MAX_TOOL_STEPS } : {}),
    });
  } catch (err) {
    log.error({ error: safeError(err) }, "no answer from the model");
    budgetGuard.recordFailure();
    // A wish or a request may have been heard before the model failed.
    if (!stop.asked() && passing.requests().length === 0) {
      await sendBusy();
      return;
    }
    response = { text: "", toolCalls: [], usage: null };
    unanswered = true;
  }
  // Only this answer feeds the pause after failures. Its tokens are counted
  // already. A turn that heard a wish or a request ends the pause as well.
  budgetGuard.recordSuccess(0);

  const closing = response.toolCalls.some(
    (c) => c.toolName === "end_conversation"
  );
  const screen = (raw: string): { text: string; leak: boolean } => {
    const result = filterAiOutput(raw, {
      instructions: ownInstructions,
      maxLength: deps.outputMaxChars,
      fallback: busy,
      lastCustomerMessage: msg.text,
    });
    if (result.leak) {
      log.error({ length: raw.length }, "reply held back by the output filter");
    }
    return result;
  };
  /** Set when the reply to be sent is the model's own words. */
  let byModel = false;
  const modelReply = async (): Promise<string> => {
    const silent = closing || passing.requests().length > 0;
    const first = screen(response.text);
    const withUnseen = (text: string): string =>
      text && msg.unseenAttachment
        ? `${inLanguage(FIXED_MESSAGES.unseen, lang, business)}\n\n${text}`
        : text;
    // No words of hers to send: the sentence goes as written, never rewritten.
    if (first.leak || (!response.text && !silent)) return withUnseen(busy);
    const filtered = first.text;
    let own = response.text !== "";
    const enforced = await enforceForbiddenTerms({
      text: filtered,
      channel: (instance.ownerPhones ?? []).length > 0 ? "owner" : "customer",
      // Empty, so that giving up on the model's words can be told apart.
      fallback: "",
      log,
      regenerate: async (hint) => {
        const retry = await aiClient.chat({
          messages: [
            ...messages,
            { role: "assistant", content: filtered },
            { role: "user", content: hint },
          ],
          systemPrompt,
          maxRetries: 4,
          call,
        });
        const second = screen(retry.text);
        own = retry.text !== "" && !second.leak;
        return second.text;
      },
    });
    const gaveUp = enforced.corrected && !enforced.text;
    const text = gaveUp ? busy : enforced.text;
    byModel = own && !gaveUp && text !== "";
    return withUnseen(text);
  };
  /**
   * Her own words stand only when the owner was told of everything: they may
   * say it was passed on.
   */
  const afterRequests = async (requests: string[]): Promise<string> => {
    const { sent, held, failed } = await passToOwner(msg, deps, requests);
    if (!held && !failed.length) {
      return (
        (!stop.asked() && (await modelReply())) ||
        inLanguage(FIXED_MESSAGES.passedOn, lang, business)
      );
    }
    const { contact } = business;
    const lost = !failed.length
      ? []
      : [
          sent || held
            ? notPassedOnThis(lang, screen(failed.join("; ")).text, business)
            : inLanguage(FIXED_MESSAGES.notPassedOn, lang, business),
        ];
    return [
      sent ? inLanguage(FIXED_MESSAGES.passedOn, lang, business) : null,
      held ? inLanguage(FIXED_MESSAGES.noted, lang, business) : null,
      ...lost,
      contact ? reachDirectly(lang, contact, business) : null,
    ]
      .filter(Boolean)
      .join(" ");
  };
  const requests = passing.requests();
  const passed = requests.length ? await afterRequests(requests) : null;
  // A wish to stop is answered with our own words, never the model's.
  const reply = stop.asked()
    ? [await saveStopFromModel(msg, deps, lang), passed]
        .filter(Boolean)
        .join("\n\n")
    : (passed ?? (await modelReply()));

  // A closing turn may have no text. An empty message must not be stored: the
  // provider refuses a history that holds one.
  if (reply) {
    let written: number | undefined;
    await safe("history", log, async () => {
      written = await sessionStore.appendMessage(session.key, {
        role: "assistant",
        content: reply,
      });
    });
    // Marked only once WhatsApp took it: if the program dies in between, she
    // introduces herself twice rather than never.
    const sent = await send(deps, msg.chatId, reply);
    if (sent && byModel && written !== undefined) {
      const id = written;
      await safe("reply mark", log, () => sessionStore.markReplyByModel(id));
    }
    lifecycleEmitter.emit({ type: "assistant.message", ...who, text: reply });
  }
  await safe("touch", log, () => sessionStore.touchSession(session.key));
  // No answer came back to be recorded: the turn itself is, with no tokens.
  if (unanswered) {
    await safe("ai call record", log, () =>
      recordAiCall(deps.db, {
        ...call,
        requestId: randomUUID(),
        model: "unknown",
        systemPrompt,
        messages,
        responseText: reply,
        toolCalls: [],
        promptTokens: 0,
        completionTokens: 0,
        latencyMs: Date.now() - started,
        createdAt: new Date(),
      })
    );
  }
  for (const { module, runtime } of modulesNow) {
    await safe("module settle", log, async () =>
      runtime.settle?.(turn, response, services[module.id] ?? {})
    );
  }

  if (closing && closer.shouldClose()) {
    await safe("close", log, async () => {
      const transcript = await sessionStore.getHistory(session.key);
      lifecycleEmitter.emit({
        type: "session.ended",
        ...who,
        ...name,
        sessionKey: session.key,
        transcript,
        turnCount: transcript.length,
        firstUserMessage:
          transcript.find((m) => m.role === "user")?.content ?? msg.text,
        lastBotReply: reply,
      });
      await sessionStore.completeSession(session.key);
    });
  }
  await safe("listeners", log, () => lifecycleEmitter.drain());
}
