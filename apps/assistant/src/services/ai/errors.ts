import { APICallError, RetryError } from "ai";

export type AiFailureReason =
  | "limit"
  | "timeout"
  | "broken_answer"
  | "refused"
  | "network";

/** How long one attempt, and all the attempts of a reply together, may take. */
export interface AiLimits {
  callMs: number;
  totalMs: number;
}

export const DEFAULT_AI_LIMITS: AiLimits = { callMs: 60_000, totalMs: 150_000 };

/**
 * The one error a model call throws. It carries no text of the provider's: that
 * can quote the request, which holds what the customer wrote.
 */
export class AiCallError extends Error {
  constructor(
    readonly reason: AiFailureReason,
    readonly status: number | undefined,
    /** Worth trying another provider. */
    readonly retryable: boolean
  ) {
    super(
      `the AI call failed: ${reason}${status ? ` (status ${status})` : ""}`
    );
    this.name = "AiCallError";
  }
}

/** A single attempt that ran out of time. Retried like a busy server. */
export function attemptTimedOut(): APICallError {
  return new APICallError({
    message: "the attempt timed out",
    url: "",
    requestBodyValues: {},
    responseHeaders: { "retry-after-ms": "500" },
    isRetryable: true,
    data: { timedOut: true },
  });
}

export function toAiCallError(err: unknown, outOfTime: boolean): AiCallError {
  if (err instanceof AiCallError) return err;
  const inner = RetryError.isInstance(err) ? err.lastError : err;
  if (outOfTime) return new AiCallError("timeout", undefined, true);

  if (APICallError.isInstance(inner)) {
    const status = inner.statusCode;
    const retryable = status === 529 || status === 503 || inner.isRetryable;
    if ((inner.data as { timedOut?: boolean } | undefined)?.timedOut) {
      return new AiCallError("timeout", undefined, true);
    }
    if (status === 429 || status === 529 || status === 503) {
      return new AiCallError("limit", status, retryable);
    }
    if (status === undefined || status >= 500) {
      return new AiCallError("network", status, retryable);
    }
    if (status >= 400) return new AiCallError("refused", status, retryable);
    return new AiCallError("broken_answer", status, retryable);
  }
  return new AiCallError("broken_answer", undefined, false);
}
