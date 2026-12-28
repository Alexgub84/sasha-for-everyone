import type { BudgetCheckResult, IBudgetGuard } from "./types.js";

export interface BudgetGuardOptions {
  maxTurnsPerSession: number;
  dailyTokenBudget: number;
  circuitBreakerThreshold: number;
  circuitBreakerCooldownMs: number;
  // Tokens already spent in the rolling 24h window at construction time.
  // Sourced from the ai_calls table on cold start so process restarts do not
  // reset the daily counter. Stored as a single synthetic event at now() so
  // the existing 24h prune logic ages it out correctly.
  initialDailyTokens?: number;
  /**
   * Edge-triggered once when the rolling 24h spend first crosses the budget
   * (i.e. the bot starts deflecting ALL customers). Fires from `recordTokens`
   * on the crossing event only — NOT on every over-budget turn. Latch resets
   * when the window prunes back under the cap, so a genuine next-day
   * re-exhaustion re-fires. Optional: omit to disable ops alerting.
   */
  onDailyBudgetExhausted?: (info: { used: number; budget: number }) => void;
  /**
   * Edge-triggered once when the circuit breaker opens (the failure that
   * crosses `circuitBreakerThreshold`). Does NOT re-fire while the circuit
   * stays open; a fresh open after the cooldown recloses it fires again.
   * Optional: omit to disable ops alerting.
   */
  onCircuitOpened?: (info: {
    consecutiveFailures: number;
    cooldownMs: number;
  }) => void;
}

const DAY_MS = 24 * 60 * 60 * 1000;

interface TokenEvent {
  at: number;
  tokens: number;
}

export function createInMemoryBudgetGuard(
  opts: BudgetGuardOptions
): IBudgetGuard {
  const tokenEvents: TokenEvent[] = [];
  let consecutiveFailures = 0;
  let circuitOpenedAt: number | null = null;
  // One-shot latch so onDailyBudgetExhausted fires on the crossing edge, not on
  // every over-budget turn. Reset by dailyTotal() once the window prunes back
  // under the cap.
  let dailyBudgetFired = false;

  if (opts.initialDailyTokens && opts.initialDailyTokens > 0) {
    tokenEvents.push({ at: Date.now(), tokens: opts.initialDailyTokens });
  }

  function pruneEvents(now: number): void {
    const cutoff = now - DAY_MS;
    while (tokenEvents.length > 0 && tokenEvents[0]!.at < cutoff) {
      tokenEvents.shift();
    }
  }

  function dailyTotal(now: number): number {
    pruneEvents(now);
    const total = tokenEvents.reduce((sum, e) => sum + e.tokens, 0);
    if (total < opts.dailyTokenBudget) dailyBudgetFired = false;
    return total;
  }

  function circuitIsOpen(now: number): boolean {
    if (circuitOpenedAt === null) return false;
    if (now - circuitOpenedAt >= opts.circuitBreakerCooldownMs) {
      circuitOpenedAt = null;
      consecutiveFailures = 0;
      return false;
    }
    return true;
  }

  function recordTokens(tokens: number): void {
    const now = Date.now();
    // Prune + observe the pre-push total first: if the rolling window has
    // fallen back under the cap (e.g. a day rolled over), this clears the
    // latch so a fresh crossing re-alerts.
    dailyTotal(now);
    tokenEvents.push({ at: now, tokens });
    const total = dailyTotal(now);
    if (total >= opts.dailyTokenBudget && !dailyBudgetFired) {
      dailyBudgetFired = true;
      opts.onDailyBudgetExhausted?.({
        used: total,
        budget: opts.dailyTokenBudget,
      });
    }
  }

  return {
    checkBefore({ sessionTurnCount }): BudgetCheckResult {
      const now = Date.now();
      if (sessionTurnCount >= opts.maxTurnsPerSession) {
        return { allowed: false, reason: "session_turns" };
      }
      if (dailyTotal(now) >= opts.dailyTokenBudget) {
        return { allowed: false, reason: "daily_budget" };
      }
      if (circuitIsOpen(now)) {
        return { allowed: false, reason: "circuit_open" };
      }
      return { allowed: true };
    },
    recordTokens,
    recordSuccess(tokens: number): void {
      recordTokens(tokens);
      consecutiveFailures = 0;
      circuitOpenedAt = null;
    },
    recordFailure(): void {
      consecutiveFailures += 1;
      if (consecutiveFailures >= opts.circuitBreakerThreshold) {
        const wasClosed = circuitOpenedAt === null;
        circuitOpenedAt = Date.now();
        if (wasClosed) {
          opts.onCircuitOpened?.({
            consecutiveFailures,
            cooldownMs: opts.circuitBreakerCooldownMs,
          });
        }
      }
    },
  };
}
