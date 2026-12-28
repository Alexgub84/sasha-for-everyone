import { describe, it, expect } from "vitest";
import { resolveBusinessForRuntime } from "./resolve.js";
import type { ResolvedBusinessConfig } from "./types.js";

function business(
  modules: Record<string, unknown>,
  event?: ResolvedBusinessConfig["event"]
): ResolvedBusinessConfig {
  return {
    id: "test",
    displayName: { en: "Test", he: "בדיקה" },
    defaultLang: "en",
    brandVoice: "neutral",
    enabledModules: new Map(Object.entries(modules)),
    ...(event ? { event } : {}),
  };
}

const PERSONA = {
  operator: { en: "Tamir", he: "תמיר" },
  operatorGender: "masculine",
};

describe("resolveBusinessForRuntime", () => {
  it("hands the operator to the safety rules even when the settings have no block for them", () => {
    const out = resolveBusinessForRuntime(
      business({ "persona-identity": PERSONA })
    );
    expect(out.enabledModules.get("safety-rails")).toEqual({
      operatorName: PERSONA.operator,
      operatorGender: "masculine",
    });
    expect(out.enabledModules.has("persona-rules")).toBe(false);
  });

  it("keeps a module's own value", () => {
    const own = { en: "Noga", he: "נוגה" };
    const out = resolveBusinessForRuntime(
      business({
        "persona-identity": PERSONA,
        "persona-rules": { operatorName: own },
      })
    );
    expect(out.enabledModules.get("persona-rules")).toMatchObject({
      operatorName: own,
    });
  });

  it("names the event for customer memory from the event settings", () => {
    const title = { en: "pruning day", he: "יום גיזום" };
    const out = resolveBusinessForRuntime(
      business({ "customer-memory": {} }, { title })
    );
    expect(out.enabledModules.get("customer-memory")).toMatchObject({
      eventName: title,
    });
  });

  it("refuses a module name that does not exist", () => {
    expect(() =>
      resolveBusinessForRuntime(
        business({ "persona-identity": PERSONA, "persona-rule": {} })
      )
    ).toThrow(/modules\.persona-rule.*no module of this name.*persona-rules/s);
  });

  it("does not change the settings it was given", () => {
    const input = business({ "persona-identity": PERSONA });
    resolveBusinessForRuntime(input);
    expect(input.enabledModules.has("safety-rails")).toBe(false);
  });
});
