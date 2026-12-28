import { describe, it, expect, vi } from "vitest";
import { createInMemoryLifecycleEmitter } from "./in-memory.js";
import type { LifecycleEvent } from "./types.js";

const noopLog = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

const sessionCreated: LifecycleEvent = {
  type: "session.created",
  customerPhone: "972500000029",
  chatId: "972500000029@c.us",
  firstMessage: "hi",
  lang: "he",
};

describe("createInMemoryLifecycleEmitter", () => {
  it("calls a listener registered for an event type when that event is emitted", async () => {
    const emitter = createInMemoryLifecycleEmitter({ log: noopLog });
    const listener = vi.fn();
    emitter.on("session.created", listener);

    emitter.emit(sessionCreated);
    await emitter.drain();

    expect(listener).toHaveBeenCalledOnce();
    expect(listener).toHaveBeenCalledWith(sessionCreated);
  });

  it("does not invoke listeners registered for a different event type", async () => {
    const emitter = createInMemoryLifecycleEmitter({ log: noopLog });
    const sessionEndedListener = vi.fn();
    emitter.on("session.ended", sessionEndedListener);

    emitter.emit(sessionCreated);
    await emitter.drain();

    expect(sessionEndedListener).not.toHaveBeenCalled();
  });

  it("invokes every listener registered for the same event type", async () => {
    const emitter = createInMemoryLifecycleEmitter({ log: noopLog });
    const a = vi.fn();
    const b = vi.fn();
    emitter.on("session.created", a);
    emitter.on("session.created", b);

    emitter.emit(sessionCreated);
    await emitter.drain();

    expect(a).toHaveBeenCalledOnce();
    expect(b).toHaveBeenCalledOnce();
  });

  it("emit() returns synchronously; drain() awaits pending async listeners", async () => {
    const emitter = createInMemoryLifecycleEmitter({ log: noopLog });
    let resolved = false;
    emitter.on("session.created", async () => {
      await new Promise((r) => setTimeout(r, 20));
      resolved = true;
    });

    emitter.emit(sessionCreated);
    expect(resolved).toBe(false); // emit did not wait

    await emitter.drain();
    expect(resolved).toBe(true); // drain awaited
  });

  it("a listener that throws does not reject drain() or block other listeners", async () => {
    const warn = vi.fn();
    const emitter = createInMemoryLifecycleEmitter({
      log: { ...noopLog, warn },
    });
    const good = vi.fn();
    emitter.on("session.created", () => {
      throw new Error("boom");
    });
    emitter.on("session.created", good);

    emitter.emit(sessionCreated);
    await expect(emitter.drain()).resolves.toBeUndefined();
    expect(good).toHaveBeenCalledOnce();
    expect(warn).toHaveBeenCalled();
  });

  it("clears pending listener promises after drain so a second drain is a no-op", async () => {
    const emitter = createInMemoryLifecycleEmitter({ log: noopLog });
    const listener = vi.fn();
    emitter.on("session.created", listener);

    emitter.emit(sessionCreated);
    await emitter.drain();
    await emitter.drain(); // second drain — no pending work

    expect(listener).toHaveBeenCalledOnce();
  });

  it("does not throw when emitting an event type with no listeners", async () => {
    const emitter = createInMemoryLifecycleEmitter({ log: noopLog });
    expect(() => emitter.emit(sessionCreated)).not.toThrow();
    await expect(emitter.drain()).resolves.toBeUndefined();
  });
});
