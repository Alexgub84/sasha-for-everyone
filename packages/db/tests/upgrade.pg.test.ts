/** A database that already holds rows gets the new tables and loses nothing. */
import {
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import {
  latestSettingsVersion,
  readSettings,
  saveSettings,
} from "../src/business-settings.js";
import { runMigrations } from "../src/migrate.js";
import { databaseState } from "../src/state.js";
import { createTestDb, MIGRATIONS_DIR, type TestDb } from "./test-db.js";

const NEW_TABLES = [
  "business_settings",
  "instruction_defaults",
  "instruction_override_history",
  "instruction_overrides",
];

/** The migrations as they were before the second one. */
function firstMigrationOnly(): string {
  const folder = mkdtempSync(join(tmpdir(), "first-migration-"));
  cpSync(MIGRATIONS_DIR, folder, { recursive: true });
  const journal = join(folder, "meta", "_journal.json");
  const written = JSON.parse(readFileSync(journal, "utf8"));
  written.entries = written.entries.slice(0, 1);
  writeFileSync(journal, JSON.stringify(written));
  return folder;
}

let database: TestDb;
let folder: string;

beforeAll(async () => {
  database = await createTestDb({ migrate: false });
  folder = firstMigrationOnly();
});
afterAll(async () => {
  rmSync(folder, { recursive: true, force: true });
  await database.drop();
});

const rows = async () => ({
  sessions: await database.sql`select * from sessions`,
  clients: await database.sql`select * from clients`,
  settings: await database.sql`select * from settings`,
});

describe("an upgrade", () => {
  it("leaves the rows as they were and adds four empty tables", async () => {
    await runMigrations(database.db, folder);
    await database.sql`insert into sessions (key, phone_number, chat_id)
      values ('main|972500000021|a', '972500000021', 'a')`;
    await database.sql`insert into clients (phone, name) values ('972500000021', 'Rina')`;
    await database.sql`insert into settings (id, ai_conversation_enabled) values ('global', false)`;
    const before = await rows();
    // A program of this version must not take the older database for ready.
    expect(await databaseState(database.db)).toEqual({ state: "empty" });

    await runMigrations(database.db, MIGRATIONS_DIR);

    expect(await rows()).toEqual(before);
    expect(await databaseState(database.db)).toEqual({ state: "ready" });
    for (const table of NEW_TABLES) {
      const [row] = await database.sql.unsafe(
        `select count(*)::int as n from ${table}`
      );
      expect([table, row!["n"]]).toEqual([table, 0]);
    }
  });
});

describe("the saved settings", () => {
  it("are one row per version, and a save from an old version writes nothing", async () => {
    const { db } = database;
    await runMigrations(db, MIGRATIONS_DIR);
    expect(await latestSettingsVersion(db)).toBeNull();
    expect(await saveSettings(db, 0, { id: "one" }, "first start")).toBe(1);
    expect(await saveSettings(db, 1, { id: "two" }, "Tamir")).toBe(2);

    await expect(saveSettings(db, 1, { id: "three" }, "Dana")).rejects.toThrow(
      "the settings were changed since you read them (version 2); read them again"
    );

    expect(await latestSettingsVersion(db)).toBe(2);
    expect(await readSettings(db, 2)).toMatchObject({
      version: 2,
      document: { id: "two" },
      savedBy: "Tamir",
    });
    // A number nobody read is refused too.
    await expect(saveSettings(db, 7, { id: "eight" }, "Dana")).rejects.toThrow(
      "(version 2); read them again"
    );
    expect(await latestSettingsVersion(db)).toBe(2);

    // The highest version at most that number, for walking back.
    expect(await readSettings(db, 1)).toMatchObject({
      version: 1,
      document: { id: "one" },
    });
    expect(await readSettings(db, 0)).toBeNull();
  });
});

it("takes one of two saves made at the same moment", async () => {
  const { db, sql } = database;
  const read = (await latestSettingsVersion(db))!;
  // Held until both wait to write, so that both read the same version.
  const holder = await sql.reserve();
  await holder`begin`;
  await holder`lock table business_settings in share mode`;
  const both = Promise.allSettled(
    ["Tamir", "Dana"].map((who) => saveSettings(db, read, { id: who }, who))
  );
  await vi.waitFor(
    async () => {
      const [row] = await sql`select count(*)::int as n from pg_locks
        where relation = 'business_settings'::regclass and not granted`;
      expect(row!["n"]).toBe(2);
    },
    { timeout: 10_000 }
  );
  await holder`commit`;
  holder.release();
  expect((await both).map((r) => r.status).sort()).toEqual([
    "fulfilled",
    "rejected",
  ]);
  expect(await latestSettingsVersion(db)).toBe(read + 1);
});
