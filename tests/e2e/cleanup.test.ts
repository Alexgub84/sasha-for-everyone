/** A run that is interrupted leaves no process and no folder behind. */
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, readdirSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { startGuardian } from "../kit/guardian.mjs";
import { ROOT } from "../kit/programs.js";
import { waitFor } from "../kit/wait.js";
import { alive, run, windows } from "./inner-run.js";

const signals: NodeJS.Signals[] = windows
  ? ["SIGKILL"]
  : ["SIGINT", "SIGTERM", "SIGHUP", "SIGKILL"];

describe("a folder that is still in use when the run ends", () => {
  // As a database's processes are, for a moment after it was told to stop.
  it("is removed once it is free", async () => {
    const folder = mkdtempSync(join(tmpdir(), "kit-held-"));
    const holder = spawn(
      process.execPath,
      ["-e", "console.log('here'); setTimeout(() => {}, 2000)"],
      { cwd: folder, stdio: ["ignore", "pipe", "ignore"] }
    );
    await once(holder.stdout, "data");
    const guardian = startGuardian();
    guardian.send({ op: "remove", path: folder });

    await guardian.end();

    expect(existsSync(folder)).toBe(false);
  });
});

describe("an interrupted run leaves nothing behind", () => {
  it.each(signals)("after %s while a program hangs", async (signal) => {
    const running = run();
    const ready = await waitFor(
      "the inner run to be ready",
      () => existsSync(running.hang) && readFileSync(running.hang, "utf8"),
      90_000
    );
    const pids = JSON.parse(ready as string) as number[];
    const database = running.postgresPid()!;

    running.interrupt(signal);
    await running.clean([...pids, database]);

    expect(running.made()).toEqual([]);
    running.remove();
  });

  it.each(signals)("after %s while the database starts", async (signal) => {
    const running = run();
    await waitFor(
      "the database folder to appear",
      () => running.made().some((name) => name.startsWith("kit-postgres-")),
      90_000
    );

    running.interrupt(signal);
    await running.clean([]);
    const late = running.postgresPid();

    expect(late).toBeUndefined();
    running.remove();
  });
});

describe("a run started by an interrupted run", () => {
  it.each(signals)("ends with it, after %s", async (signal) => {
    const middle = run({ KIT_HANG_FILE: "", KIT_NEST: "1" });
    const nest = join(middle.folder, "nest.json");
    const inner = JSON.parse(
      (await waitFor(
        "the run inside the run to be ready",
        () => existsSync(nest) && readFileSync(nest, "utf8"),
        100_000
      )) as string
    ) as { folder: string; pids: number[] };

    middle.interrupt(signal);

    await waitFor(
      `the end of ${inner.pids.join(", ")} and of what they made`,
      () =>
        !inner.pids.some(alive) &&
        readdirSync(inner.folder).every((name) => !/^kit-/.test(name)),
      15_000
    );
    // Its own database ends a moment later; Windows refuses to remove it before.
    await waitFor(
      "the end of the database of the interrupted run",
      () => !middle.made().some((name) => name.startsWith("kit-postgres-")),
      60_000
    );
    middle.remove();
  });
});

describe("npm test without a database of one's own", () => {
  it("gets the kit's Postgres for the command it runs", async () => {
    const env = { ...process.env };
    delete env["TEST_DATABASE_URL"];
    const script = `import("postgres").then(async ({default: pg}) => {
      const sql = pg(process.env.TEST_DATABASE_URL);
      console.log((await sql\`select 'connected' as c\`)[0].c);
      await sql.end(); process.exit(7);
    })`;
    const run = spawnSync(
      process.execPath,
      ["tests/kit/with-database.mjs", process.execPath, "-e", script],
      { cwd: ROOT, env, encoding: "utf8", timeout: 100_000 }
    );

    expect(run.stdout).toContain("connected");
    expect(run.status).toBe(7);
  });
});
