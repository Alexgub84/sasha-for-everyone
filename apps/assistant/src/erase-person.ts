/**
 * `npm run person:erase -- <phone>`: erases one person from the database, except
 * the list of numbers not to contact. Without `--confirm` it only says how many
 * rows of each table would go. It prints table names, counts and stored phone numbers, never a name or a text.
 */
import {
  BusinessConfigError,
  type BusinessConfig,
} from "@sasha/business-config";
import { latestSettingsVersion } from "@sasha/db/business-settings";
import { createDbClient, type DbClient } from "@sasha/db/client";
import { erasePerson } from "@sasha/db/erase-person";
import { DatabaseError } from "@sasha/db/errors";
import { requireNode } from "@sasha/db/require-node";
import { checkStart } from "./check-start.js";
import { refusal, type AppConfig } from "./config.js";
import { ALL_MODULES } from "./modules/index.js";
import { createSettingsStore } from "./services/settings-store.js";
import { safeError } from "./utils/safe-error.js";

requireNode();

class RefusedError extends Error {}

/** Digits with the country code. A number starting with one 0 is Israeli. */
function phoneOf(args: string[]): string | null {
  const [given, ...more] = args;
  if (given === undefined || more.length > 0) return null;
  if (!/^\+?[\d ().-]+$/.test(given)) return null;
  const digits = given
    .replace(/\D/g, "")
    .replace(/^00/, "")
    .replace(/^0/, "972");
  return /^[1-9]\d{7,14}$/.test(digits) ? digits : null;
}

/** The settings the program answers by. An empty database is not filled. */
async function inForce(
  db: DbClient,
  config: AppConfig,
  file: BusinessConfig
): Promise<BusinessConfig> {
  if ((await latestSettingsVersion(db)) === null) return file;
  const quiet = (): void => {};
  const store = createSettingsStore({
    db,
    config,
    modules: ALL_MODULES,
    seed: file,
    log: { debug: quiet, info: quiet, warn: quiet, error: quiet },
    changed: quiet,
  });
  const settings = await store.refresh();
  if (!settings) {
    throw new RefusedError(
      "The saved settings could not be read. Nothing was erased."
    );
  }
  return settings.business;
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const phone = phoneOf(args.filter((arg) => arg !== "--confirm"));
  if (!phone)
    throw new RefusedError(
      "Give one phone number: npm run person:erase -w @sasha/assistant -- <phone> [--confirm]"
    );
  const checked = checkStart(process.env);
  if (!checked.ok) throw new RefusedError(refusal(checked.faults));
  const { config, business } = checked;
  const database = createDbClient(config.DATABASE_URL, {
    connectSeconds: config.DATABASE_CONNECT_TIMEOUT_SECONDS,
    querySeconds: config.DATABASE_QUERY_TIMEOUT_SECONDS,
  });
  try {
    const { team } = await inForce(database.db, config, business);
    if (team.memberByPhone(phone)) {
      throw new RefusedError(
        "This number belongs to a member of the team in the settings. Nothing was erased."
      );
    }
    const confirm = args.includes("--confirm");
    const { rows, matched, sameEnding } = await erasePerson(
      database.db,
      phone,
      { confirm }
    );
    console.log(confirm ? "Erased rows:" : "Rows that would be erased:");
    for (const { table, rows: count } of rows) {
      console.log(`- ${table}: ${count}`);
      if (confirm) continue;
      for (const found of matched) {
        if (found.table === table) console.log(`    ${found.phone}`);
      }
    }
    if (sameEnding.length > 0) {
      console.log("Same ending, different number, not erased:");
      for (const found of sameEnding) {
        console.log(`- ${found.table}: ${found.phone}`);
      }
      console.log(
        "If it is the same person, run the command again with that number."
      );
    }
    console.log("Kept: the list of numbers not to contact.");
    if (!confirm) {
      console.log(
        "Nothing was erased. To erase, run the same command with --confirm."
      );
    }
  } finally {
    await database.sql.end({ timeout: 2 });
  }
}

try {
  await main();
} catch (err) {
  // These name settings and tables, never a value.
  const ours =
    err instanceof RefusedError ||
    err instanceof BusinessConfigError ||
    err instanceof DatabaseError;
  console.error(ours ? err.message : safeError(err));
  process.exitCode = 1;
}
