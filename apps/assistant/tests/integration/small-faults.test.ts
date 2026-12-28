/** A settings error said once, one line per message, and `stop?`. */
import { expect, it } from "vitest";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { optOutCommand } from "../../src/services/opt-out.js";

it("a settings error is printed once", () => {
  const app = fileURLToPath(new URL("../..", import.meta.url));
  const run = spawnSync(process.execPath, ["--import", "tsx", "src/index.ts"], {
    cwd: app,
    env: { PATH: process.env["PATH"], PORT: "abc" },
    encoding: "utf8",
    timeout: 30_000,
  });
  expect(run.status).toBe(1);
  const said = run.stdout + run.stderr;
  expect(said.match(/Some settings are wrong/g)).toHaveLength(1);
}, 40_000);

it.each(["stop?", "Stop writing to me?", "להסיר?", "stop؟"])(
  "%s is a question, not a wish",
  (text) => expect(optOutCommand(text)).toBeNull()
);

it("a request to start again may end with a question mark", () => {
  expect(optOutCommand("אפשר לשלוח לי שוב הודעות?")).toBe("resume");
});
