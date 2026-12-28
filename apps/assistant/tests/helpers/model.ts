/**
 * The real AI client over the real provider, with only its network call
 * replaced: the outermost edge, so everything between runs as it does live.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { createAiClient } from "../../src/services/ai/real.js";
import type { IAiClient } from "../../src/services/ai/types.js";

export interface ModelReply {
  text?: string;
  tools?: string[];
  /** An HTTP status, to answer with a failure instead. */
  status?: number;
  usage?: Record<string, number>;
}

export interface ModelRequest {
  system: string;
  tools: string[];
  body: Record<string, unknown>;
}

/** Answers with `replies` in turn; the last one repeats. */
export function scriptedModel(...replies: ModelReply[]): {
  ai: IAiClient;
  requests: ModelRequest[];
} {
  const requests: ModelRequest[] = [];
  const answer: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body)) as {
      system?: { text: string }[];
      tools?: { name: string }[];
    };
    const reply = replies[Math.min(requests.length, replies.length - 1)]!;
    requests.push({
      system: (body.system ?? []).map((s) => s.text).join("\n"),
      tools: (body.tools ?? []).map((t) => t.name),
      body,
    });
    const json = (status: number, payload: unknown): Response =>
      new Response(JSON.stringify(payload), {
        status,
        headers: { "content-type": "application/json", "retry-after-ms": "0" },
      });
    if (reply.status) {
      return json(reply.status, {
        type: "error",
        error: { type: "overloaded_error", message: "overloaded" },
      });
    }
    const content = [
      ...(reply.text ? [{ type: "text", text: reply.text }] : []),
      ...(reply.tools ?? []).map((name, i) => ({
        type: "tool_use",
        id: `toolu_${requests.length}_${i}`,
        name,
        input: {},
      })),
    ];
    return json(200, {
      id: `msg_${requests.length}`,
      type: "message",
      role: "assistant",
      model: "claude-test",
      content,
      stop_reason: reply.tools?.length ? "tool_use" : "end_turn",
      stop_sequence: null,
      usage: reply.usage ?? { input_tokens: 50, output_tokens: 20 },
    });
  };
  const provider = createAnthropic({ apiKey: "test-key", fetch: answer });
  return { ai: createAiClient({ model: provider("claude-test") }), requests };
}
