import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createInboundCoordinator } from "./inbound-coordinator.js";
import type { IncomingMessage } from "../conversation/types.js";

// Production-shape epoch base (ms) — never a magic small int (CLAUDE.md
// fixture-realism rule). Fake timers freeze the clock here.
const BASE = Date.UTC(2026, 5, 24, 12, 0, 0);

function makeLog() {
  return { debug: vi.fn(), info: vi.fn(), warn: vi.fn(), error: vi.fn() };
}

function msg(
  text: string,
  opts: { chatId?: string; timestamp?: number; senderName?: string } = {}
): IncomingMessage {
  const chatId = opts.chatId ?? "972500000001@c.us";
  return {
    from: chatId.replace("@c.us", ""),
    chatId,
    text,
    timestamp: opts.timestamp ?? BASE,
    ...(opts.senderName ? { senderName: opts.senderName } : {}),
  };
}

/** Advance fake timers AND flush the microtasks the timer callbacks schedule. */
const advance = (ms: number): Promise<unknown> =>
  vi.advanceTimersByTimeAsync(ms);

describe("createInboundCoordinator", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(BASE));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("answers messages waiting together with the newest settings among them", async () => {
    const run = vi.fn(async (_: IncomingMessage) => {});
    const coord = createInboundCoordinator({
      run,
      debounceMs: 2000,
      log: makeLog(),
    });
    const under = (version: number) => ({
      ...msg(`under ${version}`),
      settings: { version, business: {} as never, edits: new Map(), read: 0 },
    });
    // A voice note that was slow to be heard arrives after a later text.
    coord.enqueue(under(3));
    coord.enqueue(under(2));
    await advance(2000);
    expect(run.mock.calls[0]![0].settings?.version).toBe(3);
  });

  it("coalesces messages within the debounce window into ONE run", async () => {
    const runs: IncomingMessage[] = [];
    const run = vi.fn(async (m: IncomingMessage) => {
      runs.push(m);
    });
    const coord = createInboundCoordinator({
      run,
      debounceMs: 2000,
      log: makeLog(),
    });

    coord.enqueue(msg("hi", { timestamp: BASE }));
    coord.enqueue(msg("there", { timestamp: BASE + 1500, senderName: "Rina" }));

    await advance(2000);

    expect(run).toHaveBeenCalledTimes(1);
    // Newline-joined text, latest message's metadata.
    expect(runs[0].text).toBe("hi\nthere");
    expect(runs[0].timestamp).toBe(BASE + 1500);
    expect(runs[0].senderName).toBe("Rina");
  });

  it("re-arms the window on each new message (timer resets)", async () => {
    const run = vi.fn(async () => {});
    const coord = createInboundCoordinator({
      run,
      debounceMs: 2000,
      log: makeLog(),
    });

    coord.enqueue(msg("a"));
    await advance(1500); // not yet — under the window
    expect(run).toHaveBeenCalledTimes(0);

    coord.enqueue(msg("b")); // resets the timer
    await advance(1500); // 1.5s since "b" — still under the window
    expect(run).toHaveBeenCalledTimes(0);

    await advance(500); // now 2s since "b"
    expect(run).toHaveBeenCalledTimes(1);
  });

  it("runs separate turns for messages spaced beyond the window", async () => {
    const run = vi.fn(async () => {});
    const coord = createInboundCoordinator({
      run,
      debounceMs: 2000,
      log: makeLog(),
    });

    coord.enqueue(msg("first"));
    await advance(2000);
    coord.enqueue(msg("second"));
    await advance(2000);

    expect(run).toHaveBeenCalledTimes(2);
  });

  it("with debounceMs=0, runs one turn per message (serialize-only, no coalescing)", async () => {
    const runs: string[] = [];
    const run = vi.fn(async (m: IncomingMessage) => {
      runs.push(m.text);
    });
    const coord = createInboundCoordinator({
      run,
      debounceMs: 0,
      log: makeLog(),
    });

    coord.enqueue(msg("a"));
    coord.enqueue(msg("b"));
    coord.enqueue(msg("c"));

    await vi.runAllTimersAsync();

    expect(run).toHaveBeenCalledTimes(3);
    expect(runs).toEqual(["a", "b", "c"]); // FIFO, each its own turn
  });

  it("never overlaps turns for the same chat (serialization)", async () => {
    let active = 0;
    let maxActive = 0;
    const resolvers: Array<() => void> = [];
    const run = vi.fn(() => {
      active += 1;
      maxActive = Math.max(maxActive, active);
      return new Promise<void>((resolve) => {
        resolvers.push(() => {
          active -= 1;
          resolve();
        });
      });
    });
    const coord = createInboundCoordinator({
      run,
      debounceMs: 100,
      log: makeLog(),
    });

    coord.enqueue(msg("a"));
    await advance(100); // flush "a" → run #1 starts and is held in-flight
    expect(run).toHaveBeenCalledTimes(1);
    expect(active).toBe(1);

    // A message arriving DURING the in-flight turn must not start a 2nd run.
    coord.enqueue(msg("b"));
    await advance(1000);
    expect(run).toHaveBeenCalledTimes(1); // still serialized — no overlap

    resolvers[0]?.(); // turn #1 completes
    await advance(100); // post-run drain re-arms → flush "b" as turn #2
    expect(run).toHaveBeenCalledTimes(2);
    expect(maxActive).toBe(1); // the two turns never ran concurrently

    resolvers[1]?.();
    await advance(0);
  });

  it("does not let one chat's in-flight turn block another chat", async () => {
    const resolvers: Array<() => void> = [];
    const run = vi.fn(
      () => new Promise<void>((resolve) => resolvers.push(resolve))
    );
    const coord = createInboundCoordinator({
      run,
      debounceMs: 100,
      log: makeLog(),
    });

    coord.enqueue(msg("a", { chatId: "111@c.us" }));
    await advance(100); // chatA flush → held in-flight
    expect(run).toHaveBeenCalledTimes(1);

    coord.enqueue(msg("b", { chatId: "222@c.us" }));
    await advance(100); // chatB flushes despite chatA still in-flight
    expect(run).toHaveBeenCalledTimes(2);

    resolvers.forEach((r) => r());
    await advance(0);
  });

  it("recovers when a run rejects (resets state, logs, keeps serving)", async () => {
    const log = makeLog();
    const run = vi
      .fn<(m: IncomingMessage) => Promise<void>>()
      .mockRejectedValueOnce(new Error("boom"))
      .mockResolvedValue(undefined);
    const coord = createInboundCoordinator({ run, debounceMs: 100, log });

    coord.enqueue(msg("a"));
    await advance(100); // run #1 rejects
    expect(run).toHaveBeenCalledTimes(1);
    expect(log.warn).toHaveBeenCalled();

    coord.enqueue(msg("b"));
    await advance(100); // a rejected turn must not wedge the chat
    expect(run).toHaveBeenCalledTimes(2);
  });
});
