import { createHash } from "node:crypto";
import { connect, createServer, type AddressInfo, type Socket } from "node:net";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createDbClient } from "../src/client.js";
import {
  syncInstructionDefaults,
  type InstructionDefault,
} from "../src/instruction-defaults.js";
import { createTestDb } from "./test-db.js";

const database = await createTestDb();
const { db, sql } = database;

afterAll(() => database.drop());
beforeEach(() => sql`delete from instruction_defaults`);

const text = (
  changes: Partial<InstructionDefault> = {}
): InstructionDefault => ({
  key: "greeting",
  lang: "he",
  body: "שלום {name}\nשורה שנייה",
  module: "base",
  channel: "customer",
  position: 1,
  title: "Greeting",
  kind: "ordinary",
  editable: false,
  placeholders: ["name"],
  requiredTokens: [],
  ...changes,
});

const rows = () =>
  sql`select * from instruction_defaults order by key, lang, version`;

describe("the copy of the instruction texts", () => {
  it("writes a row for each key and language, readable with SQL alone", async () => {
    await syncInstructionDefaults(db, [
      text(),
      text({ lang: "en", body: "Hi" }),
    ]);
    const [en, he] = await rows();
    expect(en).toMatchObject({ key: "greeting", lang: "en", version: 1 });
    expect(he).toMatchObject({
      body: "שלום {name}\nשורה שנייה",
      hash: createHash("sha256").update(text().body).digest("hex"),
      title: "Greeting",
      kind: "ordinary",
      editable: false,
      placeholders: ["name"],
      required_tokens: [],
      current: true,
    });
  });

  it("adds no row the second time", async () => {
    await syncInstructionDefaults(db, [text()]);
    await syncInstructionDefaults(db, [text()]);
    expect(await rows()).toHaveLength(1);
  });

  it("keeps the old version of a changed text", async () => {
    await syncInstructionDefaults(db, [text()]);
    await syncInstructionDefaults(db, [text({ body: "אחר" })]);
    expect(
      (await rows()).map((r) => [r["version"], r["body"], r["current"]])
    ).toEqual([
      [1, text().body, false],
      [2, "אחר", true],
    ]);
  });

  it("follows a moved or renamed text without a new version", async () => {
    await syncInstructionDefaults(db, [text()]);
    await syncInstructionDefaults(db, [text({ position: 7, title: "Hello" })]);
    expect(await rows()).toMatchObject([
      { version: 1, position: 7, title: "Hello" },
    ]);
  });

  it("marks a text that left the program, and takes it back", async () => {
    await syncInstructionDefaults(db, [text(), text({ key: "gone" })]);
    await syncInstructionDefaults(db, [text()]);
    expect((await rows()).map((r) => [r["key"], r["current"]])).toEqual([
      ["gone", false],
      ["greeting", true],
    ]);
    await syncInstructionDefaults(db, [text(), text({ key: "gone" })]);
    expect((await rows()).map((r) => r["current"])).toEqual([true, true]);
  });

  it("leaves one set of rows when two starts copy at once", async () => {
    const texts = Array.from({ length: 30 }, (_, i) => text({ key: `k${i}` }));
    const other = await createSecond();
    try {
      await Promise.all([
        syncInstructionDefaults(db, texts),
        syncInstructionDefaults(other.db, texts),
      ]);
    } finally {
      await other.sql.end();
    }
    expect(await rows()).toHaveLength(30);
  });

  it("writes nothing when one text cannot be written", async () => {
    const broken = text({ key: "b", title: null as unknown as string });
    await expect(syncInstructionDefaults(db, [text(), broken])).rejects.toThrow(
      /syncInstructionDefaults failed/
    );
    expect(await rows()).toHaveLength(0);
  });

  it("leaves one set of rows when two starts overlap", async () => {
    // Each copy has looked at the empty table before either writes: the insert
    // waits at a lock that is taken here.
    await sql`create function hold() returns trigger language plpgsql as
      'begin perform pg_advisory_xact_lock_shared(42); return null; end'`;
    await sql`create trigger hold before insert on instruction_defaults
      execute function hold()`;
    const holder = await sql.reserve();
    const other = createDbClient(database.url);
    try {
      await holder`select pg_advisory_lock(42)`;
      const both = Promise.all([
        syncInstructionDefaults(db, [text()]),
        syncInstructionDefaults(other.db, [text()]),
      ]);
      // Handled below; a failure before that must not go unheard.
      both.catch(() => {});
      await waiting(2);
      await holder`select pg_advisory_unlock(42)`;
      await both;
      expect(await rows()).toHaveLength(1);
    } finally {
      holder.release();
      await other.sql.end();
      await sql`drop function hold cascade`;
    }
  });

  /** An error nobody can catch would end the program. */
  it("fails cleanly when the connection drops in the middle", async () => {
    const elsewhere = await lockWaitElsewhere();
    const gate = await door();
    const holder = await sql.reserve();
    const cut = createDbClient(gate.url);
    try {
      await holder`begin`;
      await holder`lock table instruction_defaults in exclusive mode`;
      const failed = expect(
        syncInstructionDefaults(cut.db, [text()])
      ).rejects.toThrow(/syncInstructionDefaults failed/);
      await waiting(1);
      gate.shut();
      await failed;
    } finally {
      await holder`rollback`;
      holder.release();
      await cut.sql.end({ timeout: 2 });
      await gate.close();
      await elsewhere.end();
    }
  });
});

/** Until this many connections to this database wait for a lock. */
const waiting = (count: number) =>
  vi.waitFor(async () => {
    const [row] = await sql`select count(*)::int as n from pg_locks l
      join pg_stat_activity a using (pid)
      where not l.granted and a.datname = current_database()`;
    expect(row!["n"]).toBe(count);
  });

/** A connection to another database of the server that waits for a lock. */
async function lockWaitElsewhere() {
  const other = await createTestDb({ migrate: false });
  const holder = await other.sql.reserve();
  await holder`select pg_advisory_lock(1)`;
  const waits = other.sql`select pg_advisory_lock(1)`.then(
    () => {},
    () => {}
  );
  await vi.waitFor(async () => {
    const [row] =
      await other.sql`select count(*)::int as n from pg_stat_activity
      where datname = current_database() and wait_event_type = 'Lock'`;
    expect(row!["n"]).toBe(1);
  });
  return {
    async end() {
      await holder`select pg_advisory_unlock(1)`;
      await waits;
      holder.release();
      await other.drop();
    },
  };
}

/** The database behind a door that can be shut on an open connection. */
async function door() {
  const real = new URL(database.url);
  const open: Socket[] = [];
  const server = createServer((client) => {
    const server = connect(Number(real.port || 5432), real.hostname);
    client.pipe(server).pipe(client);
    client.on("error", () => {});
    server.on("error", () => {});
    open.push(client, server);
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const through = new URL(database.url);
  through.hostname = "127.0.0.1";
  through.port = String((server.address() as AddressInfo).port);
  return {
    url: through.toString(),
    shut: () => open.splice(0).forEach((socket) => socket.destroy()),
    close: () => new Promise((done) => server.close(done)),
  };
}

async function createSecond() {
  return createDbClient(database.url);
}
