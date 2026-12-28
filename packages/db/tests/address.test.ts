import { describe, it, expect } from "vitest";
import { inspect } from "node:util";
import { createDbClient } from "../src/client.js";
import { runMigrations } from "../src/migrate.js";
import { MIGRATIONS_DIR } from "./test-db.js";

const M = "marker7f3password";

/** Everything a person or a log would see of the refusal. */
function refusal(address: string): { message: string; all: string } {
  try {
    createDbClient(address);
  } catch (err) {
    const error = err as Error;
    return {
      message: error.message,
      all:
        inspect(error, { depth: 10, showHidden: true }) + String(error.cause),
    };
  }
  return { message: "accepted", all: "" };
}

describe("an address that cannot be read", () => {
  it.each([
    ["no //", `postgres:${M}@127.0.0.1:1/app`],
    ["one /", `postgresql:/app:${M}@127.0.0.1:1/app`],
    ["no slashes", `postgresql:app:${M}@127.0.0.1:1/app`],
    ["no scheme", `app:${M}@127.0.0.1:1/app`],
    ["another database", `mysql://app:${M}@127.0.0.1:1/app`],
    ["a space in the password", `postgresql://app:x ${M}@127.0.0.1:1/app`],
    ["a space in the user name", `postgresql://a pp:${M}@127.0.0.1:1/app`],
    ["a space in the database name", `postgresql://app:${M}@127.0.0.1:1/a pp`],
    ["a line break inside", `postgresql://app:${M}@127.0.0.1:1/a\npp`],
    ["a broken server name", `postgresql://app:${M}@[broken`],
    ["a / in the password", `postgresql://app:12/${M}@127.0.0.1:1/app`],
    ["a # in the password", `postgresql://app:12#${M}@127.0.0.1:1/app`],
    ["a ? in the password", `postgresql://app:12?${M}@127.0.0.1:1/app`],
    ["an @ in the password", `postgresql://app:x@${M}@127.0.0.1:1/app`],
    ["an @ and a comma", `postgresql://app:x@y,${M}@127.0.0.1:1/app`],
    ["a bad % code", `postgresql://app:%zz${M}@127.0.0.1:1/app`],
    ["no server", `postgresql://app:${M}`],
    ["only a password", M],
    ["another format", `host=127.0.0.1 password=${M}`],
  ])("%s: refused before connecting, nothing repeated", (_name, address) => {
    const { message, all } = refusal(address);
    expect(message).toContain("DATABASE_URL");
    expect(message).toContain("postgresql://name:password@db.example.com");
    expect(all).not.toContain(M);
  });

  it.each([
    `postgresql://app:${M}@127.0.0.1:1/app`,
    "postgres://127.0.0.1/app",
    `postgresql://app:p%40ss@db.example.com:5432/app?sslmode=require`,
  ])("accepts a full address (%#)", async (address) => {
    const { sql } = createDbClient(address);
    await sql.end({ timeout: 1 });
  });

  // What a paste into a settings screen adds.
  it.each([
    ["a space in front", " ", ""],
    ["a line break after", "", "\n"],
    ["both, Windows style", "  ", " \r\n"],
  ])("accepts %s", async (_name, before, after) => {
    const address = `postgresql://app:${M}@127.0.0.1:1/app`;
    const { sql } = createDbClient(before + address + after);
    expect(sql.options.database).toBe("app");
    await sql.end({ timeout: 1 });
  });

  it("says a value of only spaces is not set", () => {
    expect(refusal("  \n").message).toContain("DATABASE_URL is not set");
  });
});

// Without an @, what looks like a server or a port may be a password.
describe("an address with no user name and password part", () => {
  const SAYS = "no user name and password part";

  it.each(["zq7secret", "postgresql://zq7secret:pw", "zq7secret:54999/app"])(
    "refused (%#): says so, shows a right one, repeats nothing",
    (address) => {
      const { message, all } = refusal(address);
      expect(message).toContain(SAYS);
      expect(message).toContain("DATABASE_URL");
      expect(message).toContain("postgresql://name:password@db.example.com");
      expect(all).not.toMatch(/zq7secret|54999/);
    }
  );

  it.each([
    "postgresql://zq7secret:54999",
    "postgresql://127.0.0.1:1/zq7secret",
  ])("accepted but unusable (%#): the same, no server or port", async (url) => {
    const { db, sql } = createDbClient(url);
    const err = await runMigrations(db, MIGRATIONS_DIR).then(
      () => new Error("accepted"),
      (e: Error) => e
    );
    await sql.end({ timeout: 1 });
    expect(err.message).toContain(SAYS);
    expect(err.message).toContain("DATABASE_URL");
    expect(err.message).toContain("postgresql://name:password@db.example.com");
    expect(err.message).not.toMatch(/zq7secret|54999|127\.0\.0\.1|:1[/ )]/);
  });
});
