/**
 * The database rule for the tests: a real Postgres, never a fake, and no skip.
 *
 * TEST_DATABASE_URL names a throwaway server. The default export is vitest's
 * `globalSetup`: it fails the whole run when the server is missing. Each test
 * file then creates a database of its own there, migrates it and drops it, so
 * no test reads or writes a database that already existed.
 */
import { randomBytes } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createDbClient, type DbBundle } from "../src/client.js";
import { DatabaseError } from "../src/errors.js";
import { runMigrations } from "../src/migrate.js";

export const MIGRATIONS_DIR = fileURLToPath(
  new URL("../drizzle/migrations", import.meta.url)
);

const HELP = "See CONTRIBUTING.md for the one command that starts a test one.";

function serverUrl(): string {
  const url = process.env["TEST_DATABASE_URL"];
  if (!url) {
    throw new Error(
      `TEST_DATABASE_URL is not set: these tests need Postgres. ${HELP}`
    );
  }
  return url;
}

async function onServer(statement: string): Promise<void> {
  const { sql } = createDbClient(serverUrl());
  try {
    await sql.unsafe(statement);
  } finally {
    await sql.end({ timeout: 2 });
  }
}

export default async function setup(): Promise<void> {
  serverUrl(); // Says it plainly when the setting is missing.
  try {
    await onServer("select 1");
  } catch (err) {
    // The driver's own message can name the user: only the code is repeated.
    const failed = new DatabaseError("Reaching TEST_DATABASE_URL", err);
    throw new Error(`${failed.message}. ${HELP}`);
  }
}

export interface TestDb extends DbBundle {
  url: string;
  drop: () => Promise<void>;
}

/** A new, empty database. Pass `migrate: false` to get it without tables. */
export async function createTestDb({ migrate = true } = {}): Promise<TestDb> {
  const name = `sasha_test_${randomBytes(6).toString("hex")}`;
  await onServer(`create database ${name}`);
  const url = new URL(serverUrl());
  url.pathname = `/${name}`;
  const bundle = createDbClient(url.toString());
  if (migrate) await runMigrations(bundle.db, MIGRATIONS_DIR);
  return {
    ...bundle,
    url: url.toString(),
    drop: async () => {
      await bundle.sql.end({ timeout: 2 });
      await onServer(`drop database ${name} with (force)`);
    },
  };
}
