import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { mkdirSync, writeFileSync, rmSync } from "fs";
import { join } from "path";
import { tmpdir } from "os";
import { validateMigrationJournal } from "./migration-journal.js";
import { MIGRATIONS_DIR } from "./test-db.js";

let tmpDir: string;

beforeEach(() => {
  tmpDir = join(tmpdir(), `journal-test-${Date.now()}`);
  mkdirSync(join(tmpDir, "meta"), { recursive: true });
});

afterEach(() => {
  rmSync(tmpDir, { recursive: true, force: true });
});

function writeJournal(entries: { idx: number; tag: string }[]) {
  const journal = {
    version: "7",
    dialect: "postgresql",
    entries: entries.map((e: { idx: number; tag: string }) => ({
      idx: e.idx,
      version: String(e.idx).padStart(4, "0"),
      when: 0,
      tag: e.tag,
      breakpoints: true,
    })),
  };
  writeFileSync(
    join(tmpDir, "meta", "_journal.json"),
    JSON.stringify(journal, null, 2)
  );
}

function writeSql(filename: string) {
  writeFileSync(join(tmpDir, filename), "-- migration");
}

describe("validateMigrationJournal", () => {
  it("passes for the migrations in this repository", () => {
    expect(validateMigrationJournal(MIGRATIONS_DIR)).toEqual({
      ok: true,
      errors: [],
    });
  });

  it("passes when every SQL file has a journal entry", () => {
    writeJournal([
      { idx: 0, tag: "0000_init" },
      { idx: 1, tag: "0001_add_messages" },
    ]);
    writeSql("0000_init.sql");
    writeSql("0001_add_messages.sql");

    const result = validateMigrationJournal(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("fails when a SQL file is not registered in the journal", () => {
    writeJournal([{ idx: 0, tag: "0000_init" }]);
    writeSql("0000_init.sql");
    writeSql("0001_orphan.sql"); // hand-written, not in journal

    const result = validateMigrationJournal(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("0001_orphan.sql");
    expect(result.errors[0]).toContain("_journal.json");
  });

  it("fails and names all orphans when multiple SQL files are unregistered", () => {
    writeJournal([{ idx: 0, tag: "0000_init" }]);
    writeSql("0000_init.sql");
    writeSql("0001_orphan.sql");
    writeSql("0002_also_orphan.sql");

    const result = validateMigrationJournal(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(2);
    expect(result.errors.some((e) => e.includes("0001_orphan.sql"))).toBe(true);
    expect(result.errors.some((e) => e.includes("0002_also_orphan.sql"))).toBe(
      true
    );
  });

  it("passes when migrations dir is empty (no SQL files)", () => {
    writeJournal([]);

    const result = validateMigrationJournal(tmpDir);
    expect(result.ok).toBe(true);
    expect(result.errors).toHaveLength(0);
  });

  it("ignores non-SQL files in the migrations dir", () => {
    writeJournal([{ idx: 0, tag: "0000_init" }]);
    writeSql("0000_init.sql");
    writeFileSync(join(tmpDir, "README.md"), "# migrations");

    const result = validateMigrationJournal(tmpDir);
    expect(result.ok).toBe(true);
  });

  it("fails on a journal entry with no SQL file, and names the file", () => {
    writeJournal([
      { idx: 0, tag: "0000_init" },
      { idx: 1, tag: "0001_lost" },
    ]);
    writeSql("0000_init.sql");

    const result = validateMigrationJournal(tmpDir);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(1);
    expect(result.errors[0]).toContain("0001_lost.sql");
    expect(result.errors[0]).toContain("_journal.json");
  });
});
