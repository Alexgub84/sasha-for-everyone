/** Every wrong setting is said at once, not one start at a time. */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { parse as parseYaml, stringify as toYaml } from "yaml";
import { BusinessConfigError, parseBusinessConfig } from "./loader.js";

type Settings = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const BASE = readFileSync(
  fileURLToPath(new URL("../../../examples/garden-care.yaml", import.meta.url)),
  "utf8"
);

function refusal(change: (s: Settings) => void): BusinessConfigError {
  const settings = parseYaml(BASE) as Settings;
  change(settings);
  try {
    parseBusinessConfig(toYaml(settings), "file business.yaml");
  } catch (err) {
    return err as BusinessConfigError;
  }
  throw new Error("accepted");
}

const fields = (err: BusinessConfigError): string[] =>
  err.faults.map((line) => line.split(":")[0]!);

describe("a settings file with several faults", () => {
  it("also gets the checks that compare settings with each other", () => {
    const err = refusal((s) => {
      delete s.id;
      s.timezone = 5;
      s.supportedLangs = ["en"];
      s.defaultLang = "he";
      s.team.push({ ...s.team[0] });
    });
    expect(fields(err)).toEqual(
      expect.arrayContaining(["id", "timezone", "defaultLang"])
    );
    expect(err.message).toContain("is already used by team[0]");
    for (const line of err.faults) expect(line).toContain("Example: ");
  });

  it("says once that a list is not a list", () => {
    expect(fields(refusal((s) => void (s.team = "me")))).toEqual(["team"]);
  });

  it.each([
    ["no settings at all", "just a sentence"],
    ["a team of nothing", "team: [null, 5]"],
  ])("does not break on %s", (_, text) => {
    expect(() => parseBusinessConfig(text, "x")).toThrow(BusinessConfigError);
  });

  it("hands over the module blocks, so they can be checked too", () => {
    const err = refusal((s) => {
      delete s.id;
      s.modules["no-such"] = {};
    });
    expect(Object.keys(err.modules ?? {})).toContain("no-such");
  });
});
