import type postgres from "postgres";
import { DatabaseError } from "@sasha/db/errors";
import type { PinoLike } from "../../modules/types.js";
import { safeError } from "../../utils/safe-error.js";

// Reads the rolling 24h token spend from ai_calls. Used at cold start to seed
// the in-memory budget guard so the daily token cap survives process restarts.
// Never throws — on any error returns 0 (fail-open) and logs a warn. Boot
// continues; the worst case is one process running with a fresh counter.
//
// Accepts the shared `sql` handle from the boot-time DbClient — does not open
// its own pool. Caller owns connection lifecycle.
export async function loadDaily24hTokens(
  sql: ReturnType<typeof postgres>,
  log: PinoLike
): Promise<number> {
  try {
    // prompt_tokens is the total input, the cache counters are parts of it.
    const rows = await sql.unsafe<{ total: number }[]>(`
      SELECT COALESCE(SUM(completion_tokens + prompt_tokens), 0)::int AS total
      FROM ai_calls
      WHERE created_at > now() - interval '24 hours'
    `);
    return rows[0]?.total ?? 0;
  } catch (err) {
    log.warn(
      { error: safeError(new DatabaseError("loadDaily24hTokens", err)) },
      "budget seed query failed — starting with daily counter at 0"
    );
    return 0;
  }
}
