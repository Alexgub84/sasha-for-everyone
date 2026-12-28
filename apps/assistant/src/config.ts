import { isIP } from "node:net";
import { phoneSchema } from "@sasha/business-config";
import { z } from "zod";

const flagList = z
  .string()
  .default("")
  // "," would otherwise read as an empty list, which restricts nothing.
  .refine((s) => s.trim() === "" || s.split(",").some((p) => p.trim()), {
    error: "has no number in it: list numbers (digits only), or remove it",
  })
  .transform((s) =>
    s
      .split(",")
      .map((p) => p.trim())
      .filter(Boolean)
  );

const wholeNumber = (
  name: string,
  fallback: number,
  lowest = 1,
  highest = Number.MAX_SAFE_INTEGER
) => {
  const range =
    highest === Number.MAX_SAFE_INTEGER
      ? `, ${lowest} or more`
      : ` from ${lowest} to ${highest}`;
  const error = `must be a whole number${range}. Example: ${name}=${fallback}`;
  return z.coerce
    .number({ error })
    .int({ error })
    .min(lowest, { error })
    .max(highest, { error })
    .default(fallback);
};

/** A line left empty in an env file means the setting is not given. */
const optional = z
  .string()
  .optional()
  .transform((s) => s || undefined);

/** Letters, digits and hyphens between dots, with a letter somewhere. */
const HOST_NAME = /^(?=.*[a-z])[a-z0-9-]+(\.[a-z0-9-]+)*$/i;

const required = (example: string) =>
  z.string({ error: `is missing. Example: ${example}` }).min(1, {
    error: `is empty. Example: ${example}`,
  });

const envSchema = z.object({
  PORT: wholeNumber("PORT", 3000, 1, 65535),
  // A name that nothing answers to is only found by looking it up, at start.
  HOST: z
    .string()
    .refine(
      (host) => isIP(host) > 0 || HOST_NAME.test(host),
      "must be an IP address or a host name. Example: HOST=0.0.0.0"
    )
    .default("0.0.0.0"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"], {
      error:
        "must be one of fatal, error, warn, info, debug, trace, silent. Example: LOG_LEVEL=info",
    })
    .default("info"),
  LOGTAIL_TOKEN: optional,

  BUSINESS_CONFIG_PATH: z.string().default("./business.yaml"),
  /** The same settings file, base64. Wins over the path. */
  BUSINESS_CONFIG_B64: optional,

  DATABASE_URL: required(
    "postgresql://name:password@db.example.com:5432/database"
  ),
  /** A conversation ends after this long with no message. */
  SESSION_IDLE_TTL_MINUTES: wholeNumber("SESSION_IDLE_TTL_MINUTES", 720),
  DATABASE_CONNECT_TIMEOUT_SECONDS: wholeNumber(
    "DATABASE_CONNECT_TIMEOUT_SECONDS",
    10
  ),
  DATABASE_QUERY_TIMEOUT_SECONDS: wholeNumber(
    "DATABASE_QUERY_TIMEOUT_SECONDS",
    15
  ),

  AI_API_KEY: required("the key from your Anthropic account"),
  AI_MODEL: z.string().default("claude-sonnet-5-6"),
  /** With a key, an OpenAI model answers when the first provider is down. */
  AI_FALLBACK_API_KEY: optional,
  AI_FALLBACK_MODEL: z.string().default("gpt-5.4-mini"),

  /** With an OpenAI key, voice notes are heard. Without, she asks to type. */
  TRANSCRIPTION_API_KEY: optional,
  TRANSCRIPTION_MODEL: z.string().default("whisper-1"),
  TRANSCRIPTION_LANGUAGE_HINT: optional
    .transform((code) => code?.toLowerCase())
    .refine(
      (code) => code === undefined || /^[a-z]{2}$/.test(code),
      "must be a two letter language code. Example: TRANSCRIPTION_LANGUAGE_HINT=he"
    ),

  META_WA_TOKEN: required("the system user token from Meta"),
  META_APP_SECRET: required("the App Secret of your Meta app"),
  META_PHONE_NUMBER_ID: required(
    "the id of your number, on the API setup page"
  ),
  META_WEBHOOK_VERIFY_TOKEN: required("any long random text you choose"),
  META_GRAPH_VERSION: z
    .string()
    .regex(
      /^v\d+\.\d+$/,
      "must look like v25.0. Example: META_GRAPH_VERSION=v25.0"
    )
    .default("v25.0"),

  /** When not empty, only these numbers are written to. For a trial copy. */
  ALLOWED_RECIPIENTS: flagList.pipe(z.array(phoneSchema)),

  /** Messages of one chat that arrive within this are answered together. */
  INBOUND_DEBOUNCE_MS: wholeNumber("INBOUND_DEBOUNCE_MS", 2000, 0),
  /** At start, an unanswered message this new is answered. */
  INBOUND_RECOVERY_MINUTES: wholeNumber("INBOUND_RECOVERY_MINUTES", 60),
  /** Ids of received messages are kept this long. */
  INBOUND_KEEP_DAYS: wholeNumber("INBOUND_KEEP_DAYS", 14),
  /** What the model was told and answered is kept this long. */
  AI_CALL_CONTENT_KEEP_DAYS: wholeNumber(
    "AI_CALL_CONTENT_KEEP_DAYS",
    30,
    1,
    36_500
  ),
  /** Requests of one person that reach the owner in an hour. */
  OWNER_REQUESTS_PER_HOUR: wholeNumber("OWNER_REQUESTS_PER_HOUR", 3),
  RATE_LIMIT_PER_SENDER_MAX: wholeNumber("RATE_LIMIT_PER_SENDER_MAX", 20),
  RATE_LIMIT_PER_SENDER_WINDOW_MINUTES: wholeNumber(
    "RATE_LIMIT_PER_SENDER_WINDOW_MINUTES",
    1
  ),
  RATE_LIMIT_GLOBAL_MAX: wholeNumber("RATE_LIMIT_GLOBAL_MAX", 600),
  RATE_LIMIT_GLOBAL_WINDOW_MINUTES: wholeNumber(
    "RATE_LIMIT_GLOBAL_WINDOW_MINUTES",
    1
  ),

  AI_MAX_TURNS_PER_SESSION: wholeNumber("AI_MAX_TURNS_PER_SESSION", 30),
  AI_DAILY_TOKEN_BUDGET: wholeNumber("AI_DAILY_TOKEN_BUDGET", 1_000_000),
  AI_CIRCUIT_BREAKER_THRESHOLD: wholeNumber("AI_CIRCUIT_BREAKER_THRESHOLD", 5),
  AI_CIRCUIT_BREAKER_COOLDOWN_SECONDS: wholeNumber(
    "AI_CIRCUIT_BREAKER_COOLDOWN_SECONDS",
    60
  ),
  AI_USER_INPUT_MAX_CHARS: wholeNumber("AI_USER_INPUT_MAX_CHARS", 2000),
  AI_OUTPUT_MAX_CHARS: wholeNumber("AI_OUTPUT_MAX_CHARS", 1500),
  /** The longest answer the model may write, thinking included, in tokens. */
  AI_MAX_ANSWER_TOKENS: wholeNumber("AI_MAX_ANSWER_TOKENS", 4000),
});

/** Every name read from the environment. */
export const SETTING_NAMES = Object.keys(envSchema.shape);

export type AppConfig = z.infer<typeof envSchema>;

/**
 * Settings that may hold a space: an address the database client judges, a
 * file path, base64 that a tool wrapped over lines, a list. Every other
 * setting is a key, an id or one word, where a space is a bad paste.
 */
const MAY_HOLD_SPACES = new Set([
  "DATABASE_URL",
  "BUSINESS_CONFIG_PATH",
  "BUSINESS_CONFIG_B64",
  "ALLOWED_RECIPIENTS",
]);

/**
 * A space, a line break (`\s` holds the no-break space too) or a character a
 * paste can carry that shows nothing: Unicode's format characters, such as the
 * zero-width space, the joiners and the marks of writing direction.
 */
const BLANK = "[\\s\\p{Cf}]";
const AROUND = new RegExp(`^${BLANK}+|${BLANK}+$`, "gu");
const INSIDE = new RegExp(BLANK, "u");

/**
 * Drops the spaces and line breaks a paste leaves around a value, for every
 * setting. `createDbClient` does it itself for the database address.
 */
function trimmed(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(env).map(([name, value]) => [
      name,
      name === "DATABASE_URL" ? value : value?.replace(AROUND, ""),
    ])
  );
}

/**
 * The settings, and one line for each wrong one. A wrong one is left out of
 * `config`, so that the rest can still be checked. No line repeats a value.
 */
export function readConfig(env: NodeJS.ProcessEnv): {
  config: AppConfig;
  faults: string[];
} {
  const given = trimmed(env);
  const wrong = new Map<string, string>();
  for (const name of SETTING_NAMES) {
    if (!MAY_HOLD_SPACES.has(name) && INSIDE.test(given[name] ?? "")) {
      wrong.set(
        name,
        `${name}: has a space, a line break or an unseen character inside it. Example: ${name}=the value copied again, in one piece`
      );
    }
  }
  const result = envSchema.safeParse(given);
  for (const issue of result.error?.issues ?? []) {
    const name = String(issue.path[0]);
    if (wrong.has(name)) continue;
    const example =
      name === "ALLOWED_RECIPIENTS" ? `. Example: ${name}=972500000001` : "";
    wrong.set(name, `${name}: ${issue.message}${example}`);
  }
  const config = Object.fromEntries(
    Object.entries(envSchema.shape)
      .filter(([name]) => !wrong.has(name))
      .map(([name, schema]) => [name, schema.parse(given[name])])
  ) as AppConfig;
  return { config, faults: [...wrong.values()] };
}

/** The first lines of every refusal to start. */
export function refusal(faults: readonly string[]): string {
  const lines = faults.map((line) => `  - ${line}`);
  return `Some settings are wrong. Fix them and start again:\n${lines.join("\n")}`;
}

/** Never repeats a value: most of them are secrets. */
export function parseConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const { config, faults } = readConfig(env);
  if (faults.length > 0) throw new Error(refusal(faults));
  return config;
}
