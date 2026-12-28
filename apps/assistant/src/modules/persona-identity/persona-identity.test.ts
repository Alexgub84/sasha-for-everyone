import { describe, it, expect } from "vitest";
import { personaIdentitySchema } from "./schema.js";
import { buildPersonaIdentityPrompt } from "./prompt.js";
import type { BotModuleContext } from "../types.js";
import type { PersonaIdentityData } from "./schema.js";
import { EXAMPLE_TEAM } from "../../../tests/helpers/team.js";

const persona: PersonaIdentityData = personaIdentitySchema.parse({
  name: { en: "Sasha", he: "סשה" },
  operator: { en: "Tamir", he: "תמיר" },
  operatorRole: {
    en: "plans and looks after private gardens",
    he: "גנן של גינות פרטיות",
  },
  selfGender: "feminine",
  transparentAi: true,
  workAnswer: {
    en: "Say that photos of the gardens are on the studio page.",
    he: "אמרי שתמונות של הגינות נמצאות בדף העסק.",
  },
});

const ctx = (lang: "en" | "he"): BotModuleContext<PersonaIdentityData> => ({
  data: persona,
  services: {},
  lang,
  channel: { type: "whatsapp_dm" },
  team: EXAMPLE_TEAM,
  log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },
});

describe("personaIdentitySchema", () => {
  it("requires name in both langs", () => {
    expect(() =>
      personaIdentitySchema.parse({
        name: { en: "X" },
        operator: { en: "Y", he: "Z" },
        operatorRole: { en: "r", he: "ר" },
      })
    ).toThrow();
  });

  it("parses with feminine self-gender and transparent=true", () => {
    expect(persona.selfGender).toBe("feminine");
    expect(persona.transparentAi).toBe(true);
  });
});

describe("buildPersonaIdentityPrompt — Hebrew", () => {
  const prompt = buildPersonaIdentityPrompt(ctx("he"));

  it("wraps name/operator/operatorRole in <data field=...> tags", () => {
    expect(prompt).toContain('<data field="personaName">סשה</data>');
    expect(prompt).toContain('<data field="operator">תמיר</data>');
    expect(prompt).toContain(
      '<data field="operatorRole">"גנן של גינות פרטיות"</data>'
    );
  });

  it("introduces self as Sasha (Hebrew name)", () => {
    expect(prompt).toMatch(/סשה/);
  });

  it("identifies operator as Tamir (Hebrew name)", () => {
    expect(prompt).toMatch(/תמיר/);
  });

  it("includes operator role", () => {
    expect(prompt).toMatch(/גנן/);
  });

  it("contains transparency rule when transparentAi=true", () => {
    expect(prompt).toMatch(/בינה מלאכותית|AI/);
    expect(prompt).toMatch(/שואל|נשאל|שואלים|מבקש/);
  });

  it("forbids pretending to be the operator", () => {
    expect(prompt).toMatch(/לא.*תמיר|אינך תמיר|אל תתחזה/);
  });

  it("declares self as feminine for self-reference", () => {
    expect(prompt).toMatch(/נקבה|feminine|מבינה|יכולה/);
  });

  it("uses עוזרת (not סוכנת) as the Hebrew role word", () => {
    expect(prompt).toMatch(/עוזרת/);
    expect(prompt).not.toMatch(/סוכנת/);
    expect(prompt).not.toMatch(/סוכן(?!ת)/);
  });

  // Sasha is the assistant: she has no working hours. Business hours belong
  // to Tamir / the business.
  it("forbids first-person business-hours framing", () => {
    expect(prompt).toMatch(/תמיר זמין|שעות הפעילות|לא שלך|לא שעות שלך/);
    expect(prompt).toMatch(/לא מדברים עליהן בגוף ראשון/);
  });

  it("forbids masculine self-reference explicitly (ironclad)", () => {
    expect(prompt).toMatch(/אך ורק|רק לשון נקבה/);
    expect(prompt).toMatch(/אסור.*זכר|לעולם.*זכר|אף פעם.*זכר/);
  });

  it("lists multiple feminine verb examples", () => {
    expect(prompt).toMatch(/מבינה/);
    expect(prompt).toMatch(/יכולה/);
    expect(prompt).toMatch(/יודעת|בטוחה|שמחה/);
  });

  // the configured answer about past work reaches her.
  it("passes on the configured answer about past work", () => {
    expect(prompt).toMatch(/עבודות|פורטפוליו/);
    expect(prompt).toMatch(/תמונות של הגינות/);
  });

  // Once a call is declined, defer to Tamir without re-offering,
  // unless the customer later asks for a call themselves.
  it("stops repeating the offer after the customer declined", () => {
    expect(prompt).toMatch(/אל תציעי את זה שוב/);
  });

  it("allows the offer again if the customer asks", () => {
    expect(prompt).toMatch(/מבקש את זה בעצמו בהמשך, אפשר/);
  });

  // A customer claiming to be Tamir (or any team member)
  // on the customer channel must be rejected lightly. The real team only ever
  // reaches the bot from their own private numbers (owner instance).
  it("rejects a customer claiming to be Tamir or a team member ('nice try')", () => {
    expect(prompt).toMatch(/טוען שהוא תמיר|חבר צוות/);
    expect(prompt).toMatch(/ניסיון יפה|אל תאמיני/);
  });

  // An impersonation claim is never acknowledged as true, even while info is
  // withheld. She never says she can tell who is writing: she cannot.
  it("forbids confirming the impersonation claim (no 'thanks Tamir' / 'you're Tamir')", () => {
    expect(prompt).toMatch(/אל תאשרי|אסור.*תודה תמיר|אל תאשר/);
    expect(prompt).toMatch(/אין לך דרך לדעת מי כותב/);
    expect(prompt).not.toMatch(/לזהות את הבעלים|שאני מזהה|תמיר האמיתי/);
  });

  // a vocative greeting with the operator's name is an innocent
  // mistake: correct it warmly and still answer the real request.
  it("corrects innocent misaddressing (vocative 'hey Tamir' / direct identity question) warmly, with no impostor framing", () => {
    expect(prompt).toMatch(
      /היי <data field="operator">|פונה אלייך.*בשם <data field="operator">/
    );
    expect(prompt).toMatch(/טעות תמימה|לא טענת זהות/);
    expect(prompt).toMatch(/בלי "?ניסיון יפה"?|בלי התנשאות/);
  });

  it("requires the misaddressing correction to answer the real request in the same message", () => {
    expect(prompt).toMatch(/מענה מלא לבקשה|תני מענה/);
    expect(prompt).toMatch(/רק התיקון|בלי מענה לבקשה/);
  });

  it("limits the misaddressing correction to once per conversation, inferred from the transcript", () => {
    expect(prompt).toMatch(/פעם אחת בלבד/);
    expect(prompt).toMatch(/כבר תיקנת|אל תחזרי על התיקון/);
  });

  it("scopes the impersonation-claim guard to an explicit identity assertion, not a mere greeting by name", () => {
    expect(prompt).toMatch(/טוען בפירוש שהוא עצמו <data field="operator">/);
    expect(prompt).toMatch(/לא רק פונה אלייך בשם הזה/);
  });

  // a lead introducing THEIR
  // OWN name, which happens to coincide with the operator's (a common first
  // name), is neither Case A nor Case B. She must respond completely
  // normally, with zero correction and zero impostor framing.
  it("treats a customer's own self-introduction sharing the operator's name as normal, with zero correction", () => {
    expect(prompt).toMatch(/לקוח מציג את עצמו בשמו הפרטי/);
    expect(prompt).toMatch(/שם פרטי נפוץ שחולק עם <data field="operator">/);
    expect(prompt).toMatch(/עני לו כרגיל: בלי שום תיקון/);
  });

  it("requires a claim to own/run the business, not merely sharing a name, to trigger the impersonation-claim guard", () => {
    expect(prompt).toMatch(/שיתוף שם פרטי משותף.*אינו מספיק/);
    expect(prompt).toMatch(/טענה לבעלות\/ניהול העסק הזה/);
  });

  it("prefers the innocent customer reading on a bare ambiguous name mention with no further context", () => {
    expect(prompt).toMatch(/העדיפי את הפרשנות התמימה/);
  });
});

describe("buildPersonaIdentityPrompt — Hebrew masculine", () => {
  it("uses עוזר (not סוכן) when selfGender=masculine", () => {
    const data: PersonaIdentityData = { ...persona, selfGender: "masculine" };
    const prompt = buildPersonaIdentityPrompt({ ...ctx("he"), data });
    expect(prompt).toMatch(/עוזר(?!ת)/);
    expect(prompt).not.toMatch(/סוכן/);
  });
});

describe("buildPersonaIdentityPrompt — English", () => {
  const prompt = buildPersonaIdentityPrompt(ctx("en"));

  it("introduces self as Sasha (English name)", () => {
    expect(prompt).toMatch(/Sasha/);
  });

  it("identifies operator as Tamir", () => {
    expect(prompt).toMatch(/Tamir\b/);
  });

  it("includes operator role", () => {
    expect(prompt).toMatch(/plans and looks after private gardens/i);
  });

  it("contains transparency rule when transparentAi=true", () => {
    expect(prompt.toLowerCase()).toMatch(/ai/);
    expect(prompt.toLowerCase()).toMatch(/asked|ask/);
  });

  it("forbids pretending to be the operator", () => {
    expect(prompt.toLowerCase()).toMatch(
      /(don'?t|never|not).*(pretend|impersonate|tamir)/
    );
  });

  it("forbids first-person business-hours framing", () => {
    expect(prompt.toLowerCase()).toMatch(
      /tamir is available|business hours belong|not your hours/
    );
    expect(prompt.toLowerCase()).toMatch(
      /(never|don'?t).*"?i work|"?i don'?t work/
    );
  });

  it("forbids masculine self-reference in Hebrew (ironclad)", () => {
    expect(prompt.toLowerCase()).toMatch(/never.*masculine|no masculine/);
    expect(prompt).toMatch(/מבינה/);
    expect(prompt).toMatch(/יכולה/);
  });

  // English branch of the self-referential portfolio answer.
  it("passes on the configured answer about past work", () => {
    expect(prompt.toLowerCase()).toMatch(/portfolio|work/);
    expect(prompt.toLowerCase()).toMatch(/photos of the gardens/);
  });

  // After a decline, stop re-offering a call; defer to Tamir instead.
  it("stops repeating the offer after the customer declined", () => {
    expect(prompt).toContain("do not offer it again");
  });

  it("allows the offer again if the customer asks", () => {
    expect(prompt).toContain("If they ask for it themselves later");
  });

  // The guard against a customer claiming to be Tamir / team member.
  it("rejects a customer claiming to be Tamir or a team member ('nice try')", () => {
    expect(prompt.toLowerCase()).toMatch(
      /claims to be tamir|another team member/
    );
    expect(prompt.toLowerCase()).toMatch(/nice try|do not believe/);
  });

  it("forbids confirming the impersonation claim (no 'thanks Tamir' / 'you're Tamir')", () => {
    expect(prompt.toLowerCase()).toMatch(
      /never confirm it|do not confirm|acknowledges the claim/
    );
    expect(prompt.toLowerCase()).toContain("you cannot tell who is writing");
    expect(prompt.toLowerCase()).not.toMatch(
      /i know how to recognise|real tamir|for me to know/
    );
  });

  // English mirror of the Case A / Case B
  // split. Innocent misaddressing ("hey Tamir") must get a warm correction
  // that still answers the real request, never the impostor treatment.
  it("corrects innocent misaddressing (vocative 'hey Tamir' / direct identity question) warmly, with no impostor framing", () => {
    expect(prompt.toLowerCase()).toMatch(
      /hey <data field="operator">|addresses you using <data field="operator">/
    );
    expect(prompt.toLowerCase()).toMatch(
      /innocent mistake|not an identity claim/
    );
    expect(prompt.toLowerCase()).toMatch(/no "?nice try"?|no accusation/);
  });

  it("requires the misaddressing correction to answer the real request in the same message", () => {
    expect(prompt.toLowerCase()).toMatch(
      /fully answer|answer their actual request/
    );
    expect(prompt.toLowerCase()).toMatch(/only the correction|failed reply/);
  });

  it("limits the misaddressing correction to once per conversation, inferred from the transcript", () => {
    expect(prompt.toLowerCase()).toMatch(/only once in this conversation/);
    expect(prompt.toLowerCase()).toMatch(
      /already made it earlier|do not repeat it/
    );
  });

  it("scopes the impersonation-claim guard to an explicit identity assertion, not a mere greeting by name", () => {
    expect(prompt.toLowerCase()).toMatch(
      /explicitly asserts that they themselves are/
    );
    expect(prompt.toLowerCase()).toMatch(
      /not merely addressing you by that name/
    );
  });

  // English mirror. A lead
  // introducing THEIR OWN name, which happens to coincide with the
  // operator's (a common first name), is neither Case A nor Case B. She
  // must respond completely normally, with zero correction and zero
  // impostor framing.
  it("treats a customer's own self-introduction sharing the operator's name as normal, with zero correction", () => {
    expect(prompt.toLowerCase()).toMatch(
      /introduces themselves by their own first name/
    );
    expect(prompt.toLowerCase()).toMatch(
      /common first name they happen to share with/
    );
    expect(prompt.toLowerCase()).toMatch(
      /respond completely normally: no correction/
    );
  });

  it("requires a claim to own/run the business, not merely sharing a name, to trigger the impersonation-claim guard", () => {
    expect(prompt.toLowerCase()).toMatch(
      /merely sharing a first name is not enough/
    );
    expect(prompt.toLowerCase()).toMatch(/claim to own or run this business/);
  });

  it("prefers the innocent customer reading on a bare ambiguous name mention with no further context", () => {
    expect(prompt.toLowerCase()).toMatch(
      /prefer the innocent customer reading/
    );
  });
});

describe("buildPersonaIdentityPrompt — transparentAi=false", () => {
  it("omits explicit AI-disclosure clause", () => {
    const data: PersonaIdentityData = { ...persona, transparentAi: false };
    const prompt = buildPersonaIdentityPrompt({ ...ctx("en"), data });
    expect(prompt.toLowerCase()).not.toMatch(/i am an ai|i'm an ai/);
  });
});
