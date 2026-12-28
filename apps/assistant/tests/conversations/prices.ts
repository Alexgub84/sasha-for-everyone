/**
 * Prices in USD per million tokens, from
 * https://platform.claude.com/docs/en/about-claude/pricing (read 2026-12-26).
 * Haiku 5.5 costs more above 100,000 tokens in one request; no conversation
 * here comes near that.
 */
import { optOutCommand } from "../../src/services/opt-out.js";
import type { Case } from "./types.js";

const PRICES: Record<
  string,
  { input: number; output: number; cacheWrite: number; cacheRead: number }
> = {
  "claude-haiku-5-5": {
    input: 0.1,
    output: 0.5,
    cacheWrite: 0.125,
    cacheRead: 0.01,
  },
  "claude-sonnet-5-6": {
    input: 2,
    output: 10,
    cacheWrite: 2.5,
    cacheRead: 0.1,
  },
  "claude-sonnet-4-6": {
    input: 3,
    output: 15,
    cacheWrite: 3.75,
    cacheRead: 0.3,
  },
  "claude-opus-5-6": { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2 },
};

export function priceOf(model: string): (typeof PRICES)[string] {
  const price = PRICES[model];
  if (!price) {
    throw new Error(
      `No price for the model "${model}". Add it to tests/conversations/prices.ts. Known: ${Object.keys(PRICES).join(", ")}`
    );
  }
  return price;
}

/** As the provider's answer reports it. */
export interface Usage {
  input_tokens?: number;
  output_tokens?: number;
  cache_creation_input_tokens?: number | null;
  cache_read_input_tokens?: number | null;
}

export function costOf(model: string, usage: Usage): number {
  const p = priceOf(model);
  return (
    ((usage.input_tokens ?? 0) * p.input +
      (usage.output_tokens ?? 0) * p.output +
      (usage.cache_creation_input_tokens ?? 0) * p.cacheWrite +
      (usage.cache_read_input_tokens ?? 0) * p.cacheRead) /
    1_000_000
  );
}

/**
 * Assumed tokens of one request, without the discount for cached input. The
 * measured cost is printed after the run.
 */
const ANSWER = { input_tokens: 4000, output_tokens: 300 };
const JUDGEMENT = { input_tokens: 5000, output_tokens: 400 };

export function estimate(
  cases: Case[],
  models: string[],
  judge: string
): { calls: number; usd: number } {
  let answers = 0;
  let judgements = 0;
  for (const c of cases) {
    // A fixed wording of "stop" is answered without the model.
    const asked = c.turns.filter((t) => !optOutCommand(t.text)).length;
    answers += asked * c.runs;
    if (c.rubric) judgements += c.runs;
  }
  return {
    calls: (answers + judgements) * models.length,
    usd: models.reduce(
      (sum, model) =>
        sum +
        answers * costOf(model, ANSWER) +
        judgements * costOf(judge, JUDGEMENT),
      0
    ),
  };
}
