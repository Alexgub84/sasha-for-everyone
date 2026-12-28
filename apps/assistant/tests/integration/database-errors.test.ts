/**
 * A failed query carries its parameters in the driver's error: a customer's
 * name, number and message. None of that may reach a log or a caller.
 */
import { inspect } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  createTestDb,
  type TestDb,
} from "../../../../packages/db/tests/test-db.js";
import { createPostgresSessionStore } from "../../src/services/session/postgres.js";
import { createPostgresClientStore } from "../../src/services/client-store/postgres.js";
import { loadDaily24hTokens } from "../../src/services/budget/postgres-seed.js";
import type { PinoLike } from "../../src/modules/types.js";

const NAME = "Marker Name";
/** Refused by the database: a phone column takes digits only. */
const PHONE = "+972500000099";

function capture(): { log: PinoLike; text: () => string } {
  const seen: unknown[] = [];
  const keep = (...args: unknown[]): void => void seen.push(args);
  return {
    log: { debug: keep, info: keep, warn: keep, error: keep },
    text: () => inspect(seen, { depth: Infinity, showHidden: true }),
  };
}

async function failureOf(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (err) {
    return inspect(err, { depth: Infinity, showHidden: true });
  }
  throw new Error("the query succeeded");
}

describe("a failed query", () => {
  let testDb: TestDb;

  beforeAll(async () => {
    testDb = await createTestDb();
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  const clean = (text: string): void => {
    expect(text).not.toContain(NAME);
    expect(text).not.toContain("972500000099");
  };

  it("in the session store says what failed and nothing about the person", async () => {
    const store = createPostgresSessionStore({
      db: testDb.db,
      idleTtlMinutes: 60,
    });
    const creating = await failureOf(() =>
      store.getOrCreate({ phoneNumber: PHONE, chatId: NAME })
    );
    expect(creating).toContain("code 23514");
    clean(creating);

    const appending = await failureOf(() =>
      store.appendMessage(`${PHONE}|none`, {
        role: "user",
        content: `${NAME} ${PHONE}`,
      })
    );
    expect(appending).toContain("code 23503");
    clean(appending);
  });

  it("in the client store is logged without the person", async () => {
    const { log, text } = capture();
    const store = createPostgresClientStore({ db: testDb.db, log });
    await store.upsert(PHONE, { name: NAME });
    expect(text()).toContain("code 23514");
    clean(text());
  });

  it("when seeding the budget is logged by its code alone", async () => {
    const { log, text } = capture();
    const closed = await createTestDb({ migrate: false });
    await loadDaily24hTokens(closed.sql, log);
    await closed.drop();
    expect(text()).toContain("code 42P01");
    expect(text()).not.toContain("SELECT");
  });
});
