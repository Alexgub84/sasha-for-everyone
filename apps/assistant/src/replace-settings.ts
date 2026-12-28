/**
 * `npm run settings:replace`: replaces the settings saved in the database with
 * those of the settings file. Without `--confirm` it only lists what differs.
 */
import { BusinessConfigError } from "@sasha/business-config";
import { SettingsChangedError } from "@sasha/db/business-settings";
import { createDbClient } from "@sasha/db/client";
import { DatabaseError } from "@sasha/db/errors";
import { requireNode } from "@sasha/db/require-node";
import { checkStart } from "./check-start.js";
import { refusal } from "./config.js";
import {
  NotMigratedError,
  replaceSettings,
} from "./services/settings-store.js";
import { safeError } from "./utils/safe-error.js";

requireNode();

try {
  const checked = checkStart(process.env);
  if (!checked.ok) {
    console.error(refusal(checked.faults));
    process.exitCode = 1;
  } else {
    const { config, business } = checked;
    const database = createDbClient(config.DATABASE_URL, {
      connectSeconds: config.DATABASE_CONNECT_TIMEOUT_SECONDS,
      querySeconds: config.DATABASE_QUERY_TIMEOUT_SECONDS,
    });
    try {
      await replaceSettings({
        db: database.db,
        config,
        business,
        confirm: process.argv.includes("--confirm"),
        print: (line) => console.log(line),
      });
    } finally {
      await database.sql.end({ timeout: 2 });
    }
  }
} catch (err) {
  // These name settings and versions, never a value.
  const ours =
    err instanceof NotMigratedError ||
    err instanceof BusinessConfigError ||
    err instanceof SettingsChangedError ||
    err instanceof DatabaseError;
  console.error(ours ? err.message : safeError(err));
  process.exitCode = 1;
}
