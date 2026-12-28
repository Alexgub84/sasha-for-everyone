// Runs a command with TEST_DATABASE_URL set: the one given, or else a Postgres of
// the kit's own that is gone when the command ends.
//   node tests/kit/with-database.mjs <command> [arguments]
import { spawn } from "node:child_process";
import { startGuardian } from "./guardian.mjs";

const [command, ...args] = process.argv.slice(2);
const env = { ...process.env };
let guardian;
if (!env.TEST_DATABASE_URL) {
  guardian = startGuardian();
  env.TEST_DATABASE_URL = (await guardian.ask({ op: "postgres" })).url;
}
// npm is a script on Windows, which only a shell can start.
const shell = process.platform === "win32" && command === "npm";
const child = spawn(command, args, { env, stdio: "inherit", shell });
const code = await new Promise((resolve) => child.on("exit", resolve));
await guardian?.end();
process.exit(code ?? 1);
