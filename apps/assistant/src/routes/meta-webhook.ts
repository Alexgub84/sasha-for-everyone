import { render } from "../conversation/instruction.js";
import { TEXTS } from "../conversation/texts.js";
import type { FastifyInstance, FastifyRequest } from "fastify";
import type { IncomingMessage, Settings } from "../conversation/types.js";
import { handleIncomingAudio } from "../handlers/incoming-audio.handler.js";
import {
  aiSwitchedOn,
  handleIncomingMessage,
  heldByModule,
  inTurnLimitPause,
  isTeamPhone,
  send,
  silentOnPurpose,
  type HandlerDeps,
} from "../handlers/incoming-message.handler.js";
import {
  FIXED_MESSAGES,
  fallbackReply,
  guessLang,
  inLanguage,
  soleLang,
} from "../messages.js";
import { createInboundCoordinator } from "../middleware/inbound-coordinator.js";
import { createInboundDeduper } from "../middleware/inbound-dedupe.js";
import {
  createInMemoryRateLimiter,
  type IRateLimiter,
} from "../middleware/rate-limit.js";
import {
  claimInboundMessage,
  deleteInboundMessagesBefore,
  finishInboundMessages,
  takeUnansweredMessages,
} from "@sasha/db/inbound-messages";
import { phoneToChatId } from "../services/channel/chat-id.js";
import { optOutCommand } from "../services/opt-out.js";
import { filterToPhoneNumberId } from "../services/channel/cloud-api-recipient.js";
import {
  cloudApiWebhookSchema,
  extractInboundMessages,
  extractStatuses,
  type CloudApiInboundMessage,
} from "../services/channel/cloud-api-types.js";
import type { MediaFetchResult } from "../services/channel/meta-media.js";
import {
  timingSafeStringEqual,
  verifyMetaSignature,
} from "../services/channel/meta-signature.js";
import type { Session } from "../services/session/types.js";
import { safeError } from "../utils/safe-error.js";

export interface MetaWebhookOptions {
  appSecret: string;
  verifyToken: string;
  /** Our own number's id: one account can deliver messages for others. */
  phoneNumberId: string;
  fetchMedia: (mediaId: string) => Promise<MediaFetchResult>;
  perSender: IRateLimiter;
  global: IRateLimiter;
  /** One "write again" sentence for each sender in a sender's window. */
  tooFast: IRateLimiter;
  debounceMs: number;
  recoveryMinutes: number;
  keepDays: number;
}

/** Stands in the history of a silenced conversation for what cannot be read. */
const UNREAD = render(TEXTS.unreadMessage, "en");

/** Sent by a person, but not something she can read. */
const UNREADABLE = new Set([
  "image",
  "video",
  "document",
  "location",
  "sticker",
  "contacts",
]);

/** What the messages are answered with, under the settings in force. */
export interface PerMessage {
  /** What no setting of the business changes. */
  base: Omit<HandlerDeps, "instances" | "team" | "edits">;
  /** The settings in force; null while there are none to be had. */
  read(): Promise<Settings | null>;
  /** What one message is answered with under these settings. */
  depsFor(settings: Settings): HandlerDeps;
  /** The settings read last, for when the database cannot be asked. */
  peek(): Settings | null;
}

export function registerMetaWebhookRoute(
  app: FastifyInstance,
  { base: deps, read, depsFor, peek }: PerMessage,
  opts: MetaWebhookOptions
): void {
  const soleNow = (): string | null => {
    const business = peek()?.business;
    return business ? soleLang(business) : null;
  };

  async function sayBusy(chatId: string, text: string | null): Promise<void> {
    const lang = text === null ? null : guessLang(text);
    await send(
      deps,
      chatId,
      fallbackReply(peek()?.edits, soleNow() ?? lang, peek()?.business ?? null)
    );
  }

  /** Answered. A failure here means one more answer at the next start. */
  async function finish(ids: string[]): Promise<void> {
    try {
      await finishInboundMessages(deps.db, ids);
    } catch (err) {
      deps.log.warn({ error: safeError(err) }, "message not marked answered");
    }
  }

  const coordinator = createInboundCoordinator({
    run: async (m) => {
      if (m.settings) {
        await handleIncomingMessage(m, depsFor(m.settings));
      } else await sayBusy(m.chatId, m.text);
      await finish(m.ids ?? []);
    },
    debounceMs: opts.debounceMs,
    log: deps.log,
  });
  const seen = createInboundDeduper({ max: 5000 });
  // Ten pictures sent together get one answer.
  const unreadableOnce = createInMemoryRateLimiter({
    max: 1,
    windowMs: 60_000,
  });

  async function sayUnreadable(
    from: string,
    chatId: string,
    settings: Settings | null
  ): Promise<void> {
    if (!settings) {
      if (unreadableOnce.check(from)) await sayBusy(chatId, null);
      return;
    }
    const now = depsFor(settings);
    // Silent as to a text message: switched off, or in the pause below.
    if (!(await aiSwitchedOn(now))) return;
    const sole = soleLang(settings.business);
    let session: Session | undefined;
    try {
      session = await deps.sessionStore.getOrCreate({
        phoneNumber: from,
        chatId,
      });
    } catch (err) {
      deps.log.warn({ error: safeError(err) }, "language not read");
    }
    let failed = false;
    if (session) {
      try {
        const message = { from, chatId, timestamp: Date.now(), text: "" };
        if (await heldByModule(message, session, now, UNREAD)) return;
        if (await inTurnLimitPause(from, session, now)) return;
      } catch (err) {
        deps.log.error({ error: safeError(err) }, "message was not handled");
        failed = true;
      }
    }
    if (!unreadableOnce.check(from)) return;
    const lang = sole ?? session?.detectedLang ?? null;
    await send(
      deps,
      chatId,
      failed
        ? fallbackReply(settings.edits, lang, settings.business)
        : inLanguage(FIXED_MESSAGES.unreadable, lang, settings.business)
    );
  }

  async function hear(
    message: Extract<CloudApiInboundMessage, { kind: "audio" }>,
    base: Omit<IncomingMessage, "text">
  ): Promise<void> {
    if (!base.settings) {
      await sayBusy(base.chatId, null);
      await finish(base.ids ?? []);
      return;
    }
    const media = await opts.fetchMedia(message.mediaId);
    let heard = false;
    await handleIncomingAudio(
      { ...base, ...(media.ok ? { audio: media.bytes } : {}) },
      depsFor(base.settings),
      (m) => {
        heard = true;
        coordinator.enqueue(m);
      }
    );
    // A heard note is marked after its answer.
    if (!heard) await finish(base.ids ?? []);
  }

  /**
   * False when the message is not to be answered: taken before, or the
   * database is down, which the person is told once.
   */
  async function claim(message: CloudApiInboundMessage): Promise<boolean> {
    try {
      return await claimInboundMessage(deps.db, message.messageId, message);
    } catch (err) {
      deps.log.error({ error: safeError(err) }, "message not taken");
      await sayBusy(
        phoneToChatId(message.from),
        "text" in message ? message.text : null
      );
      return false;
    }
  }

  let lastQueued: Promise<unknown> = Promise.resolve();

  /**
   * Queues in the order of the calls, however long each waits for what it needs:
   * a message must not pass an earlier one.
   */
  function inTurn<T>(
    ready: Promise<T>,
    queue: (value: T) => void
  ): Promise<void> {
    const turn = Promise.all([ready, lastQueued]).then(([value]) =>
      queue(value)
    );
    lastQueued = turn.catch(() => {});
    return turn;
  }

  /** False also when it cannot be told: then the person hears the sentence. */
  async function keptSilent(from: string): Promise<boolean> {
    try {
      const settings = await read();
      if (!settings) return false;
      const chatId = phoneToChatId(from);
      return await silentOnPurpose(from, chatId, depsFor(settings));
    } catch (err) {
      deps.log.warn({ error: safeError(err) }, "silence not read");
      return false;
    }
  }

  /**
   * True when the message is dropped; the sender hears so once a window, unless
   * she is silent to them on purpose.
   */
  async function overLimit(
    from: string,
    text: string | null
  ): Promise<boolean> {
    const limit = !opts.perSender.check(from)
      ? "sender"
      : !opts.global.check("all")
        ? "global"
        : null;
    if (!limit) return false;
    deps.log.warn({ limit }, "rate limit exceeded");
    if (opts.tooFast.check(from) && !(await keptSilent(from))) {
      const lang = soleNow() ?? (text === null ? null : guessLang(text));
      await send(
        deps,
        phoneToChatId(from),
        inLanguage(FIXED_MESSAGES.tooFast, lang, peek()?.business ?? null)
      );
    }
    return true;
  }

  /** A wish to stop that the opt-out code would act on: a customer's. */
  async function customerStops(
    from: string,
    text: string | null
  ): Promise<boolean> {
    if (text === null || optOutCommand(text) !== "stop") return false;
    const settings = await read();
    return settings !== null && !isTeamPhone(from, depsFor(settings).team);
  }

  async function dispatch(message: CloudApiInboundMessage): Promise<void> {
    if (message.kind === "unsupported" && !UNREADABLE.has(message.type)) return;
    // The quick check first; the database remembers across restarts.
    if (!seen.markSeen(message.messageId)) return;
    const text = "text" in message ? message.text : null;
    // A customer's stop is taken at any rate; "start" is limited like the rest.
    const stops = await customerStops(message.from, text);
    if (!stops && (await overLimit(message.from, text))) return;
    if (await claim(message)) {
      await inTurn(read(), (settings) => answer(message, settings));
    }
  }

  /** Answers a message that is ours to answer. Returns at once. */
  function answer(
    message: CloudApiInboundMessage,
    settings: Settings | null,
    recovered = false
  ): void {
    const chatId = phoneToChatId(message.from);
    const ids = [message.messageId];
    if (message.kind === "unsupported") {
      void sayUnreadable(message.from, chatId, settings).then(() =>
        finish(ids)
      );
      return;
    }
    const base = {
      from: message.from,
      chatId,
      ids,
      timestamp: message.timestamp,
      ...(settings ? { settings } : {}),
      ...(recovered ? { recovered } : {}),
      ...(message.senderName ? { senderName: message.senderName } : {}),
      ...(message.quotedMessageId
        ? { quotedMessageId: message.quotedMessageId }
        : {}),
      ...(message.adReferral ? { adReferral: message.adReferral } : {}),
    };
    if (message.kind === "audio") {
      void hear(message, base).catch((err: unknown) => {
        deps.log.error({ error: safeError(err) }, "voice note failed");
      });
      return;
    }
    coordinator.enqueue({
      ...base,
      text: message.text,
      ...(message.unseenAttachment ? { unseenAttachment: true } : {}),
    });
  }

  const DAY = 86_400_000;

  async function forgetOld(): Promise<void> {
    try {
      await deleteInboundMessagesBefore(
        deps.db,
        new Date(Date.now() - opts.keepDays * DAY)
      );
    } catch (err) {
      deps.log.warn({ error: safeError(err) }, "old message ids not removed");
    }
  }

  /**
   * What an earlier run took and did not answer.
   * shortcut: with two copies running at once (a rolling restart) a message the
   * other is still answering is answered twice; lease the rows if that matters.
   */
  async function takeUp(startedAt: Date): Promise<void> {
    await forgetOld();
    const rows = await takeUnansweredMessages(deps.db, startedAt);
    const oldest = Date.now() - opts.recoveryMinutes * 60_000;
    const late = (row: (typeof rows)[number]): boolean =>
      +row.receivedAt < oldest || !row.payload;
    const tooOld = rows.filter(late).map((row) => row.messageId);
    if (tooOld.length > 0) {
      deps.log.warn(
        { count: tooOld.length },
        "unanswered messages are too old to answer"
      );
      await finish(tooOld);
    }
    const fresh = rows.filter((row) => !late(row));
    if (fresh.length === 0) return;
    // Read once: all of them are queued together, with no wait between them.
    const settings = await read();
    for (const row of fresh) {
      answer(row.payload as CloudApiInboundMessage, settings, true);
    }
  }

  const startedAt = new Date();
  const daily = setInterval(() => void forgetOld(), DAY);
  daily.unref();
  app.addHook("onClose", async () => clearInterval(daily));
  app.addHook("onReady", async () => {
    // Takes its turn at once: what arrives meanwhile is queued after it.
    void inTurn(takeUp(startedAt), () => {}).catch((err: unknown) => {
      deps.log.error({ error: safeError(err) }, "unanswered messages not read");
    });
  });

  // Its own scope: the signature is over the bytes as they arrived.
  void app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) =>
      done(null, body)
    );

    scope.get("/webhook/meta", async (request, reply) => {
      const query = request.query as Record<string, unknown>;
      const challenge = query["hub.challenge"];
      if (
        query["hub.mode"] === "subscribe" &&
        timingSafeStringEqual(query["hub.verify_token"], opts.verifyToken) &&
        typeof challenge === "string"
      ) {
        return reply.type("text/plain; charset=utf-8").send(challenge);
      }
      deps.log.warn({}, "webhook verification refused");
      return reply.status(403).send("Forbidden");
    });

    // Always 200: anything else makes Meta send the same message again.
    scope.post("/webhook/meta", async (request: FastifyRequest) => {
      try {
        const raw = Buffer.isBuffer(request.body)
          ? request.body
          : Buffer.alloc(0);
        const signature = request.headers["x-hub-signature-256"];
        if (!verifyMetaSignature(opts.appSecret, signature, raw)) {
          deps.log.warn({}, "webhook signature refused");
          return { ok: true };
        }
        const parsed = cloudApiWebhookSchema.safeParse(
          JSON.parse(raw.toString("utf8"))
        );
        if (!parsed.success) {
          deps.log.debug({}, "not a WhatsApp delivery");
          return { ok: true };
        }
        const { payload, dropped } = filterToPhoneNumberId(
          parsed.data,
          opts.phoneNumberId
        );
        if (dropped > 0) {
          deps.log.info({ dropped }, "delivery for another number ignored");
        }
        for (const status of extractStatuses(payload)) {
          if (status.status !== "failed") continue;
          deps.log.warn(
            { code: status.errorCode },
            "WhatsApp could not deliver a message"
          );
        }
        // One after another, so that messages keep their order.
        for (const message of extractInboundMessages(payload)) {
          await dispatch(message);
        }
      } catch (err) {
        deps.log.error({ error: safeError(err) }, "webhook failed");
      }
      return { ok: true };
    });
  });
}
