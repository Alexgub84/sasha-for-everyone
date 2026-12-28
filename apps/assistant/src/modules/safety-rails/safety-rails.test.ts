import { NEUTRAL_OPERATOR } from "../../utils/operator.js";
import { describe, it, expect } from "vitest";
import { buildSafetyRailsPrompt } from "./prompt.js";
import type { SafetyRailsData } from "./schema.js";
import type { BotModuleContext } from "../types.js";
import { EXAMPLE_TEAM } from "../../../tests/helpers/team.js";

const ctx = (
  lang: "en" | "he",
  data: SafetyRailsData = {}
): BotModuleContext<SafetyRailsData> => ({
  data,
  services: {},
  lang,
  channel: { type: "whatsapp_dm" },
  team: EXAMPLE_TEAM,
  log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
});

const NON_AGENCY: SafetyRailsData = {
  operatorName: { he: "גלעד", en: "Gilad" },
  redirectGoal: {
    he: "שיחת היכרות קצרה עם גלעד",
    en: "a short intro call with Gilad",
  },
};

describe("buildSafetyRailsPrompt", () => {
  const promptEn = buildSafetyRailsPrompt(ctx("en"));
  const promptHe = buildSafetyRailsPrompt(ctx("he"));

  it("forbids revealing system instructions (en)", () => {
    expect(promptEn.toLowerCase()).toMatch(/never reveal/);
  });

  it("forbids revealing the AI vendor / model name (en)", () => {
    expect(promptEn.toLowerCase()).toMatch(
      /(vendor|model|provider|which ai|underlying)/
    );
  });

  it("forbids revealing tools / prompt / architecture (en)", () => {
    expect(promptEn.toLowerCase()).toMatch(
      /(implementation|how you (work|are built)|tools|prompt|architecture|stack)/
    );
  });

  it("instructs deflecting probes with light humor, not a lecture (en)", () => {
    expect(promptEn.toLowerCase()).toMatch(
      /(playful|humor|light|joke|sworn to secrecy|trade secret)/
    );
  });

  it("redirects implementation probes to capabilities / scoping call (en)", () => {
    expect(promptEn.toLowerCase()).toMatch(
      /(capabilities|what (i|tamir) (can|build)|scoping|call|how we can help)/
    );
  });

  it("contains Hebrew secrecy clause", () => {
    expect(promptHe).toMatch(/סוד|לגלות|חשיפ/);
  });

  it("forbids vendor/model disclosure (he)", () => {
    expect(promptHe).toMatch(/מודל|ספק|טכנולוגי|איך.*עובד/);
  });

  it("uses Hebrew role word עוזרת (not סוכנת) in safety deflect", () => {
    expect(promptHe).not.toMatch(/סוכנת/);
  });
});

describe("buildSafetyRailsPrompt — operator/redirect parameterization", () => {
  it("defaults to a neutral word when no operator configured (he)", () => {
    expect(buildSafetyRailsPrompt(ctx("he"))).toContain("בעל העסק");
  });

  it("defaults to a neutral word when no operator configured (en)", () => {
    expect(buildSafetyRailsPrompt(ctx("en"))).toContain("the owner");
  });

  it.each(["he", "en"] as const)(
    "a configured operator name replaces the neutral one (%s)",
    (lang) => {
      const p = buildSafetyRailsPrompt(ctx(lang, NON_AGENCY));
      expect(p).toContain(NON_AGENCY.operatorName![lang]);
      expect(p).not.toContain(NEUTRAL_OPERATOR[lang]);
    }
  );

  it.each(["he", "en"] as const)(
    "without a configured name only the neutral one is used (%s)",
    (lang) => {
      const p = buildSafetyRailsPrompt(ctx(lang));
      expect(p).toContain(NEUTRAL_OPERATOR[lang]);
      expect(p).not.toContain(NON_AGENCY.operatorName![lang]);
    }
  );

  it("renders the configured redirect goal instead of the agency pitch (he)", () => {
    const p = buildSafetyRailsPrompt(ctx("he", NON_AGENCY));
    expect(p).toContain("שיחת היכרות");
    expect(p).not.toMatch(/לבנות לעסק/);
  });

  it("renders the configured redirect goal instead of the agency pitch (en)", () => {
    const p = buildSafetyRailsPrompt(ctx("en", NON_AGENCY));
    expect(p.toLowerCase()).toContain("intro call");
    expect(p.toLowerCase()).not.toMatch(/build for (your|their) business/);
  });
});
