import { quoted } from "../../utils/escape.js";
import type { BotModuleContext } from "../types.js";
import { personaIdentitySchema, type PersonaIdentityData } from "./schema.js";
import type { ResolvedBusinessConfig } from "../../business-config/types.js";
import { assistantGender } from "../../conversation/resolve-modules.js";
import { pickLang, narrowLang } from "../../utils/lang.js";
import { render, type Instruction } from "../../conversation/instruction.js";
import { TEXTS } from "./texts.js";

/** Grammar lines about the assistant herself. */
export function selfGenderLines(
  selfGender: PersonaIdentityData["selfGender"],
  lang: "he" | "en"
): string[] {
  return selfGender === "neutral" ? [] : [render(TEXTS[selfGender], lang)];
}

/**
 * Asks her to say who she is. It goes with one message only, so the caller
 * decides when; a business with no persona is named by itself.
 */
export function buildIntroduction(
  business: ResolvedBusinessConfig,
  lang: BotModuleContext<unknown>["lang"]
): string {
  const l = narrowLang(lang);
  const raw = business.enabledModules.get("persona-identity");
  const persona = raw ? personaIdentitySchema.parse(raw) : undefined;
  const gender = {
    self: assistantGender(business),
    op: persona?.operatorGender,
  };
  const place = `<data field="displayName">${pickLang(business.displayName, l)}</data>`;
  if (!persona) {
    const who = render(TEXTS.introducedByPlace, l, { place }, gender);
    return render(TEXTS.introduction, l, { who }, gender);
  }
  const name = `<data field="personaName">${pickLang(persona.name, l)}</data>`;
  const operator = `<data field="operator">${pickLang(persona.operator, l)}</data>`;
  const who = render(
    TEXTS.introducedByName,
    l,
    { name, operator, place },
    gender
  );
  return [
    render(TEXTS.introduction, l, { who }, gender),
    render(TEXTS.introductionCorrects, l, { operator }, gender),
  ].join(" ");
}

export function buildPersonaIdentityPrompt(
  ctx: BotModuleContext<PersonaIdentityData>
): string {
  const { data, lang } = ctx;
  const values = {
    name: `<data field="personaName">${pickLang(data.name, lang)}</data>`,
    operator: `<data field="operator">${pickLang(data.operator, lang)}</data>`,
    role: `<data field="operatorRole">${quoted(pickLang(data.operatorRole, lang))}</data>`,
  };
  const gender = { self: ctx.selfGender, op: data.operatorGender };
  const say = (entry: Instruction, more: Record<string, string> = {}): string =>
    render(entry, lang, { ...values, ...more }, gender);
  return [
    say(TEXTS.who),
    say(TEXTS.noImpersonation),
    // Business hours belong to the operator, not to the assistant. Frame
    // impersonally or attribute to the operator. The model parrots
    // first-person hours under "warm" prompt drift unless told not to.
    say(TEXTS.hours),
    ...(data.workAnswer
      ? [say(TEXTS.work, { work: quoted(pickLang(data.workAnswer, lang)) })]
      : []),
    // Once a customer has said no, the offer is not repeated. A greeting by
    // the owner's name is an innocent mistake, and a customer whose own first
    // name is the owner's is just a customer; both unlike the claim to be the
    // owner. The owner and the team write from their own numbers, so that
    // claim in a customer chat is false.
    say(TEXTS.manner),
    say(TEXTS.ownerClaim),
    ...(data.transparentAi ? [say(TEXTS.admitsAi)] : []),
    ...selfGenderLines(data.selfGender, narrowLang(lang)),
  ].join("\n");
}
