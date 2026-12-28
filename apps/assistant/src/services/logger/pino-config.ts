import type { LoggerOptions } from "pino";
import { safeError } from "../../utils/safe-error.js";
import { serializeErr } from "./sanitize-ai-error.js";

export const REDACT_PATHS: string[] = [
  // Root-level secrets
  "apiKey",
  "ANTHROPIC_API_KEY",
  "AI_API_KEY",
  "AI_FALLBACK_API_KEY",
  "TRANSCRIPTION_API_KEY",
  "OPEN_AI_KEY",
  "META_WA_TOKEN",
  "META_APP_SECRET",
  "META_WEBHOOK_VERIFY_TOKEN",
  "META_LEADS_PAGE_TOKEN",
  "META_LEADS_APP_SECRET",
  "META_LEADS_VERIFY_TOKEN",
  "field_data",
  "fieldData",
  "LOGTAIL_TOKEN",
  "TELEGRAM_ALERT_BOT_TOKEN",
  "GOOGLE_SERVICE_ACCOUNT_JSON",
  "googleServiceAccountJson",
  "token",
  "authorization",
  "password",
  // One level deep
  "*.apiKey",
  "*.ANTHROPIC_API_KEY",
  "*.AI_API_KEY",
  "*.AI_FALLBACK_API_KEY",
  "*.TRANSCRIPTION_API_KEY",
  "*.OPEN_AI_KEY",
  "*.META_WA_TOKEN",
  "*.META_APP_SECRET",
  "*.META_WEBHOOK_VERIFY_TOKEN",
  "*.META_LEADS_PAGE_TOKEN",
  "*.META_LEADS_APP_SECRET",
  "*.META_LEADS_VERIFY_TOKEN",
  "*.field_data",
  "*.fieldData",
  "*.LOGTAIL_TOKEN",
  "*.TELEGRAM_ALERT_BOT_TOKEN",
  "*.GOOGLE_SERVICE_ACCOUNT_JSON",
  "*.googleServiceAccountJson",
  "*.token",
  "*.authorization",
  "*.password",
  // HTTP headers
  "req.headers.authorization",
  "req.headers.cookie",
  'res.headers["set-cookie"]',
  // Raw WhatsApp inbound content (Meta Cloud API webhook payload). fast-redact
  // allows only ONE wildcard per path, so the deep
  // `entry[*].changes[*].value.messages[*].text.body` form cannot be expressed;
  // redact every change wholesale (text, button titles, contact names) and keep
  // only `entry[].id` (the WABA id) visible for debugging.
  "body.entry[*].changes",
  // Vercel AI SDK error payloads. The `err` key is handled by the
  // `serializeErr` serializer below; these paths are defence in depth for an
  // AI error that lands under another key (`error`, a spread, a child object).
  "requestBodyValues",
  "responseBody",
  "responseHeaders",
  "*.requestBodyValues",
  "*.responseBody",
  "*.responseHeaders",
  "error.errors",
  "error.lastError",
  "error.cause",
  "error.aggregateErrors",
];

/**
 * pino takes a missing message from the error's own words, which the serializer
 * never sees, and the server's fallback error handler passes those words as the
 * message itself. Both are replaced.
 */
function wordsFor(args: unknown[]): unknown[] {
  const [first, words, ...rest] = args;
  const err =
    first instanceof Error ? first : (first as { err?: unknown } | null)?.err;
  const raw = (err as { message?: unknown } | null | undefined)?.message;
  if (typeof raw !== "string") return args;
  if (words !== undefined && words !== raw) return args;
  return [first, safeError(err).message ?? "an error", ...rest];
}

export interface LoggerSettings {
  LOG_LEVEL: string;
  /** When set, logs are also sent to the Logtail service. */
  LOGTAIL_TOKEN?: string;
}

export function getPinoLoggerOptions(config: LoggerSettings): LoggerOptions {
  return {
    level: config.LOG_LEVEL,
    redact: {
      paths: REDACT_PATHS,
      censor: "[Redacted]",
    },
    serializers: { err: serializeErr },
    hooks: {
      logMethod(args, method) {
        method.apply(this, wordsFor(args) as Parameters<typeof method>);
      },
    },
    ...(config.LOGTAIL_TOKEN
      ? {
          transport: {
            targets: [
              {
                target: "@logtail/pino",
                options: { sourceToken: config.LOGTAIL_TOKEN },
              },
              // The same lines on standard output (file descriptor 1).
              { target: "pino/file", options: { destination: 1 } },
            ],
          },
        }
      : {}),
  };
}
