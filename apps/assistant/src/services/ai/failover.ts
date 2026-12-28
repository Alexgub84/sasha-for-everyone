import type { IAiClient, AiResponse } from "./types.js";
import type { PinoLike } from "../../modules/types.js";
import { isRetryableAiError } from "./retryable.js";
import { safeError } from "../../utils/safe-error.js";

/**
 * Wraps two AI clients into a single `IAiClient` that fails over from primary
 * to secondary on a *retryable* primary failure (Anthropic 529 Overloaded /
 * 503), and otherwise behaves exactly like the primary.
 *
 * Contract (one `chat()` call):
 *   1. Try the primary. On success, tag `servedBy: "primary"` and return.
 *   2. On a primary throw that is NOT retryable (e.g. 4xx auth/validation),
 *      rethrow immediately — the handler deflects. The secondary is never hit.
 *   3. On a retryable primary throw, call the secondary. On success, tag
 *      `servedBy: "secondary"` and return.
 *   4. If the secondary also throws, rethrow — the handler's catch is the
 *      "all providers failed" branch and sends the deflect. This is the ONLY
 *      path where a retryable primary failure still deflects.
 *
 * Each leg runs its own `maxRetries` internally, so a primary throw here means
 * the SDK already exhausted its retries (an `AI_RetryError`).
 */
export function createFailoverAiClient(args: {
  primary: IAiClient;
  secondary: IAiClient;
  log?: PinoLike;
  isRetryable?: (err: unknown) => boolean;
}): IAiClient {
  const { primary, secondary, log } = args;
  const isRetryable = args.isRetryable ?? isRetryableAiError;

  return {
    async chat(chatArgs): Promise<AiResponse> {
      try {
        const res = await primary.chat(chatArgs);
        return { ...res, servedBy: "primary" };
      } catch (err) {
        if (!isRetryable(err)) {
          // Non-retryable (4xx auth/validation, unknown errors): no failover.
          throw err;
        }
        log?.warn(
          { error: safeError(err) },
          "primary AI provider failed with a retryable error — failing over to secondary"
        );
        const res = await secondary.chat(chatArgs);
        log?.info({}, "secondary AI provider served the turn after failover");
        return { ...res, servedBy: "secondary" };
      }
    },
  };
}
