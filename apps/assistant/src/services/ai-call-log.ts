import { aiCalls } from "@sasha/db/schema";
import type { DbClient } from "@sasha/db/client";
import { guard } from "@sasha/db/errors";

export type AiCall = typeof aiCalls.$inferInsert;

/**
 * Every model call, kept in the database (not in a log): what she was told,
 * what she answered and what it cost.
 */
export async function recordAiCall(db: DbClient, call: AiCall): Promise<void> {
  await guard("recordAiCall", () => db.insert(aiCalls).values(call));
}
