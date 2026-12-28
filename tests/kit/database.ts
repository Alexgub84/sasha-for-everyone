/**
 * A real Postgres for the tests, without Docker: the binaries come with the
 * `embedded-postgres` packages and the guardian starts and stops them.
 * TEST_DATABASE_URL, when set, wins.
 */
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import postgres from "postgres";
import { startGuardian } from "./guardian.mjs";

/** The one Postgres version: CI and the installed package must match it. */
export const POSTGRES_MAJOR = 17;

export interface DatabaseServer {
  url: string;
  stop: () => Promise<unknown>;
}

export async function startDatabaseServer(): Promise<DatabaseServer> {
  const given = process.env["TEST_DATABASE_URL"];
  if (given) return { url: given, stop: async () => {} };
  const guardian = startGuardian();
  const { url } = await guardian.ask({ op: "postgres" });
  return { url: url!, stop: () => guardian.end() };
}

async function administer(serverUrl: string, statement: string): Promise<void> {
  const sql = postgres(serverUrl, { max: 1, onnotice: () => {} });
  try {
    await sql.unsafe(statement);
  } finally {
    await sql.end({ timeout: 5 });
  }
}

export function databaseUrl(serverUrl: string, name: string): string {
  const url = new URL(serverUrl);
  url.pathname = `/${name}`;
  return url.href;
}

export async function createDatabase(
  serverUrl: string,
  name: string,
  template = "template1"
): Promise<void> {
  await administer(serverUrl, `create database ${name} template ${template}`);
}

export async function dropDatabase(
  serverUrl: string,
  name: string
): Promise<void> {
  await administer(serverUrl, `drop database if exists ${name} with (force)`);
}

/** The real migration, by the command a person runs after `npm run build`. */
export function migrate(url: string): void {
  const command = fileURLToPath(
    new URL("../../packages/db/dist/migrate-cli.js", import.meta.url)
  );
  execFileSync(process.execPath, [command], {
    env: { ...process.env, DATABASE_URL: url },
    stdio: "pipe",
  });
}
