/** Unit: one function, nothing around it. */
import { readFileSync } from "node:fs";
import { parseBusinessConfig } from "@sasha/business-config";
import { expect, it } from "vitest";

const salon = readFileSync(
  new URL("../../examples/nail-salon.yaml", import.meta.url),
  "utf8"
);

it("refuses an unknown language and names the setting", () => {
  const wrong = salon.replace("defaultLang: en", "defaultLang: xx");

  expect(() => parseBusinessConfig(wrong, "test")).toThrow(/defaultLang/);
});
