import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createInMemoryRateLimiter } from "./rate-limit.js";

describe("createInMemoryRateLimiter", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-16T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("allows requests under the limit", () => {
    const limiter = createInMemoryRateLimiter({ max: 3, windowMs: 60_000 });
    expect(limiter.check("user-a")).toBe(true);
    expect(limiter.check("user-a")).toBe(true);
    expect(limiter.check("user-a")).toBe(true);
  });

  it("blocks the request after max is reached within the window", () => {
    const limiter = createInMemoryRateLimiter({ max: 3, windowMs: 60_000 });
    limiter.check("user-a");
    limiter.check("user-a");
    limiter.check("user-a");
    expect(limiter.check("user-a")).toBe(false);
    expect(limiter.check("user-a")).toBe(false);
  });

  it("keeps separate buckets per key", () => {
    const limiter = createInMemoryRateLimiter({ max: 1, windowMs: 60_000 });
    expect(limiter.check("user-a")).toBe(true);
    expect(limiter.check("user-b")).toBe(true);
    expect(limiter.check("user-a")).toBe(false);
    expect(limiter.check("user-b")).toBe(false);
  });

  it("resets count after window elapses", () => {
    const limiter = createInMemoryRateLimiter({ max: 2, windowMs: 60_000 });
    limiter.check("user-a");
    limiter.check("user-a");
    expect(limiter.check("user-a")).toBe(false);

    vi.advanceTimersByTime(60_001);

    expect(limiter.check("user-a")).toBe(true);
    expect(limiter.check("user-a")).toBe(true);
    expect(limiter.check("user-a")).toBe(false);
  });

  it("does not keep the buckets of people who stopped writing", () => {
    const limiter = createInMemoryRateLimiter({ max: 5, windowMs: 100 });
    for (let i = 0; i < 200; i++) limiter.check(`key-${i}`);
    vi.advanceTimersByTime(200);
    for (let i = 200; i < 300; i++) limiter.check(`key-${i}`);
    expect(limiter.size).toBeLessThan(200);
  });
});
