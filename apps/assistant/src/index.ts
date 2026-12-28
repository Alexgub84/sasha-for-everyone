import { BusinessConfigError } from "@sasha/business-config";
import { createDbClient } from "@sasha/db/client";
import { requireNode } from "@sasha/db/require-node";
import { buildApp } from "./app.js";
import { checkEnvironment, checkStart } from "./check-start.js";
import { refusal } from "./config.js";
import { safeError } from "./utils/safe-error.js";

requireNode();

// A failure nothing caught, a dropped promise too. Node would print the whole
// error, and one from a module's code can quote a customer.
process.on("uncaughtException", (err) => {
  console.error("unhandled failure", safeError(err));
  process.exit(1);
});

try {
  /** The settings file, read only when the database has no settings. */
  const fromFile = () => {
    const checked = checkStart(process.env);
    if (!checked.ok) {
      throw new BusinessConfigError(refusal(checked.faults), checked.faults);
    }
    return checked.business;
  };
  const { config, faults } = checkEnvironment(process.env);
  // Nothing can be started: say the file's faults in the same breath.
  if (faults.length > 0) fromFile();
  const database = createDbClient(config.DATABASE_URL, {
    connectSeconds: config.DATABASE_CONNECT_TIMEOUT_SECONDS,
    querySeconds: config.DATABASE_QUERY_TIMEOUT_SECONDS,
  });
  const app = await buildApp({ config, business: fromFile, database });
  await app.listen({ port: config.PORT, host: config.HOST });
} catch (err) {
  // Start-up errors name a setting or a field, never a value.
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
}
