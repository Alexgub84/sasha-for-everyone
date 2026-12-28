import { describe, it, expect } from "vitest";
import { validateInstanceSymmetry, type BotInstance } from "./types.js";
import { createInMemoryLifecycleEmitter } from "../services/lifecycle-events/in-memory.js";
import { ALL_MODULES } from "../modules/index.js";

function instance(enabled: string[]): BotInstance {
  const log = { debug() {}, info() {}, warn() {}, error() {} };
  return {
    id: "main",
    business: {
      id: "test",
      displayName: { en: "Test", he: "בדיקה" },
      defaultLang: "en",
      brandVoice: "neutral",
      enabledModules: new Map(enabled.map((id) => [id, {}])),
    },
    modules: ALL_MODULES,
    lifecycleEmitter: createInMemoryLifecycleEmitter({ log }),
    sessionKeyPrefix: "main",
  };
}

describe("validateInstanceSymmetry", () => {
  it("accepts settings whose modules the channel has", () => {
    expect(() =>
      validateInstanceSymmetry(instance(["persona-rules"]))
    ).not.toThrow();
  });

  it("names every module the settings switch on and the channel lacks", () => {
    expect(() =>
      validateInstanceSymmetry(instance(["no-such", "other-one"]))
    ).toThrow(/no-such, other-one/);
  });

  it("does not ask for a module that is wired some other way", () => {
    expect(() =>
      validateInstanceSymmetry(instance(["no-such"]), new Set(["no-such"]))
    ).not.toThrow();
  });
});
