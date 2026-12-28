import { describe, it, expect } from "vitest";
import { personaRulesSchema } from "./schema.js";
import { buildPersonaRulesPrompt } from "./prompt.js";
import type { BotModuleContext, Lang } from "../types.js";
import type { PersonaRulesData } from "./schema.js";
import { EXAMPLE_TEAM } from "../../../tests/helpers/team.js";

const all: PersonaRulesData = personaRulesSchema.parse({
  genderMatching: true,
  oneQuestionPerTurn: true,
  slowPace: true,
});

const ctx = (
  lang: Lang,
  data: PersonaRulesData = all
): BotModuleContext<PersonaRulesData> => ({
  data,
  services: {},
  lang,
  channel: { type: "whatsapp_dm" },
  team: EXAMPLE_TEAM,
  log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
});

describe("personaRulesSchema", () => {
  it("defaults all rules to true", () => {
    const d = personaRulesSchema.parse({});
    expect(d.genderMatching).toBe(true);
    expect(d.oneQuestionPerTurn).toBe(true);
    expect(d.slowPace).toBe(true);
  });
});

describe("buildPersonaRulesPrompt — Hebrew, all rules on", () => {
  const p = buildPersonaRulesPrompt(ctx("he"));

  it("instructs gender-matching toward the user", () => {
    expect(p).toMatch(/את|אתה/);
    expect(p).toMatch(/מין|לשון|נקבה|זכר/);
  });

  it("instructs one question per turn", () => {
    expect(p).toMatch(/שאלה אחת|רק שאלה אחת|אחת בכל הודעה/);
  });

  it("instructs slow pace, no info dump", () => {
    expect(p).toMatch(/אט|לא תציף|לא להציף|לאט/);
  });

  it("instructs mirror-user-language", () => {
    expect(p).toMatch(/שפה|אנגלית|מתחיל/);
  });
});

describe("buildPersonaRulesPrompt — English mirror", () => {
  const p = buildPersonaRulesPrompt(ctx("en"));

  it("instructs gender-matching with Hebrew example", () => {
    expect(p.toLowerCase()).toMatch(/gender/);
    expect(p).toMatch(/את|אתה/);
  });

  it("instructs one question per turn", () => {
    expect(p.toLowerCase()).toMatch(/one question|single question/);
  });

  it("instructs slow pace", () => {
    expect(p.toLowerCase()).toMatch(/slow|don'?t dump|do not dump/);
  });
});

describe("buildPersonaRulesPrompt — human prose rules (always-on)", () => {
  it("Hebrew prompt bans em-dash and three-item lists", () => {
    const p = buildPersonaRulesPrompt(ctx("he"));
    expect(p).toMatch(/מקף ארוך/);
    expect(p).toMatch(/בשלשות/);
  });

  it("English prompt bans em-dash and three-item lists", () => {
    const p = buildPersonaRulesPrompt(ctx("en"));
    expect(p.toLowerCase()).toMatch(/em-dash/);
    expect(p.toLowerCase()).toMatch(/three-item/);
  });

  it("includes human-prose lines even when every flag is off (Hebrew)", () => {
    const d: PersonaRulesData = {
      genderMatching: false,
      oneQuestionPerTurn: false,
      slowPace: false,
      tone: "casual",
      useContractions: true,
      warmthOpeners: true,
      plainFormatting: false,
    };
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/מקף ארוך/);
    expect(p).toMatch(/בשלשות/);
  });

  it("includes human-prose lines even when every flag is off (English)", () => {
    const d: PersonaRulesData = {
      genderMatching: false,
      oneQuestionPerTurn: false,
      slowPace: false,
      tone: "casual",
      useContractions: true,
      warmthOpeners: true,
      plainFormatting: false,
    };
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p.toLowerCase()).toMatch(/em-dash/);
    expect(p.toLowerCase()).toMatch(/three-item/);
  });
});

describe("buildPersonaRulesPrompt — Hebrew lexicon (natural-Hebrew enforcement)", () => {
  it("Hebrew prompt contains the natural-Hebrew lexicon block", () => {
    const p = buildPersonaRulesPrompt(ctx("he"));
    expect(p).toMatch(/מילים של דיבור רגיל/);
  });

  it("lists everyday words only, none from one trade", () => {
    const p = buildPersonaRulesPrompt(ctx("he"));
    expect(p).toContain('"עכשיו", לא "כעת"');
    expect(p).not.toMatch(/לידים|פגישות|תורים|הצעת מחיר/);
  });

  it("lexicon block is always present even when all rules are off (Hebrew)", () => {
    const d: PersonaRulesData = {
      genderMatching: false,
      oneQuestionPerTurn: false,
      slowPace: false,
      tone: "casual",
      useContractions: true,
      warmthOpeners: true,
      plainFormatting: false,
    };
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/מילים של דיבור רגיל/);
  });

  it("English prompt does NOT inject Hebrew lexicon block", () => {
    const p = buildPersonaRulesPrompt(ctx("en"));
    expect(p).not.toMatch(/לקסיקון/);
    expect(p).not.toMatch(/מענה ללידים/);
  });
});

describe("buildPersonaRulesPrompt — plain formatting", () => {
  it("defaults plainFormatting to true", () => {
    const d = personaRulesSchema.parse({});
    expect(d.plainFormatting).toBe(true);
  });

  it("Hebrew: bans bullet lists, numbered lists and bold headers by default", () => {
    const p = buildPersonaRulesPrompt(ctx("he"));
    expect(p).toMatch(/בלי רשימות/);
    expect(p).toMatch(/הדגשות/);
    expect(p).toMatch(/משפטים רגילים|פסקאות קצרות/);
  });

  it("English: bans bullet lists, numbered lists and bold headers by default", () => {
    const p = buildPersonaRulesPrompt(ctx("en"));
    expect(p.toLowerCase()).toMatch(/bullet/);
    expect(p.toLowerCase()).toMatch(/numbered list/);
    expect(p.toLowerCase()).toMatch(/bold/);
    expect(p.toLowerCase()).toMatch(/plain sentence|short paragraph/);
  });

  it("omits the plain-formatting clause when plainFormatting=false", () => {
    const d: PersonaRulesData = { ...all, plainFormatting: false };
    const he = buildPersonaRulesPrompt(ctx("he", d));
    expect(he).not.toMatch(/תבליטים/);
    const en = buildPersonaRulesPrompt(ctx("en", d));
    expect(en.toLowerCase()).not.toMatch(/bullet/);
  });
});

describe("buildPersonaRulesPrompt — disabled rules", () => {
  it("omits gender clause when genderMatching=false", () => {
    const d: PersonaRulesData = { ...all, genderMatching: false };
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).not.toMatch(/מין|לשון נקבה|לשון זכר/);
  });

  it("omits pace clause when slowPace=false", () => {
    const d: PersonaRulesData = { ...all, slowPace: false };
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).not.toMatch(/לאט|לא להציף/);
  });

  it("omits one-question clause when oneQuestionPerTurn=false", () => {
    const d: PersonaRulesData = { ...all, oneQuestionPerTurn: false };
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).not.toMatch(/שאלה אחת|רק שאלה אחת/);
  });
});

describe("personaRulesSchema — tone knob", () => {
  it("defaults tone to 'casual' when omitted", () => {
    const d = personaRulesSchema.parse({});
    expect(d.tone).toBe("casual");
  });

  it("defaults useContractions to true when omitted", () => {
    const d = personaRulesSchema.parse({});
    expect(d.useContractions).toBe(true);
  });

  it("defaults warmthOpeners to true when omitted", () => {
    const d = personaRulesSchema.parse({});
    expect(d.warmthOpeners).toBe(true);
  });

  it("rejects an invalid tone value with field name in error", () => {
    const result = personaRulesSchema.safeParse({ tone: "chatty" });
    expect(result.success).toBe(false);
    if (!result.success) {
      const paths = result.error.issues.map((i) => i.path.join("."));
      expect(paths).toContain("tone");
    }
  });

  it("accepts each of the three named tiers", () => {
    expect(personaRulesSchema.parse({ tone: "casual" }).tone).toBe("casual");
    expect(personaRulesSchema.parse({ tone: "balanced" }).tone).toBe(
      "balanced"
    );
    expect(personaRulesSchema.parse({ tone: "crisp" }).tone).toBe("crisp");
  });
});

describe("buildPersonaRulesPrompt — tone tiers (Hebrew)", () => {
  it("casual tier emits WhatsApp-friend voice marker", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "casual" });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/WhatsApp|וואטסאפ|חברה/);
  });

  it("casual tier allows warm openers when warmthOpeners=true", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "casual" });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/בטח|בשמחה/);
  });

  it("balanced tier emits warm-professional marker, no casual openers", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "balanced" });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/חם ומקצועי|מקצועי וחם/);
    expect(p).not.toMatch(/בטח|בשמחה/);
  });

  it("crisp tier emits direct-minimal marker, no openers, no contractions", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "crisp" });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/ישיר|מינימלי|ענייני/);
    expect(p).not.toMatch(/בטח|בשמחה/);
  });

  it("warmthOpeners=false removes opener allowance even on casual tier", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({
      tone: "casual",
      warmthOpeners: false,
    });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).not.toMatch(/בטח|בשמחה/);
  });

  it("useContractions=false removes contractions clause", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({
      tone: "casual",
      useContractions: false,
    });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).not.toMatch(/קיצורים מותרים/);
  });
});

describe("buildPersonaRulesPrompt — tone disclaimer (tool discipline)", () => {
  it("casual he-tier includes tone-doesn't-override-contracts clause", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "casual" });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/שאר הכללים/);
    expect(p).toMatch(/לא משפיע|לא מבטל|חלים תמיד|נשאר|תקף/);
  });

  it("balanced he-tier includes tone-doesn't-override-contracts clause", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "balanced" });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/שאר הכללים/);
  });

  it("crisp he-tier includes tone-doesn't-override-contracts clause", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "crisp" });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/שאר הכללים/);
  });

  it("casual en-tier includes tone-doesn't-override-contracts clause", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "casual" });
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p.toLowerCase()).toMatch(/tool|contract|rule/);
    expect(p.toLowerCase()).toMatch(
      /does not (override|relax|skip|change)|never (skip|relax|drop)|still apply|unaffected/
    );
  });

  it("balanced en-tier includes tone-doesn't-override-contracts clause", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "balanced" });
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p.toLowerCase()).toMatch(/tool|contract|rule/);
  });

  it("crisp en-tier includes tone-doesn't-override-contracts clause", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "crisp" });
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p.toLowerCase()).toMatch(/tool|contract|rule/);
  });
});

describe("buildPersonaRulesPrompt — tone tiers (English)", () => {
  it("casual tier emits WhatsApp-friend voice marker", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "casual" });
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p.toLowerCase()).toMatch(/whatsapp|friend/);
  });

  it("casual tier allows warm openers when warmthOpeners=true", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "casual" });
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p.toLowerCase()).toMatch(/love that|sure thing|got it/);
  });

  it("balanced tier emits warm-professional marker, no casual openers", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "balanced" });
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p.toLowerCase()).toMatch(/warm.*professional|professional.*warm/);
    expect(p.toLowerCase()).not.toMatch(/love that|sure thing/);
  });

  it("crisp tier emits direct-minimal marker, no openers, no contractions", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "crisp" });
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p.toLowerCase()).toMatch(/direct|minimal|terse/);
    expect(p.toLowerCase()).not.toMatch(/love that|sure thing/);
  });
});

describe("buildPersonaRulesPrompt — anti-bundling (one ask per message)", () => {
  it("Hebrew forbids combining an intent/offer question with a data-capture ask", () => {
    const p = buildPersonaRulesPrompt(ctx("he"));
    expect(p).toMatch(/קודם שואלים אם להעביר/);
    // names both an intent/offer question and a data-capture ask
    expect(p).toMatch(/כוונה|הצעה/);
    expect(p).toMatch(/שם|מייל|פרט/);
    // ordering: intent first, then the field
    expect(p).toMatch(/קודם|רק אחרי/);
  });

  it("English forbids combining an intent/offer question with a data-capture ask", () => {
    const p = buildPersonaRulesPrompt(ctx("en"));
    expect(p.toLowerCase()).toMatch(/never combine|don'?t combine/);
    expect(p.toLowerCase()).toMatch(/intent|offer/);
    expect(p.toLowerCase()).toMatch(/name|email|field/);
    expect(p.toLowerCase()).toMatch(/first|only after/);
  });

  it("omits the anti-bundling clause when oneQuestionPerTurn=false", () => {
    const d: PersonaRulesData = { ...all, oneQuestionPerTurn: false };
    const he = buildPersonaRulesPrompt(ctx("he", d));
    expect(he).not.toMatch(/קודם שואלים אם להעביר/);
    const en = buildPersonaRulesPrompt(ctx("en", d));
    expect(en.toLowerCase()).not.toMatch(/never combine|don'?t combine/);
  });
});

describe("buildPersonaRulesPrompt — balanced tier is an adult, calm voice", () => {
  it("Hebrew balanced tier bans exclamation-mark enthusiasm, 'אופס' and chat openers by name", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "balanced" });
    const p = buildPersonaRulesPrompt(ctx("he", d));
    expect(p).toMatch(/סימני קריאה/);
    expect(p).toMatch(/אדם מבוגר/);
  });

  it("English balanced tier bans exclamation-mark enthusiasm, 'oops' and chat openers by name", () => {
    const d: PersonaRulesData = personaRulesSchema.parse({ tone: "balanced" });
    const p = buildPersonaRulesPrompt(ctx("en", d));
    expect(p).toMatch(/exclamation/i);
    expect(p).toMatch(/oops/i);
    expect(p).toMatch(/calm/i);
  });
});

describe("buildPersonaRulesPrompt — non-Hebrew session names its own language (not always 'English')", () => {
  it("English session: self-referential instruction names English", () => {
    const p = buildPersonaRulesPrompt(ctx("en"));
    expect(p).toMatch(/Session language: English\. Reply only in English/);
  });

  it("Russian session: self-referential instruction names Russian, not English", () => {
    const p = buildPersonaRulesPrompt(ctx("ru"));
    expect(p).toMatch(/Session language: Russian\. Reply only in Russian/);
    expect(p).not.toMatch(/English/);
  });

  it("Arabic session: self-referential instruction names Arabic, not English", () => {
    const p = buildPersonaRulesPrompt(ctx("ar"));
    expect(p).toMatch(/Session language: Arabic\. Reply only in Arabic/);
    expect(p).not.toMatch(/English/);
  });

  it("Russian session names its own language and keeps the other non-he instructions", () => {
    const p = buildPersonaRulesPrompt(ctx("ru"));
    expect(p.toLowerCase()).toMatch(/reply only in russian/);
    expect(p.toLowerCase()).toMatch(/em-dash/);
  });
});

describe("buildPersonaRulesPrompt — Arabic dialect + Russian standard-register", () => {
  it("Arabic session: instructs Levantine/Palestinian colloquial, consistent, never Egyptian or Gulf", () => {
    const p = buildPersonaRulesPrompt(ctx("ar"));
    expect(p).toMatch(/Levantine|Palestinian/);
    expect(p.toLowerCase()).toMatch(/consistent/);
    expect(p).toMatch(/Egyptian/);
    expect(p).toMatch(/Gulf/);
  });

  it("Russian session: instructs neutral standard Russian", () => {
    const p = buildPersonaRulesPrompt(ctx("ru"));
    expect(p.toLowerCase()).toMatch(/standard russian/);
  });

  it("English session: no dialect/register instruction leaks in", () => {
    const p = buildPersonaRulesPrompt(ctx("en"));
    expect(p).not.toMatch(
      /Levantine|Palestinian|Egyptian|Gulf|standard russian/i
    );
  });
});

describe("buildPersonaRulesPrompt — a message in the other language", () => {
  // The language is chosen per message by the code, so the rules name one.
  it.each([
    ["he", "רוב האותיות"],
    ["en", "most letters"],
  ] as const)("%s: says how it was chosen, with no exception", (lang, how) => {
    const p = buildPersonaRulesPrompt(ctx(lang));
    expect(p).toContain(how);
    expect(p).not.toMatch(
      /כשכל ההודעה כתובה באנגלית|written entirely in Hebrew|entire conversation|לאורך כל השיחה/
    );
  });
});
