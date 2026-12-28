/** The file as an object, and reading a saved one that has extra fields. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { parseBusinessConfig } from "./loader.js";

const EXAMPLE = readFileSync(
  new URL("../../../examples/garden-care.yaml", import.meta.url),
  "utf8"
);
const written = parseBusinessConfig(EXAMPLE, "test").document;

const withExtra = JSON.stringify({
  ...written,
  droppedSetting: 1,
  channel: { ...(written["channel"] as object), "972500000077": 2 },
});

describe("the document of a business", () => {
  it("is the file as an object, and reads back the same", () => {
    const again = parseBusinessConfig(JSON.stringify(written), "test");
    expect(again.document).toEqual(written);
    expect(again.displayName).toEqual(
      parseBusinessConfig(EXAMPLE, "test").displayName
    );
  });

  it("is refused for a field nobody knows", () => {
    expect(() => parseBusinessConfig(withExtra, "test")).toThrow(
      /droppedSetting/
    );
  });

  it("is read without it when the caller collects what was ignored", () => {
    const ignored: string[] = [];
    const business = parseBusinessConfig(withExtra, "test", ignored);
    expect(business.id).toBe(written["id"]);
    expect(ignored.sort()).toEqual(["channel.(not shown)", "droppedSetting"]);
  });

  it("is still refused for a wrong value", () => {
    const wrong = JSON.stringify({ ...written, dropped: 1, timezone: "x" });
    expect(() => parseBusinessConfig(wrong, "test", [])).toThrow(/timezone/);
  });
});
