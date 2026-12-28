/** An error can quote a message, a number or a password: none is logged whole. */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { safeError } from "./utils/safe-error.js";

const SRC = fileURLToPath(new URL(".", import.meta.url));
const RAW =
  /log\??\.(?:debug|info|warn|error)\??\.?\(\s*\{[^{}]*?(?:(?<=[{,]\s*)(?:err|error|e)\s*(?=[,}])|:\s*(?:err|error|e|String\(err\)|err\.message)\s*(?=[,}]))/g;

const files = readdirSync(SRC, { recursive: true, encoding: "utf8" }).filter(
  (f) => f.endsWith(".ts") && !f.endsWith(".test.ts")
);

describe("errors in the log", () => {
  it("are never passed on as they are", () => {
    const found = files.filter((f) => readFileSync(SRC + f, "utf8").match(RAW));
    expect(found).toEqual([]);
  });

  it("the search finds each way of writing one", () => {
    for (const line of [
      'log.warn({ err }, "x")',
      'log.error({ err: new Error("y"), a }, "x")'.replace(
        'new Error("y")',
        "err"
      ),
      'deps.log?.warn({ id, error: err.message }, "x")',
      'log.warn(\n  { err, moduleId: m.id },\n  "x")',
    ]) {
      expect(line.match(RAW), line).not.toBeNull();
    }
    expect('log.warn({ error: result.error }, "x")'.match(RAW)).toBeNull();
  });

  it("keep a name and a code, and no words of others", () => {
    const err = Object.assign(new TypeError("972500000021 said hello"), {
      code: "E1",
    });
    expect(safeError(err)).toEqual({ name: "TypeError", code: "E1" });
    expect(safeError("a string")).toEqual({ name: "unknown" });
  });
});
