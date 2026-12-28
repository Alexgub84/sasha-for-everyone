/** The model call has a time limit and fails as one kind of error. */
import { createAnthropic } from "@ai-sdk/anthropic";
import { describe, expect, it, vi } from "vitest";
import { createAiClient, createAiClientFromSettings } from "./real.js";
import { AiCallError, type AiLimits } from "./errors.js";

const SECRET = "Rina's private message";

function client(answer: typeof fetch, limits?: AiLimits) {
  const log = { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
  const provider = createAnthropic({ apiKey: "test-key", fetch: answer });
  const ai = createAiClient({ model: provider("claude-test"), log, limits });
  const call = (maxRetries?: number) =>
    ai.chat({
      maxRetries,
      systemPrompt: "rules",
      messages: [{ role: "user", content: SECRET }],
    });
  return { call, log };
}

/** Never answers; ends only when the caller gives up. */
const silent: typeof fetch = (_url, init) =>
  new Promise((_resolve, reject) => {
    const signal = init!.signal!;
    signal.addEventListener("abort", () => reject(signal.reason));
  });

const status =
  (code: number, body: string): typeof fetch =>
  async () =>
    new Response(body, {
      status: code,
      headers: { "content-type": "application/json", "retry-after-ms": "0" },
    });

const failure = JSON.stringify({
  type: "error",
  error: { type: "x", message: SECRET },
});

async function errorOf(call: () => Promise<unknown>): Promise<AiCallError> {
  const err = await call().then(
    () => undefined,
    (e: unknown) => e
  );
  expect(err).toBeInstanceOf(AiCallError);
  return err as AiCallError;
}

describe("the time limit", () => {
  it("ends one attempt and tries again, five times in all", async () => {
    const answer = vi.fn(silent);
    const { call } = client(answer, { callMs: 20, totalMs: 60_000 });
    expect((await errorOf(call)).reason).toBe("timeout");
    expect(answer).toHaveBeenCalledTimes(5);
  }, 60_000);

  it("ends all the attempts together", async () => {
    const answer = vi.fn(silent);
    const { call } = client(answer, { callMs: 60_000, totalMs: 50 });
    expect((await errorOf(call)).reason).toBe("timeout");
    expect(answer).toHaveBeenCalledTimes(1);
  });
});

describe("a failure has one reason and no one's words", () => {
  it.each<[string, typeof fetch, number?]>([
    ["limit", status(429, failure)],
    ["refused", status(400, failure)],
    ["broken_answer", status(200, `{"oops": "${SECRET}"}`)],
    [
      "network",
      async () => {
        throw new TypeError("fetch failed", { cause: new Error("ECONNRESET") });
      },
      // No retries: the SDK waits seconds between them on a dead network.
      0,
    ],
  ])(
    "%s",
    async (reason, answer, maxRetries) => {
      const { call, log } = client(answer);
      const err = await errorOf(() => call(maxRetries));
      expect(err.reason).toBe(reason);
      expect(err.message).not.toContain(SECRET);
      expect(err.cause).toBeUndefined();
      expect(log.error).toHaveBeenCalled();
      expect(JSON.stringify(log.error.mock.calls)).not.toContain(SECRET);
    },
    60_000
  );
});

it("takes its limits from the business's settings", async () => {
  const provider = createAnthropic({ apiKey: "test-key", fetch: silent });
  const ai = createAiClientFromSettings(
    { modelTimeLimits: { perCallSeconds: 60, totalSeconds: 0.05 } },
    { model: provider("claude-test") }
  );
  const err = await errorOf(() =>
    ai.chat({ systemPrompt: "rules", messages: [] })
  );
  expect(err.reason).toBe("timeout");
}, 10_000);

describe("the length of an answer", () => {
  const sentLimits = async (maxAnswerTokens?: number): Promise<unknown> => {
    const bodies: Record<string, unknown>[] = [];
    const answer: typeof fetch = async (_url, init) => {
      bodies.push(JSON.parse(String(init?.body)));
      return new Response(failure, {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    };
    const provider = createAnthropic({ apiKey: "test-key", fetch: answer });
    const ai = createAiClientFromSettings(
      { modelTimeLimits: { perCallSeconds: 60, totalSeconds: 150 } },
      { model: provider("claude-test"), maxAnswerTokens }
    );
    await errorOf(() =>
      ai.chat({
        systemPrompt: "rules",
        messages: [{ role: "user", content: "a" }],
      })
    );
    return bodies[0]!["max_tokens"];
  };

  it("goes with every call, from the settings", async () => {
    expect(await sentLimits(321)).toBe(321);
  });

  it("has a default", async () => {
    expect(await sentLimits()).toBe(4000);
  });
});
