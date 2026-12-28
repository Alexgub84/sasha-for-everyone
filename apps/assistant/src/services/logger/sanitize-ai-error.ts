import { safeError } from "../../utils/safe-error.js";

/**
 * Pino `err` serializer that keeps Vercel AI SDK errors (`AI_APICallError`,
 * `AI_RetryError`, …) out of the prompt-leak business.
 *
 * The SDK attaches the whole request (`requestBodyValues` = system prompt,
 * messages, tool schemas), the raw `responseBody`, `responseHeaders` and a
 * stack to every API error as enumerable properties, so pino's standard `err`
 * serializer ships the entire prompt into log storage on every failure. Here
 * an AI SDK error is reduced to what an operator needs to diagnose it —
 * name, status, url, request id, provider error type,
 * retryability — and nested errors (`RetryError.errors`) get the same
 * treatment.
 */
export interface SanitizedAiError {
  name: string;
  statusCode?: number;
  url?: string;
  requestId?: string;
  providerErrorType?: string;
  isRetryable?: boolean;
  reason?: string;
  errors?: SanitizedAiError[];
}

const STRIPPED_KEYS = [
  "requestBodyValues",
  "responseBody",
  "responseHeaders",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

/** An AI SDK error: `AI_*` name, or any object carrying the request payload. */
export function isAiSdkError(value: unknown): boolean {
  if (!isRecord(value)) return false;
  const name = value["name"];
  if (typeof name === "string" && name.startsWith("AI_")) return true;
  return STRIPPED_KEYS.some((key) => key in value);
}

function pickRequestId(headers: unknown): string | undefined {
  if (!isRecord(headers)) return undefined;
  for (const key of ["request-id", "x-request-id", "cf-ray"]) {
    const v = headers[key];
    if (typeof v === "string" && v.length > 0) return v;
  }
  return undefined;
}

function pickProviderErrorType(data: unknown): string | undefined {
  if (!isRecord(data)) return undefined;
  const error = data["error"];
  if (isRecord(error) && typeof error["type"] === "string") {
    return error["type"];
  }
  return typeof data["type"] === "string" ? data["type"] : undefined;
}

export function sanitizeAiError(err: unknown): SanitizedAiError {
  const rec: Record<string, unknown> = isRecord(err) ? err : {};
  // Not the provider's message: it can quote the request.
  const out: SanitizedAiError = {
    name: typeof rec["name"] === "string" ? rec["name"] : "Error",
  };
  if (typeof rec["statusCode"] === "number") out.statusCode = rec["statusCode"];
  if (typeof rec["url"] === "string") out.url = rec["url"];
  const requestId = pickRequestId(rec["responseHeaders"]);
  if (requestId) out.requestId = requestId;
  const providerErrorType = pickProviderErrorType(rec["data"]);
  if (providerErrorType) out.providerErrorType = providerErrorType;
  if (typeof rec["isRetryable"] === "boolean") {
    out.isRetryable = rec["isRetryable"];
  }
  if (typeof rec["reason"] === "string") out.reason = rec["reason"];
  if (Array.isArray(rec["errors"])) {
    out.errors = rec["errors"].map((e) => sanitizeAiError(e));
  }
  return out;
}

/**
 * Drop-in for `serializers.err`: AI SDK errors are sanitized, every other error
 * keeps only what `safeError` lets through.
 */
export function serializeErr(err: unknown): unknown {
  return isAiSdkError(err) ? sanitizeAiError(err) : safeError(err);
}
