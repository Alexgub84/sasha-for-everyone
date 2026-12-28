/** Not tests of their own: cleanup.test.ts runs them and kills the runner. */
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { it } from "vitest";
import { startSystem } from "../kit/system.js";
import { waitFor } from "../kit/wait.js";
import { run } from "./inner-run.js";

const file = process.env["KIT_HANG_FILE"];

it.runIf(file)("starts a program that hangs, and waits", async () => {
  const system = await startSystem({
    programs: [{ name: "stays", entry: "tests/programs/stays.mjs" }],
  });
  await fetch(`${system.url()}/spin`);
  writeFileSync(file!, JSON.stringify(system.pids));
  await new Promise(() => {});
});

// For a run that is itself interrupted while it waits for a run it started.
it.runIf(process.env["KIT_NEST"])(
  "starts a run of its own, and waits",
  async () => {
    const inner = run();
    const ready = await waitFor(
      "the inner run to be ready",
      () => existsSync(inner.hang) && readFileSync(inner.hang, "utf8"),
      90_000
    );
    writeFileSync(
      join(process.env["TMPDIR"] ?? process.env["TEMP"]!, "nest.json"),
      JSON.stringify({
        folder: inner.folder,
        pids: [
          inner.pid,
          inner.postgresPid(),
          ...(JSON.parse(ready as string) as number[]),
        ],
      })
    );
    await new Promise(() => {});
  }
);
