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
  recordSuccess(tokens: number): void;
  recordFailure(): void;
}
