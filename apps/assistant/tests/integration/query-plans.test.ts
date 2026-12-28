/**
 * What answering costs after a long time of use: with the growing tables full,
 * Postgres must reach every row it needs through an index. A new query without
 * one fails here too.
 */
import { createDbClient, type DbClient } from "@sasha/db/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createTestDb } from "../../../../packages/db/tests/test-db.js";
import {
  CUSTOMER,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

const GROWING = ["ai_calls", "owner_requests", "session_messages", "sessions"];

type Sql = ReturnType<typeof createDbClient>["sql"];

/**
 * A year of use. The phone numbers start with 999, which is no country's code.
 * Most chats are over, a few are live, and little of it is from today.
 */
async function fill(sql: Sql): Promise<void> {
  const phone = (n: string) => `'99900' || lpad((${n})::text, 7, '0')`;
  const ago = (n: string, of: number) =>
    `now() - interval '365 days' * ((${n})::float / ${of})`;
  await sql.unsafe(`
    insert into sessions (key, phone_number, chat_id, created_at,
      last_active_at, status, conversation_id)
    select ${phone("i")} || '|' || ${phone("i")}, ${phone("i")}, ${phone("i")},
      ${ago("i", 20000)},
      case when i <= 20 then now() else ${ago("i", 20000)} end,
      (case when i <= 20 then 'active' else 'completed' end)::session_status,
      'c' || i
    from generate_series(1, 20000) i`);
  const session = `${phone("i % 20000 + 1")} || '|' || ${phone("i % 20000 + 1")}`;
  await sql.unsafe(`
    insert into session_messages (session_key, conversation_id, role, content,
      created_at, by_model)
    select ${session}, 'c' || (i % 20000 + 1),
      case when i % 2 = 0 then 'user' else 'assistant' end, 'hello',
      ${ago("i", 50000)}, i % 2 = 1
    from generate_series(1, 50000) i`);
  await sql.unsafe(`
    insert into ai_calls (session_key, conversation_id, chat_id, request_id,
      model, system_prompt, messages, response_text, prompt_tokens,
      completion_tokens, latency_ms, created_at)
    select ${session}, 'c' || (i % 20000 + 1), ${phone("i % 20000 + 1")},
      'r' || i, 'model', 'system', '[]'::jsonb, 'hello', 1, 1, 1,
      ${ago("i", 50000)}
    from generate_series(1, 50000) i`);
  await sql.unsafe(`
    insert into owner_requests (phone, request, created_at, notified_at)
    select ${phone("i % 20000 + 1")}, 'call me', ${ago("i", 50000)},
      ${ago("i", 50000)}
    from generate_series(1, 50000) i`);
  await sql.unsafe("analyze");
}

/**
 * How often each growing table was read in full and through an index. A
 * connection hands in its counts at the latest when it ends, before it leaves
 * pg_stat_activity: so every other one is waited for, and nothing is missed.
 */
async function scans(sql: Sql) {
  await vi.waitFor(
    async () => {
      const others = await sql`
        select 1 from pg_stat_activity
        where datname = current_database() and backend_type = 'client backend'
          and pid <> pg_backend_pid()`;
      expect(others).toHaveLength(0);
    },
    { timeout: 10_000 }
  );
  const rows = await sql<{ name: string; full: string; indexed: string }[]>`
    select relname as name, seq_scan as full, coalesce(idx_scan, 0) as indexed
    from pg_stat_user_tables where relname in ${sql(GROWING)}
    order by relname`;
  return rows.map((r) => ({
    name: r.name,
    full: Number(r.full),
    indexed: Number(r.indexed),
  }));
}

/** Every message taken is answered and marked done. */
const answered = (db: DbClient, count: number) =>
  vi.waitFor(
    async () => {
      const rows = await db.execute(
        "select 1 from inbound_messages where done_at is not null"
      );
      expect(rows).toHaveLength(count);
    },
    { timeout: 20_000 }
  );

let outside: Outside;
let running: Running | undefined;
let drop: () => Promise<void>;

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  await drop?.();
  vi.unstubAllGlobals();
});

describe("the reads and updates of every message", () => {
  it("answering a message scans no growing table in full", async () => {
    const database = await createTestDb();
    drop = database.drop;
    const filling = createDbClient(database.url);
    await fill(filling.sql);
    await filling.sql.end({ timeout: 5 });
    await database.sql.end({ timeout: 5 });

    const watching = createDbClient(database.url);
    try {
      const before = await scans(watching.sql);

      // Started after the first count: what the start reads is counted too.
      const serving = createDbClient(database.url);
      running = await startAssistant({ deps: { database: serving } });
      await running.say("What are your opening hours?");
      await answered(serving.db, 1);
      outside.answers = [
        {
          tool: "pass_request_to_owner",
          input: { request: "asks for a call back" },
        },
        { text: "I passed it on." },
      ];
      await running.say("Please ask them to call me back");
      await answered(serving.db, 2);
      await running.app.close();
      await serving.sql.end({ timeout: 5 });

      const after = await scans(watching.sql);
      const added = after.map((t, i) => ({
        name: t.name,
        full: t.full - before[i]!.full,
        indexed: t.indexed - before[i]!.indexed,
      }));
      expect(added.filter((t) => t.full > 0).map((t) => t.name)).toEqual([]);
      // Zero above means something only if the counts arrived.
      expect(added.filter((t) => t.indexed > 0).map((t) => t.name)).toEqual(
        GROWING
      );

      // Both messages took the whole way: answered, and the request passed on.
      expect(outside.sent.filter((m) => m.to === CUSTOMER)).toHaveLength(2);
      const passed = await watching.sql`
        select 1 from owner_requests
        where phone = ${CUSTOMER} and notified_at is not null`;
      expect(passed).toHaveLength(1);
    } finally {
      await watching.sql.end({ timeout: 5 });
    }
  }, 120_000);
});
