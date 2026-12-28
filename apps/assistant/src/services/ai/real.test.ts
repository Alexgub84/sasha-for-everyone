import { jsonSchema, tool, type ToolSet } from "ai";
import { describe, it, expect } from "vitest";
import { scriptedModel } from "../../../tests/helpers/model.js";

const noInput = jsonSchema<Record<string, never>>({
  type: "object",
  properties: {},
});
const tools: ToolSet = Object.fromEntries(
  ["end_conversation", "check_availability"].map((name) => [
    name,
    tool({ inputSchema: noInput, execute: async () => ({ ok: true }) }),
  ])
);
const hello = [{ role: "user" as const, content: "hello" }];

interface Block {
  cache_control?: unknown;
}
const cached = { type: "ephemeral" };
/** What the provider was sent: which blocks carry a cache breakpoint. */
function breakpoints(body: Record<string, unknown>) {
  const { system = [], messages = [] } = body as {
    system?: Block[];
    messages?: { content: Block[] }[];
  };
  return {
    system: system.map((b) => b.cache_control),
    messages: messages.map((m) => m.content.at(-1)?.cache_control),
  };
}

describe("createAiClient", () => {
  it("keeps the words and the tool call of an earlier step when the last step is silent", async () => {
    const { ai } = scriptedModel(
      { text: "ביי, נתראה!", tools: ["end_conversation"] },
      {}
    );
    const result = await ai.chat({
      messages: hello,
      tools,
      systemPrompt: "test",
      maxSteps: 3,
    });
    expect(result.text).toBe("ביי, נתראה!");
    expect(result.toolCalls.map((c) => c.toolName)).toEqual([
      "end_conversation",
    ]);
    expect(result.modelId).toBe("claude-test");
    expect(result.servedBy).toBeUndefined();
  });

  it("prefers the last step's words when it has any", async () => {
    const { ai } = scriptedModel(
      { text: "one moment", tools: ["check_availability"] },
      { text: "Monday at 10 is free." }
    );
    const result = await ai.chat({
      messages: hello,
      tools,
      systemPrompt: "test",
      maxSteps: 3,
    });
    expect(result.text).toBe("Monday at 10 is free.");
  });

  it("takes one step when none are asked for", async () => {
    const { ai, requests } = scriptedModel({ tools: ["end_conversation"] });
    const result = await ai.chat({
      messages: hello,
      tools,
      systemPrompt: "test",
    });
    expect(requests).toHaveLength(1);
    expect(result.toolCalls).toHaveLength(1);
  });

  it("marks the rules and the last message for the cache, and nothing of the caller's", async () => {
    const { ai, requests } = scriptedModel({ text: "hi" });
    const messages = [
      { role: "user" as const, content: "a" },
      { role: "assistant" as const, content: "b" },
      { role: "user" as const, content: "c" },
    ];
    await ai.chat({ messages, systemPrompt: "sys" });
    expect(breakpoints(requests[0]!.body)).toEqual({
      system: [cached],
      messages: [undefined, undefined, cached],
    });
    expect(messages[2]).toEqual({ role: "user", content: "c" });
  });

  it("marks no empty block, which the provider would refuse", async () => {
    const { ai, requests } = scriptedModel({ text: "hi" });
    await ai.chat({ messages: hello, systemPrompt: "" });
    expect(breakpoints(requests[0]!.body).system).not.toContainEqual(cached);
    expect(breakpoints(requests[0]!.body).messages).toEqual([cached]);

    await ai.chat({
      messages: [...hello, { role: "assistant", content: "" }],
      systemPrompt: "sys",
    });
    expect(breakpoints(requests[1]!.body).messages.at(-1)).toBeUndefined();
  });

  it("reports the usage of all the steps, cache included", async () => {
    const usage = {
      input_tokens: 100,
      output_tokens: 50,
      cache_read_input_tokens: 40,
      cache_creation_input_tokens: 7,
    };
    const { ai } = scriptedModel(
      { tools: ["check_availability"], usage },
      { text: "done", usage }
    );
    const result = await ai.chat({
      messages: hello,
      tools,
      systemPrompt: "test",
      maxSteps: 3,
    });
    expect(result.usage).toEqual({
      promptTokens: 294,
      completionTokens: 100,
      cacheReadInputTokens: 80,
      cacheCreationInputTokens: 14,
    });
  });
});
