export type BudgetDenyReason =
  | "session_turns"
  | "daily_budget"
  | "circuit_open";

export interface BudgetCheckResult {
  allowed: boolean;
  reason?: BudgetDenyReason;
}

export interface IBudgetGuard {
  checkBefore(opts: { sessionTurnCount: number }): BudgetCheckResult;
  /** Adds to the day's spend and leaves the pause after failures as it is. */
  recordTokens(tokens: number): void;
  /**
   * For the answer of a turn only: it resets the count of failures and ends a
   * pause. `recordSuccess` also adds `tokens` to the day's spend.
   */
  recordSuccess(tokens: number): void;
  recordFailure(): void;
}
