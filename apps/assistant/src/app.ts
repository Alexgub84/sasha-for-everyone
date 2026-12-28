import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import helmet from "@fastify/helmet";
import Fastify, {
  LogController,
  type FastifyInstance,
  type FastifyServerOptions,
} from "fastify";
import type { BusinessConfig } from "@sasha/business-config";
import type { DbBundle } from "@sasha/db/client";
import { syncInstructionDefaults } from "@sasha/db/instruction-defaults";
import { databaseState, type DatabaseState } from "@sasha/db/state";
import { catalogue } from "./conversation/catalogue.js";
import type { AppConfig } from "./config.js";
import type { Settings } from "./conversation/types.js";
import type { HandlerDeps } from "./handlers/incoming-message.handler.js";
import { fieldOf } from "./check-start.js";
import {
  validateInstanceSymmetry,
  type BotInstance,
} from "./instances/types.js";
import type { IChannelClient } from "./services/channel/types.js";
import { createInMemoryRateLimiter } from "./middleware/rate-limit.js";
import {
  ALL_MODULES,
  couldNotStart,
  everyModule,
  isOn,
  runJobs,
  startModules,
  type Started,
} from "./modules/index.js";
import type { BotModule, ModuleWebhook, Shared } from "./modules/types.js";
import { registerMetaWebhookRoute } from "./routes/meta-webhook.js";
import {
  countedAiClient,
  type ICountedAiClient,
} from "./services/ai-call-log.js";
import { startAiCallRetention } from "./services/ai-call-retention.js";
import { createFailoverAiClient } from "./services/ai/failover.js";
import { createAiClientFromSettings } from "./services/ai/real.js";
import type { IAiClient } from "./services/ai/types.js";
import { createInMemoryBudgetGuard } from "./services/budget/in-memory.js";
import { loadDaily24hTokens } from "./services/budget/postgres-seed.js";
import { createMetaMediaFetcher } from "./services/channel/meta-media.js";
import { createMetaWhatsAppClient } from "./services/channel/meta.js";
import { withRecipientAllowlist } from "./services/channel/with-allowlist.js";
import { withOptOut } from "./services/channel/with-opt-out.js";
import { buildClientStore } from "./services/client-store/index.js";
import { createInMemoryLifecycleEmitter } from "./services/lifecycle-events/in-memory.js";
import { getPinoLoggerOptions } from "./services/logger/pino-config.js";
import { createPostgresSessionStore } from "./services/session/postgres.js";
import {
  createSettingsStore,
  NO_TABLES,
  NotMigratedError,
  type Seed,
  type SettingsStore,
} from "./services/settings-store.js";
import { createTranscription } from "./services/transcription.js";
import { safeError } from "./utils/safe-error.js";

/** Between two tries of a copy of the instruction texts that fails. */
const COPY_RETRY_MS = 60_000;

declare module "fastify" {
  interface FastifyInstance {
    /** The timed work of the modules that are on. */
    runJobs(now: Date): Promise<void>;
  }
}

export interface AppDeps {
  config: AppConfig;
  /** The settings file, as loaded: it fills an empty database, and no more. */
  business: Seed;
  database: DbBundle;
  /** Every module there is; the built-in list when not given. */
  modules?: BotModule[];
  /** Where the log goes; standard output when not given. */
  logStream?: { write(line: string): void };
}

function buildAiClient(
  config: AppConfig,
  business: BusinessConfig,
  log: FastifyInstance["log"]
): IAiClient {
  const primary = createAiClientFromSettings(business, {
    model: createAnthropic({ apiKey: config.AI_API_KEY })(config.AI_MODEL),
    log,
    maxAnswerTokens: config.AI_MAX_ANSWER_TOKENS,
  });
  if (!config.AI_FALLBACK_API_KEY) return primary;
  const secondary = createAiClientFromSettings(business, {
    model: createOpenAI({ apiKey: config.AI_FALLBACK_API_KEY })(
      config.AI_FALLBACK_MODEL
    ),
    log,
    maxAnswerTokens: config.AI_MAX_ANSWER_TOKENS,
  });
  return createFailoverAiClient({ primary, secondary, log });
}

function sayUnreachable(
  log: FastifyInstance["log"],
  state: DatabaseState
): void {
  if (state.state !== "unreachable") return;
  log.error(
    { reason: state.reason },
    "the database cannot be reached: check that the server in DATABASE_URL is running and that its address, user and password are right. /health answers 503 until it is back"
  );
}

/**
 * A module's webhook. The signature is checked first, also while it is off; then
 * a delivery to an off module is only acknowledged. Always 200 after that.
 */
async function registerModuleWebhook(
  app: FastifyInstance,
  hook: ModuleWebhook,
  module: string,
  on: () => Promise<boolean>
): Promise<void> {
  // Its own scope: the signature is over the bytes as they arrived.
  // Awaited, so that the next address is checked against this one.
  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) =>
      done(null, body)
    );
    if (hook.handshake) {
      scope.get(hook.url, async (request, reply) => {
        const answer = hook.handshake!(
          request.query as Record<string, unknown>
        );
        if (answer !== null) {
          return reply.type("text/plain; charset=utf-8").send(answer);
        }
        scope.log.warn({ module }, "webhook verification refused");
        return reply.status(403).send("Forbidden");
      });
    }
    scope.post(hook.url, async (request) => {
      try {
        const raw = Buffer.isBuffer(request.body)
          ? request.body
          : Buffer.alloc(0);
        if (!hook.verify(request.headers, raw)) {
          scope.log.warn({ module }, "webhook signature refused");
        } else if (!(await on())) {
          scope.log.info({ module }, "delivery for a module that is off");
        } else {
          await hook.handle(raw);
        }
      } catch (err) {
        scope.log.error({ module, error: safeError(err) }, "webhook failed");
      }
      return { ok: true };
    });
  });
}

/** A path of our own server that no earlier address has taken. */
function isFree(app: FastifyInstance, hook: ModuleWebhook): boolean {
  const { url } = hook;
  if (!url.startsWith("/")) return false;
  const methods = hook.handshake
    ? (["POST", "GET"] as const)
    : (["POST"] as const);
  return methods.every((method) => !app.hasRoute({ method, url }));
}

/**
 * The addresses of the started modules, each gated by the one switch. Those of
 * the modules that are on come first: one that is off cannot take theirs. A
 * module whose addresses were not all added goes into `unaddressed`.
 */
async function registerModuleAddresses(
  app: FastifyInstance,
  started: readonly Started[],
  settings: SettingsStore,
  unaddressed: Set<string>
): Promise<void> {
  // The base's own addresses, queued before this, are in place after it.
  await app.after();
  const business = settings.peek()?.business;
  if (!business) return;
  const onFirst = [...started].sort(
    (a, b) => Number(isOn(b, business)) - Number(isOn(a, business))
  );
  for (const entry of onFirst) {
    const onNow = (): boolean => isOn(entry, settings.peek()!.business);
    /** A delivery or a request is judged by what is saved now. */
    const on = async (): Promise<boolean> =>
      isOn(entry, (await settings.refresh())!.business);
    const { webhooks = [], routes } = entry.runtime;
    const module = entry.module.id;
    for (const hook of webhooks) {
      if (isFree(app, hook)) {
        await registerModuleWebhook(app, hook, module, on);
        continue;
      }
      if (onNow()) {
        throw new Error(
          `${module} could not start: a webhook address is wrong or taken`
        );
      }
      unaddressed.add(module);
      app.log.warn({ module }, "module that is off: webhook not added");
    }
    if (!routes) continue;
    let failed: Error | undefined;
    await app.register(async (scope) => {
      scope.addHook("onRequest", async (_request, reply) => {
        if (await on()) return;
        reply.callNotFound();
        return reply;
      });
      // `after` with the error takes it over: an off module cannot fail the start.
      const add = async (inner: FastifyInstance): Promise<void> =>
        routes(inner);
      scope
        // A thrown `null` would read as success, so a failure is always an Error.
        .register((inner) =>
          add(inner).catch((err: unknown) => {
            throw err instanceof Error ? err : new Error("routes() threw");
          })
        )
        .after((err) => {
          if (!err) return;
          if (onNow()) failed = err;
          else {
            unaddressed.add(module);
            scope.log.warn(
              { module, error: safeError(err) },
              "module that is off: addresses not added"
            );
          }
        });
    });
    if (failed) throw new Error(couldNotStart(module, failed));
  }
}

/** Where an error happened, without its words: the frames of its stack only. */
function frames(err: Error): string[] {
  const stack = err.stack ?? "";
  // The message heads the stack and can hold lines that look like frames.
  const start = err.message ? stack.indexOf(err.message) : -1;
  return stack
    .slice(start < 0 ? 0 : start + err.message.length)
    .split("\n")
    .filter((line) => /^\s+at .+(:\d+:\d+\)?|\(native\))$/.test(line))
    .map((line) => line.trim());
}

/** The whole assistant, wired. Only the network is outside it. */
export async function buildApp(deps: AppDeps): Promise<FastifyInstance> {
  const { config, database, modules = ALL_MODULES } = deps;
  const { db } = database;

  const app = Fastify({
    logger: {
      ...getPinoLoggerOptions(config),
      ...(deps.logStream ? { stream: deps.logStream } : {}),
    } as FastifyServerOptions["logger"],
    // The address of a request can hold the verify token.
    logController: new LogController({ disableRequestLogging: true }),
    bodyLimit: 1_048_576,
  });
  // Before any address is added: a module's routes inherit it.
  // Anything can be thrown, `null` too.
  app.setErrorHandler((err: unknown, request, reply) => {
    request.log.error(
      {
        error: safeError(err),
        stack: err instanceof Error ? frames(err) : [],
      },
      "request failed"
    );
    const code = (err as { statusCode?: number } | null | undefined)
      ?.statusCode;
    return reply
      .status(code && code >= 400 && code < 500 ? code : 500)
      .send({ ok: false });
  });
  await app.register(helmet, { contentSecurityPolicy: false });
  const log = app.log;
  const atStart = await databaseState(db);
  if (atStart.state === "empty") throw new NotMigratedError();
  sayUnreachable(log, atStart);

  const known = new Set(everyModule(modules).map((e) => e.module.id));
  const main: Omit<BotInstance, "business"> = {
    id: "main",
    modules,
    lifecycleEmitter: createInMemoryLifecycleEmitter({ log }),
    sessionKeyPrefix: "main",
  };
  const started: Started[] = [];
  /** Modules whose addresses the server does not have. */
  const unaddressed = new Set<string>();
  const toldOfAddress = new Set<string>();
  /** True once the addresses are added: no more can be. */
  let addressed = false;
  /** Set while new settings are being taken into use. */
  let pending: BusinessConfig | undefined;

  /** Starts what the new settings make startable, and says what cannot be. */
  function changed(business: BusinessConfig): void {
    validateInstanceSymmetry({ ...main, business }, known);
    pending = business;
    for (const entry of startModules(
      modules,
      config,
      shared,
      started,
      !addressed
    )) {
      started.push(entry);
      const { webhooks = [], routes } = entry.runtime;
      if (addressed && (webhooks.length > 0 || routes)) {
        unaddressed.add(entry.module.id);
      }
    }
    pending = undefined;
    for (const entry of started) {
      const { id } = entry.module;
      if (!unaddressed.has(id) || toldOfAddress.has(id)) continue;
      if (!isOn(entry, business)) continue;
      toldOfAddress.add(id);
      log.error(
        { module: id },
        "this module's address needs a restart: it is not added while the program runs"
      );
    }
  }

  const settings = createSettingsStore({
    db,
    config,
    modules,
    seed: deps.business,
    log,
    changed,
  });
  const current = (): BusinessConfig => {
    // The set being taken into use, so that a module starting sees it.
    const business = pending ?? settings.peek()?.business;
    if (!business) throw new Error("the settings are not read yet");
    return business;
  };

  /** The channel, with the team's template of the settings `of` gives. */
  function channelFor(of: () => BusinessConfig): IChannelClient {
    let channel = createMetaWhatsAppClient(
      {
        token: config.META_WA_TOKEN,
        phoneNumberId: config.META_PHONE_NUMBER_ID,
        graphVersion: config.META_GRAPH_VERSION,
        get teamTemplate() {
          return of().channel.templates.ownerUpdate;
        },
        get teamTemplateLang() {
          return of().channel.templateLang ?? "he";
        },
      },
      log
    );
    if (config.ALLOWED_RECIPIENTS.length > 0) {
      channel = withRecipientAllowlist(channel, config.ALLOWED_RECIPIENTS, log);
    }
    return withOptOut(channel, db, log);
  }

  const budgetGuard = createInMemoryBudgetGuard({
    maxTurnsPerSession: config.AI_MAX_TURNS_PER_SESSION,
    dailyTokenBudget: config.AI_DAILY_TOKEN_BUDGET,
    circuitBreakerThreshold: config.AI_CIRCUIT_BREAKER_THRESHOLD,
    circuitBreakerCooldownMs: config.AI_CIRCUIT_BREAKER_COOLDOWN_SECONDS * 1000,
    initialDailyTokens: await loadDaily24hTokens(database.sql, log),
  });

  /** The model client holds the settings' time limits: one for each version. */
  const models = new WeakMap<BusinessConfig, ICountedAiClient>();
  function modelFor(business: BusinessConfig): ICountedAiClient {
    let model = models.get(business);
    if (!model) {
      // Counted outside the failover, so that a turn it saves counts once.
      model = countedAiClient({
        ai: buildAiClient(config, business, log),
        db,
        budgetGuard,
        log,
      });
      models.set(business, model);
    }
    return model;
  }

  // For modules and jobs, which are not one message: the newest settings.
  const channelClient = channelFor(current);
  const aiClient = {
    chat: (args) => modelFor(current()).chat(args),
  } as ICountedAiClient;

  const sessionStore = createPostgresSessionStore({
    db,
    idleTtlMinutes: config.SESSION_IDLE_TTL_MINUTES,
  });
  const clientStore = buildClientStore(db, log);
  const shared: Shared = {
    current: () => {
      const business = current();
      return { business, team: business.team };
    },
    db,
    channelClient,
    aiClient,
    sessionStore,
    clientStore,
    log,
  };

  /** The copy of the instruction texts, once it was begun. */
  let copied: Promise<void> | undefined;
  /** When a copy last failed, and why, as it was said. */
  let failedAt = -Infinity;
  let failure: string | undefined;
  /**
   * Once a start, when there are settings. Nothing waits for it: her texts come
   * from the code. One that failed is tried again, at most once a minute, and
   * said once for each reason.
   */
  function copyTexts(): void {
    if (!settings.peek() || Date.now() - failedAt < COPY_RETRY_MS) return;
    copied ??= syncInstructionDefaults(db, catalogue(modules)).catch(
      (err: unknown) => {
        copied = undefined;
        failedAt = Date.now();
        const reason = JSON.stringify(safeError(err));
        if (reason === failure) return;
        failure = reason;
        log.error({ error: safeError(err) }, "instruction texts not copied");
      }
    );
  }
  app.addHook("onClose", async () => copied);

  // Without a database there is nothing to read them from: asked again at
  // every message and by /health.
  if (atStart.state === "ready") await settings.refresh();
  copyTexts();

  app.get("/health", async (_request, reply) => {
    const now = await databaseState(db);
    if (now.state === "ready" && (await readNow())) {
      return settings.onOlderVersion()
        ? { ok: true, settings: "older_version" }
        : { ok: true };
    }
    if (now.state === "empty") log.error({}, NO_TABLES);
    sayUnreachable(log, now);
    return reply.status(503).send({ ok: false });
  });

  /** The settings in force; null, and said in the log, while there are none. */
  async function readNow(): Promise<Settings | null> {
    try {
      const now = await settings.refresh();
      copyTexts();
      return now;
    } catch (err) {
      const { faults } = err as { faults?: string[] };
      log.error(
        { error: safeError(err), fields: faults?.map(fieldOf) },
        "there are no settings to answer with"
      );
      return null;
    }
  }

  const handlerDeps: Omit<
    HandlerDeps,
    "instances" | "team" | "edits" | "channelClient" | "aiClient"
  > = {
    db,
    sessionStore,
    clientStore,
    budgetGuard,
    modules: started,
    ...(config.TRANSCRIPTION_API_KEY
      ? {
          transcribe: createTranscription({
            model: createOpenAI({
              apiKey: config.TRANSCRIPTION_API_KEY,
            }).transcription(config.TRANSCRIPTION_MODEL),
            log,
            ...(config.TRANSCRIPTION_LANGUAGE_HINT
              ? { languageHint: config.TRANSCRIPTION_LANGUAGE_HINT }
              : {}),
          }),
        }
      : {}),
    log,
    ownerRequestsPerHour: config.OWNER_REQUESTS_PER_HOUR,
    userInputMaxChars: config.AI_USER_INPUT_MAX_CHARS,
    outputMaxChars: config.AI_OUTPUT_MAX_CHARS,
  };

  /** What one message is answered with: all of it from one version. */
  function depsFor({ business, edits }: Settings): HandlerDeps {
    return {
      ...handlerDeps,
      edits,
      channelClient: channelFor(() => business),
      aiClient: modelFor(business),
      team: business.team,
      instances: { main: { ...main, business } },
    };
  }

  const minutes = 60_000;
  const perMessage = {
    base: { ...handlerDeps, channelClient, aiClient },
    read: readNow,
    depsFor,
    peek: settings.peek,
  };
  registerMetaWebhookRoute(app, perMessage, {
    appSecret: config.META_APP_SECRET,
    verifyToken: config.META_WEBHOOK_VERIFY_TOKEN,
    phoneNumberId: config.META_PHONE_NUMBER_ID,
    fetchMedia: createMetaMediaFetcher(
      {
        token: config.META_WA_TOKEN,
        graphVersion: config.META_GRAPH_VERSION,
      },
      log
    ),
    perSender: createInMemoryRateLimiter({
      max: config.RATE_LIMIT_PER_SENDER_MAX,
      windowMs: config.RATE_LIMIT_PER_SENDER_WINDOW_MINUTES * minutes,
    }),
    global: createInMemoryRateLimiter({
      max: config.RATE_LIMIT_GLOBAL_MAX,
      windowMs: config.RATE_LIMIT_GLOBAL_WINDOW_MINUTES * minutes,
    }),
    tooFast: createInMemoryRateLimiter({
      max: 1,
      windowMs: config.RATE_LIMIT_PER_SENDER_WINDOW_MINUTES * minutes,
    }),
    debounceMs: config.INBOUND_DEBOUNCE_MS,
    recoveryMinutes: config.INBOUND_RECOVERY_MINUTES,
    keepDays: config.INBOUND_KEEP_DAYS,
  });

  // Those that are on take their addresses first, in the order of the list.
  await registerModuleAddresses(app, started, settings, unaddressed);
  addressed = true;
  app.decorate("runJobs", async (now: Date) => {
    if (await readNow()) await runJobs(started, now, shared);
  });

  // Last, so that a start that fails leaves no update behind.
  const retention = startAiCallRetention({
    db,
    keepDays: config.AI_CALL_CONTENT_KEEP_DAYS,
    log,
  });
  app.addHook("onClose", retention.stop);

  return app;
}
