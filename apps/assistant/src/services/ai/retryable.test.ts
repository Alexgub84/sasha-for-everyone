import { describe, it, expect } from "vitest";
import { APICallError, RetryError } from "ai";
import { isRetryableAiError } from "./retryable.js";

function apiError(statusCode: number, isRetryable: boolean): APICallError {
  return new APICallError({
    message: "boom",
    url: "https://api.anthropic.com/v1/messages",
    requestBodyValues: {},
    statusCode,
    isRetryable,
  });
}

describe("isRetryableAiError", () => {
  it("treats a bare 529 (Overloaded) APICallError as retryable", () => {
    expect(isRetryableAiError(apiError(529, true))).toBe(true);
  });

  it("treats a 503 APICallError as retryable", () => {
    // statusCode wins even if the SDK didn't flag isRetryable
    expect(isRetryableAiError(apiError(503, false))).toBe(true);
  });

  it("honors APICallError.isRetryable when status is not 529/503", () => {
    expect(isRetryableAiError(apiError(500, true))).toBe(true);
  });

  it("unwraps a RetryError to its lastError (529 → retryable)", () => {
    const retry = new RetryError({
      message: "Failed after 5 attempts. Last error: Overloaded",
      reason: "maxRetriesExceeded",
      errors: [apiError(529, true), apiError(529, true)],
    });
    expect(isRetryableAiError(retry)).toBe(true);
  });

  it("does NOT fail over on 4xx auth/validation errors", () => {
    expect(isRetryableAiError(apiError(401, false))).toBe(false);
    expect(isRetryableAiError(apiError(400, false))).toBe(false);
    expect(isRetryableAiError(apiError(422, false))).toBe(false);
  });

  it("does NOT fail over on a RetryError wrapping a 4xx", () => {
    const retry = new RetryError({
      message: "Failed",
      reason: "errorNotRetryable",
      errors: [apiError(401, false)],
    });
    expect(isRetryableAiError(retry)).toBe(false);
  });

  it("does NOT fail over on a plain non-API Error", () => {
    expect(isRetryableAiError(new Error("network blip"))).toBe(false);
  });

  it("does NOT fail over on null/undefined", () => {
    expect(isRetryableAiError(null)).toBe(false);
    expect(isRetryableAiError(undefined)).toBe(false);
  });
});
