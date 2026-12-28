/** `npm run db:migrate`: create or update the tables in DATABASE_URL. */
import { fileURLToPath } from "node:url";
import { createDbClient } from "./client.js";
import { runMigrations } from "./migrate.js";
import { requireNode } from "./require-node.js";

requireNode();

const MIGRATIONS = fileURLToPath(
  new URL("../drizzle/migrations", import.meta.url)
);

try {
  const { db, sql } = createDbClient(process.env["DATABASE_URL"] ?? "");
  try {
    await runMigrations(db, MIGRATIONS);
    console.log("The database is ready.");
  } finally {
    await sql.end({ timeout: 5 });
  }
} catch (err) {
  // The message alone: one clear line instead of a stack.
  console.error(err instanceof Error ? err.message : err);
  process.exitCode = 1;
}
