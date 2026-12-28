/**
 * What the model was told and answered is kept for a set number of days. After
 * that the words of a call are emptied; its date, model and tokens stay.
 */
import { aiCalls, sessions } from "@sasha/db/schema";
import { getTableColumns } from "drizzle-orm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createTestDb,
  type TestDb,
} from "../../../../packages/db/tests/test-db.js";
import { buildApp } from "../../src/app.js";
import { parseConfig } from "../../src/config.js";
import { startAiCallRetention } from "../../src/services/ai-call-retention.js";
import { loadDaily24hTokens } from "../../src/services/budget/postgres-seed.js";
import {
  CUSTOMER,
  ENV,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
} from "../helpers/outside-world.js";

/** Every text and JSON column of `ai_calls`: what happens to it, or why not. */
const EMPTIED = {
  systemPrompt: "",
  messages: [],
  responseText: "",
  toolCalls: null,
};
const KEPT_BECAUSE: Record<string, string> = {
  sessionKey: "links the call to its chat, which erasing a person needs",
  conversationId: "totals of tokens for each conversation",
  chatId: "says whose call it was, which erasing a person needs",
  requestId: "a random id",
  model: "totals of cost for each model",
};

const DAY = 24 * 60 * 60 * 1000;
/** Far ahead, so that the database's own clock counts every row as recent. */
const NOW = new Date("2100-03-10T09:00:00Z");
const daysAgo = (days: number): Date => new Date(NOW.getTime() - days * DAY);
const KEY = `${CUSTOMER}|${CUSTOMER}@c.us`;
const WORDS = "Rina Sela asks about pruning";

let outside: Outside;
let stop: (() => Promise<void>) | undefined;
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ["Date", "setInterval", "clearInterval"],
    now: NOW,
  });
  outside = stubOutside();
});
afterEach(async () => {
  await stop?.();
  stop = undefined;
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

async function addCall(database: TestDb, createdAt: Date): Promise<number> {
  await database.db
    .insert(sessions)
    .values({
      key: KEY,
      phoneNumber: CUSTOMER,
      chatId: `${CUSTOMER}@c.us`,
      lastActiveAt: NOW,
    })
    .onConflictDoNothing();
  const [row] = await database.db
    .insert(aiCalls)
    .values({
      sessionKey: KEY,
      conversationId: "c-1",
      chatId: `${CUSTOMER}@c.us`,
      requestId: "r-1",
      model: "claude-test",
      systemPrompt: WORDS,
      messages: [{ role: "user", content: WORDS }],
      responseText: WORDS,
      toolCalls: [{ toolName: "note", args: { text: WORDS } }],
      promptTokens: 50,
      completionTokens: 20,
      cacheReadInputTokens: 5,
      cacheCreationInputTokens: 3,
      latencyMs: 9,
      createdAt,
    })
    .returning({ id: aiCalls.id });
  return row!.id;
}

/** The rows one statement of the removal may take. */
const BATCH = 500;
const QUIET = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

/** `count` old calls, a minute apart, the first of them the oldest. */
async function addOldCalls(database: TestDb, count: number): Promise<void> {
  await addCall(database, daysAgo(0));
  await database.sql`delete from ai_calls`;
  await database.sql.unsafe(`
    insert into ai_calls (session_key, chat_id, request_id, model,
      system_prompt, messages, response_text, prompt_tokens,
      completion_tokens, latency_ms, created_at)
    select '${KEY}', '${CUSTOMER}@c.us', 'r' || i, 'claude-test',
      '${WORDS}', '[]'::jsonb, '${WORDS}', 50, 20, 9,
      timestamp '2099-01-01' + i * interval '1 minute'
    from generate_series(1, ${count}) i`);
}

/** How many rows are emptied, and the tokens of all. */
async function tally(database: TestDb) {
  const [row] = await database.sql<
    { emptied: number; tokens: number; rows: number }[]
  >`
    select count(*) filter (where response_text = '')::int as emptied,
      sum(prompt_tokens + completion_tokens)::int as tokens,
      count(*)::int as rows
    from ai_calls`;
  return row!;
}

const callsOf = (database: TestDb) =>
  database.db.select().from(aiCalls).orderBy(aiCalls.id);

/** The assistant started on a database that already holds these calls. */
async function startOn(
  ages: number[],
  env: Record<string, string> = {}
): Promise<{ database: TestDb; log: string[] }> {
  const database = await createTestDb();
  for (const age of ages) await addCall(database, daysAgo(age));
  const log: string[] = [];
  const app = await buildApp({
    config: parseConfig({ ...ENV, ...env }),
    business: exampleBusiness("garden-care"),
    database,
    logStream: { write: (line) => void log.push(line) },
  });
  stop = async () => {
    await app.close();
    await database.drop().catch(() => {});
  };
  await app.ready();
  return { database, log };
}

/** Waits for the oldest call to lose its words. */
const emptied = (database: TestDb) =>
  vi.waitFor(async () => {
    const [first] = await callsOf(database);
    expect(first).toMatchObject(EMPTIED);
  });

describe("the words of old ai calls", () => {
  it("ai calls older than the limit keep their tokens and lose their words", async () => {
    const database = await createTestDb();
    for (const age of [31, 29, 0]) await addCall(database, daysAgo(age));
    const before = await callsOf(database);
    const total = await loadDaily24hTokens(database.sql, QUIET);
    expect(total).toBe(3 * 70);

    const app = await buildApp({
      config: parseConfig(ENV),
      business: exampleBusiness("garden-care"),
      database,
      logStream: { write: () => {} },
    });
    stop = async () => {
      await app.close();
      await database.drop().catch(() => {});
    };
    await app.ready();
    await emptied(database);

    const after = await callsOf(database);
    expect(after).toEqual([{ ...before[0], ...EMPTIED }, before[1], before[2]]);
    expect(await loadDaily24hTokens(database.sql, QUIET)).toBe(total);
  });

  it("every text and JSON column of ai_calls is emptied or kept for a reason", () => {
    const words = Object.entries(getTableColumns(aiCalls))
      .filter(([, c]) => ["string", "json"].includes(c.dataType))
      .map(([name]) => name);
    expect(words.sort()).toEqual(
      [...Object.keys(EMPTIED), ...Object.keys(KEPT_BECAUSE)].sort()
    );
  });

  it("are emptied once a day while the program runs", async () => {
    const { database } = await startOn([31]);
    await emptied(database);
    await addCall(database, daysAgo(29.5));
    expect((await callsOf(database))[1]!.responseText).toBe(WORDS);

    await vi.advanceTimersByTimeAsync(DAY);
    await vi.waitFor(async () => {
      expect((await callsOf(database))[1]).toMatchObject(EMPTIED);
    });
  });

  it("are not written again once emptied", async () => {
    const { database } = await startOn([31]);
    await emptied(database);
    const version = () => database.sql`select xmin::text from ai_calls`;
    const first = await version();
    await addCall(database, daysAgo(29.5));
    await vi.advanceTimersByTimeAsync(DAY);
    await vi.waitFor(async () => {
      expect((await callsOf(database))[1]).toMatchObject(EMPTIED);
    });
    expect((await version())[0]).toEqual(first[0]);
  });

  it("are kept for as many days as the setting says", async () => {
    const { database } = await startOn([8, 6], {
      AI_CALL_CONTENT_KEEP_DAYS: "7",
    });
    await emptied(database);
    expect((await callsOf(database))[1]!.responseText).toBe(WORDS);
  });

  it("are emptied in every row of a turn: language, answer and rewrite", async () => {
    const running = await startAssistant();
    stop = () => running.stop();
    outside.answers = [{ text: "Use the tool." }, { text: "Yes, we do." }];
    await running.say("Hello, do you prune fruit trees?");
    await vi.waitFor(async () => {
      expect(await callsOf(running.database)).toHaveLength(3);
      expect(outside.sent).toHaveLength(1);
    });

    await vi.advanceTimersByTimeAsync(31 * DAY);
    await vi.waitFor(async () => {
      for (const call of await callsOf(running.database)) {
        expect(call).toMatchObject(EMPTIED);
        expect(call.promptTokens + call.completionTokens).toBe(70);
      }
    });
  });

  it("stay, with a log line and a working assistant, when the database refuses", async () => {
    const database = await createTestDb();
    await addCall(database, daysAgo(31));
    await database.sql`
      alter table ai_calls add constraint keeps check (response_text <> '') not valid`;
    const log: string[] = [];
    const app = await buildApp({
      config: parseConfig(ENV),
      business: exampleBusiness("garden-care"),
      database,
      logStream: { write: (line) => void log.push(line) },
    });
    stop = async () => {
      await app.close();
      await database.drop().catch(() => {});
    };
    await app.ready();
    await vi.waitFor(() => {
      expect(log.join("")).toContain("old ai call texts not removed");
    });
    expect(log.join("")).not.toContain("Rina");
    expect((await callsOf(database))[0]!.responseText).toBe(WORDS);
    expect((await app.inject("/health")).statusCode).toBe(200);
  });

  it("more old calls than one batch are all emptied, a batch at a time", async () => {
    const database = await createTestDb();
    stop = () => database.drop();
    await addOldCalls(database, 2 * BATCH + 201);
    await database.sql.unsafe(`
      create table statements (n serial, rows int);
      create function note_rows() returns trigger language plpgsql as $$
        begin insert into statements (rows) select count(*) from changed;
        return null; end $$;
      create trigger note_rows after update on ai_calls
        referencing new table as changed
        for each statement execute function note_rows()`);
    const total = await loadDaily24hTokens(database.sql, QUIET);

    const retention = startAiCallRetention({
      db: database.db,
      keepDays: 30,
      log: QUIET,
    });
    await vi.waitFor(async () => {
      expect((await tally(database)).emptied).toBe(2 * BATCH + 201);
    });
    await retention.stop();

    const sizes = await database.sql`select rows from statements order by n`;
    expect(sizes.map((s) => s["rows"])).toEqual([BATCH, BATCH, 201]);
    expect((await tally(database)).tokens).toBe((2 * BATCH + 201) * 70);
    expect(await loadDaily24hTokens(database.sql, QUIET)).toBe(total);
  });

  it("stop after the batch under way when the program closes", async () => {
    const database = await createTestDb();
    stop = () => database.drop();
    await addOldCalls(database, BATCH + 1);
    await startAiCallRetention({
      db: database.db,
      keepDays: 30,
      log: QUIET,
    }).stop();
    expect((await tally(database)).emptied).toBe(BATCH);
  });

  it("keep the batches done when one fails, and the rest waits for the next run", async () => {
    const database = await createTestDb();
    await addOldCalls(database, 2 * BATCH);
    // The second batch holds a row that the database refuses to change.
    await database.sql.unsafe(`
      alter table ai_calls add constraint keeps
        check (request_id <> 'r${BATCH + 1}' or response_text <> '') not valid`);
    const log: string[] = [];
    const app = await buildApp({
      config: parseConfig(ENV),
      business: exampleBusiness("garden-care"),
      database,
      logStream: { write: (line) => void log.push(line) },
    });
    stop = async () => {
      await app.close();
      await database.drop().catch(() => {});
    };
    await app.ready();
    await vi.waitFor(() => {
      expect(log.join("")).toContain("old ai call texts not removed");
    });
    // The oldest batch went, and nothing newer.
    const [kept] = await database.sql`
      select count(*)::int as n from ai_calls
      where response_text = '' and created_at > (
        select min(created_at) from ai_calls where response_text <> '')`;
    expect(kept!["n"]).toBe(0);
    expect((await tally(database)).emptied).toBe(BATCH);
    expect((await app.inject("/health")).statusCode).toBe(200);

    await database.sql`alter table ai_calls drop constraint keeps`;
    await vi.advanceTimersByTimeAsync(DAY);
    await vi.waitFor(async () => {
      expect((await tally(database)).emptied).toBe(2 * BATCH);
    });
  });

  it("leave no timer behind when the program closes", async () => {
    await startOn([]);
    await stop!();
    stop = undefined;
    expect(vi.getTimerCount()).toBe(0);
  });

  it.each(["0", "-1", "1.5", "a month", "36501"])(
    "a setting of %s days is refused at start",
    (value) => {
      expect(() =>
        parseConfig({ ...ENV, AI_CALL_CONTENT_KEEP_DAYS: value })
      ).toThrow("AI_CALL_CONTENT_KEEP_DAYS");
    }
  );
});
