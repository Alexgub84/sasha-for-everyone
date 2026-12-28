/**
 * `npm run check:settings`: the checks of the start, and nothing started. No
 * port is opened and nothing is contacted, the database neither.
 */
import { requireNode } from "@sasha/db/require-node";
import { checkStart } from "./check-start.js";
import { safeError } from "./utils/safe-error.js";

requireNode();

try {
  const checked = checkStart(process.env);
  if (checked.ok) {
    console.log(
      "The settings are right: the assistant can start with them (the database was not contacted, so settings already saved in it were not checked)."
    );
  } else {
    for (const line of checked.faults) console.log(`- ${line}`);
    process.exitCode = 1;
  }
} catch (err) {
  console.error("the check itself failed", safeError(err));
  process.exitCode = 1;
}
