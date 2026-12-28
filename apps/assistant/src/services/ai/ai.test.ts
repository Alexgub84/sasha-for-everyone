import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { jsonSchema } from "ai";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createAiClient } from "./real.js";
import { createFakeAiClient } from "./fake.js";
import type { PinoLike } from "../../modules/types.js";

// Exact shape Anthropic API returns for a text-only response
const anthropicTextResponse = {
  id: "msg_123",
  type: "message",
  role: "assistant",
  content: [{ type: "text", text: "Hello from Green Gate!" }],
  model: "claude-sonnet-4-6",
  stop_reason: "end_turn",
  stop_sequence: null,
  usage: { input_tokens: 10, output_tokens: 5 },
};

// Exact shape Anthropic API returns when the model makes a tool call
const anthropicToolCallResponse = {
  id: "msg_456",
  type: "message",
  role: "assistant",
  content: [
    {
      type: "tool_use",
      id: "toolu_abc123",
      name: "get_availability",
      input: { date: "2026-05-17" },
    },
  ],
  model: "claude-sonnet-4-6",
  stop_reason: "tool_use",
  stop_sequence: null,
  usage: { input_tokens: 50, output_tokens: 20 },
};

// v5's provider-utils reads the body via `response.body.getReader()` (a real
// ReadableStream), not `.json()`/`.text()` — a hand-stubbed plain object with
// no `.body` stream reads back as empty and fails JSON parsing. Construct a
// real `Response` so the stream exists, same as an actual fetch would return.
function makeOkResponse(body: unknown) {
  return new Response(JSON.stringify(body), {
    status: 200,
    headers: { "content-type": "application/json" },
  });
}

function makeErrorResponse(status: number, body: unknown) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

describe("createAiClient (real, fetch-mocked)", () => {
  beforeEach(() => {
    vi.stubGlobal("fetch", vi.fn());
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("returns parsed text from Anthropic response", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      makeOkResponse(anthropicTextResponse)
    );

    const client = createAiClient({
      model: createAnthropic({ apiKey: "test-key" })("claude-sonnet-4-6"),
    });
    const result = await client.chat({
      messages: [{ role: "user", content: "What are your hours?" }],
      systemPrompt: "You are a helpful assistant.",
    });
    expect(result.text).toBe("Hello from Green Gate!");
    expect(result.toolCalls).toEqual([]);
    expect(result.usage?.promptTokens).toBe(10);
    expect(result.usage?.completionTokens).toBe(5);
  });

  it("maps tool_use content blocks to toolCalls array", async () => {
    // generateText defaults to maxSteps=1: executes tool but makes no follow-up API call.
    // result.text is empty (tool_use response has no text content).
    vi.mocked(globalThis.fetch).mockResolvedValueOnce(
      makeOkResponse(anthropicToolCallResponse)
    );

    const client = createAiClient({
      model: createAnthropic({ apiKey: "test-key" })("claude-sonnet-4-6"),
    });
    const result = await client.chat({
      messages: [{ role: "user", content: "When is the next free slot?" }],
      systemPrompt: "You are a helpful assistant.",
      tools: {
        get_availability: {
          description: "Check calendar availability",
          inputSchema: jsonSchema<{ date?: string }>({
            type: "object",
            properties: { date: { type: "string" } },
          }),
          execute: async () => ({ slots: ["2026-05-17T09:00:00Z"] }),
        },
      },
    });

    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].toolName).toBe("get_availability");
    expect(result.toolCalls[0].args).toEqual({ date: "2026-05-17" });
    expect(result.text).toBe(""); // no text content in a pure tool_use response
  });

  it("rejects on 401 Unauthorized (no retries)", async () => {
    vi.mocked(globalThis.fetch).mockResolvedValue(
      makeErrorResponse(401, {
        type: "error",
        error: { type: "authentication_error", message: "Invalid API key" },
      })
    );

    const client = createAiClient({
      model: createAnthropic({ apiKey: "bad-key" })("claude-sonnet-4-6"),
    });
    await expect(
      client.chat({
        messages: [{ role: "user", content: "Hello" }],
        systemPrompt: "You are helpful.",
        maxRetries: 0,
      })
    ).rejects.toThrow();
  });

  it("marks system prompt with anthropic cache_control: ephemeral for prompt caching", async () => {
    // Capture the outbound fetch body to verify the wire-level Anthropic request.
    // Prompt caching for the system prompt requires `cache_control: { type: "ephemeral" }`
    // on the system block. Without this marker, every turn re-bills the full system
    // prompt at full input-token rate.
    const fetchMock = vi
      .fn()
      .mockResolvedValue(makeOkResponse(anthropicTextResponse));
    vi.mocked(globalThis.fetch).mockImplementation(fetchMock);

    const client = createAiClient({
      model: createAnthropic({ apiKey: "test-key" })("claude-sonnet-4-6"),
    });
    await client.chat({
      messages: [{ role: "user", content: "Hi" }],
      systemPrompt: "You are a helpful assistant.",
    });

    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const body = JSON.parse(init.body as string) as {
      system?: Array<{
        type: string;
        text: string;
        cache_control?: { type: string };
      }>;
    };
    expect(Array.isArray(body.system)).toBe(true);
    expect(body.system).toHaveLength(1);
    expect(body.system?.[0].type).toBe("text");
    expect(body.system?.[0].text).toBe("You are a helpful assistant.");
    expect(body.system?.[0].cache_control).toEqual({ type: "ephemeral" });
  });

  it("calls log.error when generateText throws", async () => {
    vi.mocked(globalThis.fetch).mockRejectedValue(new Error("Network failure"));

    const errorSpy = vi.fn();
    const log: PinoLike = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: vi.fn(),
      error: errorSpy,
    };
    const client = createAiClient({
      model: createAnthropic({ apiKey: "test-key" })("claude-sonnet-4-6"),
      log,
    });
    await expect(
      client.chat({
        messages: [{ role: "user", content: "Hello" }],
        systemPrompt: "sys",
        maxRetries: 0,
      })
    ).rejects.toThrow("the AI call failed");
    expect(errorSpy).toHaveBeenCalledWith(
      { reason: "broken_answer", status: undefined, length: 5 },
      "ai call failed"
    );
  });
});

// --- Fake client ---

describe("createFakeAiClient", () => {
  it("returns preset text response", async () => {
    const client = createFakeAiClient();
    client.setNextResponse({ text: "Fake reply", toolCalls: [], usage: null });
    const result = await client.chat({
      messages: [{ role: "user", content: "Hello" }],
      systemPrompt: "sys",
    });
    expect(result.text).toBe("Fake reply");
  });

  it("records call history including systemPrompt and tools list", async () => {
    const client = createFakeAiClient();
    client.setNextResponse({ text: "ok", toolCalls: [], usage: null });
    await client.chat({
      messages: [{ role: "user", content: "test" }],
      systemPrompt: "You are a bot.",
      tools: {
        my_tool: {
          description: "A tool",
          inputSchema: jsonSchema({
            type: "object",
            properties: {},
            required: [],
          }),
          execute: async () => ({}),
        },
      },
    });
    const history = client.getCallHistory();
    expect(history).toHaveLength(1);
    expect(history[0].systemPrompt).toBe("You are a bot.");
    expect(history[0].tools).toContain("my_tool");
  });

  it("returns tool calls from setNextResponse", async () => {
    const client = createFakeAiClient();
    client.setNextResponse({
      text: "",
      toolCalls: [
        { toolName: "get_availability", args: { date: "2026-05-17" } },
      ],
      usage: null,
    });
    const result = await client.chat({
      messages: [{ role: "user", content: "When are you free?" }],
      systemPrompt: "sys",
    });
    expect(result.toolCalls).toHaveLength(1);
    expect(result.toolCalls[0].toolName).toBe("get_availability");
  });

  it("clearCallHistory empties call log", async () => {
    const client = createFakeAiClient();
    await client.chat({ messages: [], systemPrompt: "s" });
    client.clearCallHistory();
    expect(client.getCallHistory()).toHaveLength(0);
  });
});
