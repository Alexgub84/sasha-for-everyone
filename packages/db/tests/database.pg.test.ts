import { describe, it, expect, afterAll } from "vitest";
import { inspect } from "node:util";
import { eq, sql } from "drizzle-orm";
import { createDbClient } from "../src/client.js";
import { runMigrations } from "../src/migrate.js";
import { clients, sessionMessages, sessions } from "../src/schema.js";
import { createTestDb, MIGRATIONS_DIR, type TestDb } from "./test-db.js";

const made: TestDb[] = [];
const fresh = async (options?: { migrate: boolean }): Promise<TestDb> => {
  const db = await createTestDb(options);
  made.push(db);
  return db;
};
afterAll(async () => {
  for (const db of made) await db.drop();
});

async function rowCounts({ sql: raw }: TestDb): Promise<number[]> {
  const tables = await raw<{ name: string }[]>`
    select table_name as name from information_schema.tables
    where table_schema = 'public' order by 1`;
  const counts: number[] = [];
  for (const { name } of tables) {
    const [row] = await raw.unsafe(`select count(*)::int as n from "${name}"`);
    counts.push(row!["n"] as number);
  }
  return counts;
}

/** Everything a person or a log would see of an error, causes included. */
async function failure(run: () => Promise<unknown>): Promise<Error> {
  try {
    await run();
  } catch (err) {
    return err as Error;
  }
  throw new Error("expected a failure");
}

describe("migrating", () => {
  it("fills an empty database with every table and not one row", async () => {
    const db = await fresh({ migrate: false });
    expect(await rowCounts(db)).toEqual([]);
    await runMigrations(db.db, MIGRATIONS_DIR);
    expect(await rowCounts(db)).toEqual(new Array(24).fill(0));
  });

  it("three at once on an empty database all succeed", async () => {
    const first = await fresh({ migrate: false });
    const others = [createDbClient(first.url), createDbClient(first.url)];
    try {
      await Promise.all(
        [first, ...others].map(({ db }) => runMigrations(db, MIGRATIONS_DIR))
      );
      expect(await rowCounts(first)).toHaveLength(24);
    } finally {
      for (const { sql: raw } of others) await raw.end({ timeout: 2 });
    }
  });

  it("gives up with one line when another run keeps the lock", async () => {
    const db = await fresh({ migrate: false });
    const holder = createDbClient(db.url);
    const held = await holder.sql.reserve();
    await held`select pg_advisory_lock(hashtext('db:migrations'))`;
    try {
      const err = await Promise.race([
        failure(() => runMigrations(db.db, MIGRATIONS_DIR, 500)),
        new Promise<Error>((resolve) =>
          setTimeout(() => resolve(new Error("still waiting")), 4_000)
        ),
      ]);
      expect(err.message).toContain("55P03");
      expect(err.message).not.toContain("\n");
    } finally {
      held.release();
      await holder.sql.end({ timeout: 1 });
    }
  });

  it("can run twice and keeps what is there", async () => {
    const db = await fresh();
    await db.db.insert(clients).values({ phone: "972500000021" });
    await runMigrations(db.db, MIGRATIONS_DIR);
    expect(await db.db.select().from(clients)).toHaveLength(1);
  });
});

describe("a database that cannot be used", () => {
  const PASSWORD = "not-to-be-printed";

  const attempt = (url: string) => async () => {
    const { db, sql: raw } = createDbClient(url);
    try {
      await runMigrations(db, MIGRATIONS_DIR);
    } finally {
      await raw.end({ timeout: 1 });
    }
  };

  it("unreachable: one error naming the setting, never the password", async () => {
    const err = await failure(
      attempt(`postgresql://app:${PASSWORD}@127.0.0.1:1/app`)
    );
    expect(err.message).toContain("DATABASE_URL");
    expect(err.message).toContain("127.0.0.1:1");
    expect(err.message).toContain("ECONNREFUSED");
    expect(err.message).not.toContain("\n");
    expect(inspect(err, { depth: 10 })).not.toContain(PASSWORD);
  });

  it("a wrong password or name is told by its code, never repeated", async () => {
    const { url } = await fresh();
    const wrong = new URL(url);
    wrong.pathname = `/missing_${PASSWORD.replaceAll("-", "_")}`;
    const err = await failure(attempt(wrong.toString()));
    expect(err.message).toContain("3D000");
    expect(err.message).toContain(wrong.host);
    expect(inspect(err, { depth: 10 })).not.toContain("missing_not");
  });
});

describe("text", () => {
  it("stores Hebrew and emoji and reads them back unchanged", async () => {
    const { db } = await fresh();
    const text = 'שלום, אפשר לתאם גיזום ב-9:00? 🌿👩‍🌾 (מחיר: 250 ש"ח)';
    await db
      .insert(sessions)
      .values({ key: "k", phoneNumber: "972500000021", chatId: "c" });
    await db
      .insert(sessionMessages)
      .values({ sessionKey: "k", role: "user", content: text });
    const [row] = await db.select().from(sessionMessages);
    expect(row?.content).toBe(text);
  });
});

describe("time", () => {
  // Israel moved its clock forward on 27 March 2026 at 02:00 local time.
  const BEFORE = new Date("2026-03-26T23:59:00.000Z");
  const AFTER = new Date("2026-03-27T00:01:00.000Z");

  it("keeps the order and the distance of instants around a clock change", async () => {
    const { db } = await fresh();
    await db.insert(clients).values([
      { phone: "972500000021", createdAt: BEFORE },
      { phone: "972500000022", createdAt: AFTER },
    ]);
    const rows = await db.select().from(clients).orderBy(clients.createdAt);
    expect(rows.map((r) => r.createdAt)).toEqual([BEFORE, AFTER]);
  });

  it("times the database fills in are right when the server has a local zone", async () => {
    const first = await fresh();
    const name = new URL(first.url).pathname.slice(1);
    await first.db.execute(
      sql.raw(`alter database ${name} set timezone = 'Asia/Kolkata'`)
    );
    // The default zone applies to new connections.
    const { db, sql: raw } = createDbClient(first.url);
    try {
      await db.insert(clients).values({ phone: "972500000023" });
      const [row] = await db
        .select()
        .from(clients)
        .where(eq(clients.phone, "972500000023"));
      expect(Math.abs(row!.createdAt.getTime() - Date.now())).toBeLessThan(
        60_000
      );
    } finally {
      await raw.end({ timeout: 2 });
    }
  });
});
