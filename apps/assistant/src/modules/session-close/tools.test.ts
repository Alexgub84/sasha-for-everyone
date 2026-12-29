import { describe, it, expect, vi } from "vitest";
import { buildSessionCloseTools } from "./tools.js";
import { createSessionCloser } from "./types.js";
import type { PinoLike } from "../types.js";

function makeLog(): PinoLike {
  return {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
}

describe("end_conversation tool", () => {
  it("marks closer on execute and returns {ok:true}", async () => {
    let closed = false;
    const closer = {
      markClose() {
        closed = true;
      },
      shouldClose() {
        return closed;
      },
    };
    const tools = buildSessionCloseTools({ closer, log: makeLog() });
    const t = tools["end_conversation"];
    expect(t).toBeDefined();
    // Vercel AI SDK tool wrapper exposes execute via the tool definition.
    const result = await t!.execute!(
      { reason: "user said goodbye" },
      { toolCallId: "x", messages: [], context: undefined }
    );
    expect(result).toEqual({ ok: true });
    expect(closer.shouldClose()).toBe(true);
  });

  it("returns {ok:true} even with no reason supplied", async () => {
    const closer = {
      _c: false,
      markClose() {
        this._c = true;
      },
      shouldClose() {
        return this._c;
      },
    };
    const tools = buildSessionCloseTools({ closer, log: makeLog() });
    const result = await tools["end_conversation"]!.execute!(
      {},
      { toolCallId: "x", messages: [], context: undefined }
    );
    expect(result).toEqual({ ok: true });
    expect(closer.shouldClose()).toBe(true);
  });
});

it("never logs the model's note, which can hold the customer's words", async () => {
  const info = vi.fn();
  const tools = buildSessionCloseTools({
    closer: createSessionCloser(),
    log: { debug: vi.fn(), info, warn: vi.fn(), error: vi.fn() },
  });
  await tools["end_conversation"]!.execute!(
    { reason: "Rina said goodbye" },
    { toolCallId: "t", messages: [], context: undefined }
  );
  expect(JSON.stringify(info.mock.calls)).not.toContain("Rina");
});
