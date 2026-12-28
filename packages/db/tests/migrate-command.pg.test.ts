import { describe, it, expect } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createTestDb } from "./test-db.js";

/** The command a person types, started for real. */
function migrate(databaseUrl: string): { status: number | null; out: string } {
  const run = spawnSync("npm", ["run", "db:migrate"], {
    cwd: fileURLToPath(new URL("..", import.meta.url)),
    env: { ...process.env, DATABASE_URL: databaseUrl },
    encoding: "utf8",
    timeout: 45_000, // a hang ends here, with no exit status
  });
  return { status: run.status, out: run.stdout + run.stderr };
}

describe("npm run db:migrate", { timeout: 120_000 }, () => {
  it("creates the tables and says so", async () => {
    const db = await createTestDb({ migrate: false });
    try {
      const { status, out } = migrate(db.url);
      expect(status, out).toBe(0);
      expect(out).toContain("The database is ready.");
      const [row] = await db.sql<{ n: number }[]>`
        select count(*)::int as n from information_schema.tables
        where table_schema = 'public'`;
      expect(row?.n).toBe(24);
    } finally {
      await db.drop();
    }
  });

  it("takes an address pasted with spaces and a line break", async () => {
    const db = await createTestDb({ migrate: false });
    try {
      const { status, out } = migrate(` ${db.url} \n`);
      expect(status, out).toBe(0);
      expect(out).toContain("The database is ready.");
    } finally {
      await db.drop();
    }
  });

  it("finishes when the address asks for a single connection", async () => {
    const db = await createTestDb({ migrate: false });
    try {
      const { status, out } = migrate(`${db.url}?max=1`);
      expect(status, out).toBe(0);
    } finally {
      await db.drop();
    }
  });

  it("fails on a broken address without repeating it", () => {
    const { status, out } = migrate("postgresql://zq7secret:54999");
    expect(status).toBe(1);
    expect(out).toContain("no user name and password part");
    expect(out).not.toMatch(/zq7secret|54999/);
  });
});
