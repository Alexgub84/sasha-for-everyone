import { APICallError, RetryError } from "ai";
import { AiCallError } from "./errors.js";

/**
 * Decides whether an AI call failure should trigger a failover to the secondary
 * provider (true) or deflect directly (false).
 *
 * Retryable = the primary was transiently unavailable: Anthropic HTTP 529
 * (Overloaded) or 503, or any APICallError the SDK itself flagged
 * `isRetryable`. After `maxRetries` is exhausted the SDK throws a `RetryError`
 * wrapping the underlying `APICallError` as `lastError`, so we unwrap one level.
 *
 * NON-retryable (returns false → deflect, no failover): 4xx auth/validation
 * errors, plain non-API errors, and anything we don't recognize. Failing over
 * on a 4xx would just burn the secondary on the same bad request.
 */
export function isRetryableAiError(err: unknown): boolean {
  if (err instanceof AiCallError) return err.retryable;

  const inner = RetryError.isInstance(err) ? err.lastError : err;

  if (APICallError.isInstance(inner)) {
    if (inner.statusCode === 529 || inner.statusCode === 503) return true;
    return inner.isRetryable;
  }

  return false;
}
