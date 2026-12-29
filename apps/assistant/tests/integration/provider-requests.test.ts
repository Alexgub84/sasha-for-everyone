/**
 * What each provider is sent: the fields and settings of a request, not the
 * words in it. The AI library adds fields of its own, so an upgrade that changes
 * what is sent goes red here. Nothing here was run against a real provider.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

/** Asked in Hebrew, so no language question goes before the answer. */
const QUESTION = "כמה עולה גיזום?";
const TEXT_KEYS = new Set(["text", "content"]);

let outside: Outside;
let running: Running;
let sent: { url: string; init: RequestInit }[];

beforeEach(() => {
  outside = stubOutside();
  sent = [];
  const stub = globalThis.fetch;
  vi.stubGlobal("fetch", (input: unknown, init?: RequestInit) => {
    sent.push({ url: String(input), init: init ?? {} });
    return stub(input as string, init);
  });
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

const replied = (): Promise<void> =>
  vi.waitFor(() => expect(outside.sent).toHaveLength(1), { timeout: 10_000 });

const requestTo = (address: string): RequestInit => {
  const found = sent.find((r) => r.url.includes(address));
  if (!found) throw new Error(`nothing was sent to ${address}`);
  return found.init;
};

/** The body with every text blanked and each tool cut to its field names. */
function fields(init: RequestInit): unknown {
  const body = JSON.parse(String(init.body)) as { tools: object[] };
  const blank = JSON.stringify(
    { ...body, tools: body.tools.map((t) => Object.keys(t).sort()) },
    (key, value: unknown) =>
      TEXT_KEYS.has(key) && typeof value === "string" ? "<text>" : value
  );
  return JSON.parse(blank);
}

describe("what a provider is sent", () => {
  it("sends exactly these fields to the first provider", async () => {
    running = await startAssistant();
    await running.say(QUESTION);
    await replied();

    const request = requestTo("api.anthropic.com");
    const mark = { type: "ephemeral" };
    const block = { type: "text", text: "<text>", cache_control: mark };
    const tool = ["description", "input_schema", "name"];
    expect(fields(request)).toStrictEqual({
      model: "claude-sonnet-5-6",
      max_tokens: 4000,
      thinking: {
        type: "adaptive",
        block_binding: { prefix_mismatch_behavior: "drop_block" },
      },
      system: [block],
      messages: [{ role: "user", content: [block] }],
      tools: [tool, tool, tool],
      tool_choice: { type: "auto" },
    });
    const beta = new Headers(request.headers).get("anthropic-beta") ?? "";
    expect(beta.split(",").sort()).toEqual([
      "structured-outputs-2025-11-13",
      "thinking-binding-controls-2026-08-01",
    ]);
  });

  it("sends exactly these fields to the second provider", async () => {
    running = await startAssistant({
      env: { AI_FALLBACK_API_KEY: "test-key" },
    });
    outside.down = { status: 529 };
    await running.say(QUESTION);
    await replied();

    const tool = ["description", "name", "parameters", "strict", "type"];
    const request = requestTo("api.openai.com/v1/responses");
    expect(fields(request)).toStrictEqual({
      model: "gpt-5.4-mini",
      input: [
        { role: "developer", content: "<text>" },
        { role: "user", content: [{ type: "input_text", text: "<text>" }] },
      ],
      max_output_tokens: 4000,
      tools: [tool, tool, tool],
      tool_choice: "auto",
    });
    const { tools } = JSON.parse(String(request.body)) as {
      tools: { strict: boolean }[];
    };
    expect(tools.map((t) => t.strict)).toEqual([false, false, false]);
  });

  it("sends exactly these fields for a voice note with no language hint", async () => {
    running = await startAssistant({
      env: { TRANSCRIPTION_API_KEY: "test-key" },
    });
    outside.transcript = QUESTION;
    await running.receive({ type: "audio", audio: { id: "v1" } });
    await replied();

    const form = requestTo("/audio/transcriptions").body as FormData;
    expect(
      [...form.entries()].map(([k, v]) => [
        k,
        typeof v === "string" ? v : "<file>",
      ])
    ).toEqual([
      ["model", "whisper-1"],
      ["file", "<file>"],
      ["response_format", "verbose_json"],
      ["timestamp_granularities[]", "segment"],
    ]);
  });
});
