import { describe, it, expect } from "vitest";
import { coreIdentitySchema } from "./schema.js";
import { buildCoreIdentityPrompt } from "./prompt.js";
import type { BotModuleContext } from "../types.js";
import type { CoreIdentityData } from "./schema.js";
import { EXAMPLE_TEAM } from "../../../tests/helpers/team.js";

const makeCtx = (
  overrides: Partial<CoreIdentityData> = {},
  lang: "en" | "he" = "en"
): BotModuleContext<CoreIdentityData> => ({
  data: coreIdentitySchema.parse({
    displayName: { en: "Green Gate", he: "שער ירוק" },
    defaultLang: "he",
    brandVoice: "warm-casual",
    ...overrides,
  }),
  services: {},
  lang,
  channel: { type: "whatsapp_dm" },
  team: EXAMPLE_TEAM,
  log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
});

describe("coreIdentitySchema", () => {
  it("parses valid config", () => {
    const result = coreIdentitySchema.parse({
      displayName: { en: "My Shop", he: "החנות שלי" },
      brandVoice: "formal",
    });
    expect(result.defaultLang).toBe("en");
    expect(result.displayName.en).toBe("My Shop");
  });

  it("rejects missing displayName", () => {
    expect(() => coreIdentitySchema.parse({})).toThrow();
  });
});

describe("buildCoreIdentityPrompt", () => {
  it("EN snapshot", () => {
    const fragment = buildCoreIdentityPrompt(makeCtx({}, "en"));
    expect(fragment).toContain("Green Gate");
    expect(fragment).toContain("English");
    expect(fragment).toContain("warm-casual");
  });

  it('wraps external data values in <data field="..."> tags', () => {
    const fragment = buildCoreIdentityPrompt(
      makeCtx({ description: { en: "Test desc" } }, "en")
    );
    expect(fragment).toContain('<data field="displayName">Green Gate</data>');
    expect(fragment).toContain('<data field="brandVoice">"warm-casual"</data>');
    expect(fragment).toContain('<data field="description">"Test desc"</data>');
  });

  it("HE snapshot", () => {
    const fragment = buildCoreIdentityPrompt(makeCtx({}, "he"));
    expect(fragment).toContain("שער ירוק");
    expect(fragment).toContain("עונים בעברית");
  });

  it("includes Hebrew description when lang=he and description present", () => {
    const fragment = buildCoreIdentityPrompt(
      makeCtx(
        {
          description: {
            he: "שער ירוק, טיפוח גינות לבתים פרטיים ולוועדי בתים.",
            en: "Green Gate, garden care for homes and building committees.",
          },
        },
        "he"
      )
    );
    expect(fragment).toContain("שער ירוק");
    expect(fragment).toContain("טיפוח גינות");
  });

  it("includes English description when lang=en and description present", () => {
    const fragment = buildCoreIdentityPrompt(
      makeCtx(
        {
          description: {
            en: "Green Gate, garden care for homes and building committees.",
          },
        },
        "en"
      )
    );
    expect(fragment).toContain("Green Gate");
    expect(fragment).toContain("garden care for homes");
  });

  it("omits description section when description absent", () => {
    const fragment = buildCoreIdentityPrompt(makeCtx({}, "he"));
    expect(fragment).not.toContain("About this business");
  });
});

describe("coreIdentitySchema description field", () => {
  it("accepts optional description", () => {
    const result = coreIdentitySchema.parse({
      displayName: { en: "My Shop", he: "החנות שלי" },
      description: { he: "תיאור", en: "Description" },
    });
    expect(result.description?.he).toBe("תיאור");
    expect(result.description?.en).toBe("Description");
  });

  it("parses without description", () => {
    const result = coreIdentitySchema.parse({
      displayName: { en: "My Shop", he: "החנות שלי" },
    });
    expect(result.description).toBeUndefined();
  });
});
