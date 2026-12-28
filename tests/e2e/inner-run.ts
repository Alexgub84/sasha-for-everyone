/**
 * Starts a test run of its own, with a temporary folder of its own, for the
 * tests of interrupting. Not a test.
 */
import { spawn, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { remove as removeFolder } from "../kit/guardian.mjs";
import { guard, ROOT } from "../kit/programs.js";
import { waitFor } from "../kit/wait.js";

export const windows = process.platform === "win32";

export const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

export function run(extra: Record<string, string> = {}) {
  const folder = mkdtempSync(join(tmpdir(), "kit-run-"));
  const hang = join(folder, "hang.json");
  const env = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) => !/^VITEST|^TEST_DATABASE_URL$|^KIT_NEST$/.test(name)
    )
  );
  const child = spawn(
    process.execPath,
    [
      "node_modules/vitest/vitest.mjs",
      "run",
      "-c",
      "tests/vitest.config.ts",
      "tests/e2e/hang.test.ts",
    ],
    {
      cwd: ROOT,
      env: {
        ...env,
        TMPDIR: folder,
        TEMP: folder,
        TMP: folder,
        KIT_HANG_FILE: hang,
        ...extra,
      },
      stdio: "ignore",
      // A group of its own, so a signal can go to the run as a terminal sends it.
      detached: !windows,
    }
  );
  // Ends with this process, however this one ends. Alone on Windows: ending the
  // whole tree would take the inner run's own guardian, and leave its database.
  const pid = child.pid!;
  guard().send({ op: "watch", pid, alone: true });
  child.once("exit", () => guard().send({ op: "forget", pid }));
  const made = (): string[] =>
    readdirSync(folder).filter((name) => /^kit-/.test(name));
  const postgresPid = (): number | undefined => {
    for (const name of made()) {
      const file = join(folder, name, "data", "postmaster.pid");
      if (existsSync(file)) {
        return Number(readFileSync(file, "utf8").split("\n")[0]);
      }
    }
    return undefined;
  };
  const interrupt = (signal: NodeJS.Signals): void => {
    const toGroup = !windows && (signal === "SIGINT" || signal === "SIGHUP");
    process.kill(toGroup ? -child.pid! : child.pid!, signal);
  };
  // What is left is read when the wait has run out, not when it starts.
  const clean = (pids: number[]) =>
    waitFor(
      "the end of the interrupted run",
      () => made().length === 0 && !pids.some(alive),
      60_000
    ).catch((error: Error) => {
      throw new Error(
        `${error.message} Folders left: ${made().join(", ") || "none"}. Processes left: ${pids.filter(alive).join(", ") || "none"}.`
      );
    });
  const remove = (): void => {
    if (windows) spawnSync("taskkill", ["/pid", String(child.pid), "/t", "/f"]);
    removeFolder(folder);
  };
  return {
    pid,
    folder,
    hang,
    made,
    postgresPid,
    interrupt,
    clean,
    remove,
  };
}
