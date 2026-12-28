import { sql } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { DatabaseError } from "./errors.js";

export type DatabaseState =
  | { state: "ready" }
  /** Reached, and never migrated, or not since the newest tables were added. */
  | { state: "empty" }
  | { state: "unreachable"; reason: string };

/** Never throws. */
export async function databaseState(db: DbClient): Promise<DatabaseState> {
  try {
    const rows = await db.execute(
      sql`select to_regclass('public.business_settings') is not null as found`
    );
    return { state: rows[0]?.["found"] ? "ready" : "empty" };
  } catch (err) {
    return {
      state: "unreachable",
      reason: new DatabaseError("Reaching the database", err).message,
    };
  }
}
