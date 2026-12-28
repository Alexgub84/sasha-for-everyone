import { describe, it, expect, vi } from "vitest";
import { APICallError } from "ai";
import { createFailoverAiClient } from "./failover.js";
import { createFakeAiClient } from "./fake.js";
import type { PinoLike } from "../../modules/types.js";

function silentLog(): PinoLike {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function overloaded(): APICallError {
  return new APICallError({
    message: "Overloaded",
    url: "https://api.anthropic.com/v1/messages",
    requestBodyValues: {},
    statusCode: 529,
    isRetryable: true,
  });
}

function authError(): APICallError {
  return new APICallError({
    message: "invalid x-api-key",
    url: "https://api.anthropic.com/v1/messages",
    requestBodyValues: {},
    statusCode: 401,
    isRetryable: false,
  });
}

const chatArgs = {
  messages: [{ role: "user" as const, content: "hi" }],
  systemPrompt: "sys",
};

describe("createFailoverAiClient", () => {
  it("falls over to the secondary when the primary throws a retryable 529", async () => {
    const primary = createFakeAiClient();
    const secondary = createFakeAiClient();
    primary.setNextError(overloaded());
    secondary.setNextResponse({ text: "from secondary", toolCalls: [] });

    const router = createFailoverAiClient({
      primary,
      secondary,
      log: silentLog(),
    });
    const res = await router.chat(chatArgs);

    expect(res.text).toBe("from secondary");
    expect(res.servedBy).toBe("secondary");
    expect(primary.getCallHistory()).toHaveLength(1);
    expect(secondary.getCallHistory()).toHaveLength(1);
  });

  it("does NOT fall over on a non-retryable 4xx — rethrows, secondary untouched", async () => {
    const primary = createFakeAiClient();
    const secondary = createFakeAiClient();
    primary.setNextError(authError());

    const router = createFailoverAiClient({
      primary,
      secondary,
      log: silentLog(),
    });

    await expect(router.chat(chatArgs)).rejects.toThrow("invalid x-api-key");
    expect(secondary.getCallHistory()).toHaveLength(0);
  });

  it("serves from the primary when it succeeds — secondary untouched", async () => {
    const primary = createFakeAiClient();
    const secondary = createFakeAiClient();
    primary.setNextResponse({ text: "from primary", toolCalls: [] });

    const router = createFailoverAiClient({
      primary,
      secondary,
      log: silentLog(),
    });
    const res = await router.chat(chatArgs);

    expect(res.text).toBe("from primary");
    expect(res.servedBy).toBe("primary");
    expect(secondary.getCallHistory()).toHaveLength(0);
  });

  it("rethrows when the primary is retryable AND the secondary also fails", async () => {
    const primary = createFakeAiClient();
    const secondary = createFakeAiClient();
    primary.setNextError(overloaded());
    secondary.setNextError(new Error("openai down"));

    const router = createFailoverAiClient({
      primary,
      secondary,
      log: silentLog(),
    });

    await expect(router.chat(chatArgs)).rejects.toThrow("openai down");
    expect(primary.getCallHistory()).toHaveLength(1);
    expect(secondary.getCallHistory()).toHaveLength(1);
  });

  it("forwards tools + maxSteps to whichever leg serves", async () => {
    const primary = createFakeAiClient();
    const secondary = createFakeAiClient();
    primary.setNextError(overloaded());
    secondary.setNextResponse({ text: "ok", toolCalls: [] });

    const router = createFailoverAiClient({
      primary,
      secondary,
      log: silentLog(),
    });
    await router.chat({
      ...chatArgs,
      tools: { book_meeting: {} } as never,
      maxSteps: 3,
    });

    // fake records Object.keys(tools); both legs see the same toolset
    expect(primary.getCallHistory()[0].tools).toEqual(["book_meeting"]);
    expect(secondary.getCallHistory()[0].tools).toEqual(["book_meeting"]);
  });
});
