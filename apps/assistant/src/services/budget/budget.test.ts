import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { createInMemoryBudgetGuard } from "./in-memory.js";

describe("createInMemoryBudgetGuard", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-05-16T00:00:00Z"));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function build(overrides: Record<string, number> = {}) {
    return createInMemoryBudgetGuard({
      maxTurnsPerSession: 5,
      dailyTokenBudget: 1000,
      circuitBreakerThreshold: 3,
      circuitBreakerCooldownMs: 60_000,
      ...overrides,
    });
  }

  it("allows when all under limits", () => {
    const guard = build();
    expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(true);
  });

  it("blocks when sessionTurnCount reaches max", () => {
    const guard = build();
    expect(guard.checkBefore({ sessionTurnCount: 5 }).allowed).toBe(false);
    expect(guard.checkBefore({ sessionTurnCount: 5 }).reason).toBe(
      "session_turns"
    );
  });

  it("blocks when accumulated daily tokens >= budget", () => {
    const guard = build();
    guard.recordSuccess(600);
    guard.recordSuccess(400);
    const result = guard.checkBefore({ sessionTurnCount: 0 });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("daily_budget");
  });

  it("resets daily counter after 24h", () => {
    const guard = build();
    guard.recordSuccess(1000);
    expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(false);

    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);
    expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(true);
  });

  it("opens circuit after N consecutive failures", () => {
    const guard = build();
    guard.recordFailure();
    guard.recordFailure();
    expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(true);
    guard.recordFailure();
    const result = guard.checkBefore({ sessionTurnCount: 0 });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("circuit_open");
  });

  it("closes circuit after cooldown elapses", () => {
    const guard = build();
    guard.recordFailure();
    guard.recordFailure();
    guard.recordFailure();
    expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(false);

    vi.advanceTimersByTime(60_001);
    expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(true);
  });

  it("seeds initial daily tokens at construction (survives process restart)", () => {
    // Cold start of a fresh process re-reads the rolling 24h sum from ai_calls
    // and passes it as initialDailyTokens. Without this seed, the in-memory
    // guard would let the daily budget reset to zero on every restart —
    // unsafe for AI_DAILY_TOKEN_BUDGET enforcement.
    const guard = build({ initialDailyTokens: 900 });
    // Only 100 tokens of headroom under the 1000 budget
    guard.recordSuccess(150);
    const result = guard.checkBefore({ sessionTurnCount: 0 });
    expect(result.allowed).toBe(false);
    expect(result.reason).toBe("daily_budget");
  });

  it("seeded tokens still expire after 24h", () => {
    const guard = build({ initialDailyTokens: 900 });
    vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);
    // Seed event is now older than 24h — should be pruned
    expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(true);
  });

  it("resets failure counter on success", () => {
    const guard = build();
    guard.recordFailure();
    guard.recordFailure();
    guard.recordSuccess(10);
    guard.recordFailure();
    guard.recordFailure();
    // 2 failures since reset, threshold 3 — still allowed
    expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(true);
  });

  describe("edge callbacks", () => {
    it("onCircuitOpened fires exactly once on the threshold-crossing failure", () => {
      const onCircuitOpened = vi.fn();
      const guard = createInMemoryBudgetGuard({
        maxTurnsPerSession: 5,
        dailyTokenBudget: 1000,
        circuitBreakerThreshold: 3,
        circuitBreakerCooldownMs: 60_000,
        onCircuitOpened,
      });
      guard.recordFailure();
      guard.recordFailure();
      expect(onCircuitOpened).not.toHaveBeenCalled();
      guard.recordFailure(); // crosses threshold
      expect(onCircuitOpened).toHaveBeenCalledTimes(1);
      expect(onCircuitOpened).toHaveBeenCalledWith({
        consecutiveFailures: 3,
        cooldownMs: 60_000,
      });
      // Further failures while already open must NOT re-fire (negative test).
      guard.recordFailure();
      guard.recordFailure();
      expect(onCircuitOpened).toHaveBeenCalledTimes(1);
    });

    it("onCircuitOpened fires again on a fresh open after cooldown recloses", () => {
      const onCircuitOpened = vi.fn();
      const guard = createInMemoryBudgetGuard({
        maxTurnsPerSession: 5,
        dailyTokenBudget: 1000,
        circuitBreakerThreshold: 1,
        circuitBreakerCooldownMs: 60_000,
        onCircuitOpened,
      });
      guard.recordFailure(); // opens (threshold 1)
      expect(onCircuitOpened).toHaveBeenCalledTimes(1);
      // Cooldown elapses → checkBefore recloses the circuit.
      vi.advanceTimersByTime(60_001);
      expect(guard.checkBefore({ sessionTurnCount: 0 }).allowed).toBe(true);
      guard.recordFailure(); // fresh edge
      expect(onCircuitOpened).toHaveBeenCalledTimes(2);
    });

    it("onDailyBudgetExhausted fires once when cumulative spend crosses the cap", () => {
      const onDailyBudgetExhausted = vi.fn();
      const guard = createInMemoryBudgetGuard({
        maxTurnsPerSession: 5,
        dailyTokenBudget: 1000,
        circuitBreakerThreshold: 3,
        circuitBreakerCooldownMs: 60_000,
        onDailyBudgetExhausted,
      });
      guard.recordSuccess(600);
      expect(onDailyBudgetExhausted).not.toHaveBeenCalled();
      guard.recordSuccess(400); // total 1000 >= budget
      expect(onDailyBudgetExhausted).toHaveBeenCalledTimes(1);
      expect(onDailyBudgetExhausted).toHaveBeenCalledWith({
        used: 1000,
        budget: 1000,
      });
      // Staying over budget must NOT re-fire (latch negative test).
      guard.recordSuccess(50);
      expect(onDailyBudgetExhausted).toHaveBeenCalledTimes(1);
    });

    it("onDailyBudgetExhausted re-fires after the 24h window drops below the cap", () => {
      const onDailyBudgetExhausted = vi.fn();
      const guard = createInMemoryBudgetGuard({
        maxTurnsPerSession: 5,
        dailyTokenBudget: 1000,
        circuitBreakerThreshold: 3,
        circuitBreakerCooldownMs: 60_000,
        onDailyBudgetExhausted,
      });
      guard.recordSuccess(1000); // crosses → fires once
      expect(onDailyBudgetExhausted).toHaveBeenCalledTimes(1);
      // Prune the window so the total drops back to 0, resetting the latch.
      vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1);
      guard.recordSuccess(1000); // crosses again → fires again
      expect(onDailyBudgetExhausted).toHaveBeenCalledTimes(2);
    });

    it("callbacks are optional — guard works with none provided (backward-compat)", () => {
      const guard = build();
      expect(() => {
        guard.recordFailure();
        guard.recordFailure();
        guard.recordFailure();
        guard.recordSuccess(2000);
      }).not.toThrow();
    });
  });
});
