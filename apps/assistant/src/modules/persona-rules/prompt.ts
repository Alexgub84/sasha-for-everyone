import { operatorName } from "../../utils/operator.js";
import { render, type Instruction } from "../../conversation/instruction.js";
import { TEXTS } from "./texts.js";
import type { BotModuleContext, Lang } from "../types.js";
import type { PersonaRulesData } from "./schema.js";

/**
 * Display name for every non-Hebrew `Lang` value, used by the `else` branch
 * below to tell the model the TRUE session language instead of a hardcoded
 * "English". `he` is excluded — it has its own branch. Every other
 * Lang value is covered so no language ever silently falls back to English.
 */
const NON_HE_LANG_NAMES: Record<Exclude<Lang, "he">, string> = {
  en: "English",
  ar: "Arabic",
  ru: "Russian",
  zh: "Chinese",
  am: "Amharic",
  ti: "Tigrinya",
  tl: "Tagalog",
  th: "Thai",
  ro: "Romanian",
};

function toneEntries(data: PersonaRulesData): Instruction[] {
  if (data.tone === "casual") {
    return [
      TEXTS.casual,
      ...(data.useContractions ? [TEXTS.casualContractions] : []),
      ...(data.warmthOpeners ? [TEXTS.casualWarmth] : []),
    ];
  }
  if (data.tone === "balanced") {
    // The voice of a grown assistant, not of an excited friend.
    return [
      TEXTS.balanced,
      ...(data.useContractions ? [TEXTS.balancedContractions] : []),
    ];
  }
  return [TEXTS.crisp];
}

export function buildPersonaRulesPrompt(
  ctx: BotModuleContext<PersonaRulesData>
): string {
  const { data, lang } = ctx;
  const he = lang === "he";
  // Arabic replies must stay in the Arabic spoken in Israel (Levantine /
  // Palestinian colloquial), consistent within a reply, never Egyptian or Gulf
  // vocabulary; Russian replies stay in neutral standard Russian.
  const dialect =
    lang === "ar" ? [TEXTS.arabic] : lang === "ru" ? [TEXTS.russian] : [];
  const entries: Instruction[] = [
    TEXTS.language,
    ...dialect,
    TEXTS.style,
    ...(data.genderMatching ? [TEXTS.genderMatching] : []),
    ...(data.oneQuestionPerTurn ? [TEXTS.oneQuestion] : []),
    ...(data.slowPace ? [TEXTS.slowPace] : []),
    ...(data.plainFormatting ? [TEXTS.plain] : []),
    ...toneEntries(data),
    TEXTS.toneOnly,
    ...(he ? [TEXTS.plainWords] : []),
  ];
  const values = {
    langName: he ? "" : NON_HE_LANG_NAMES[lang as Exclude<Lang, "he">],
    operator: operatorName(data.operatorName, lang),
  };
  return entries
    .map((entry) => render(entry, lang, values, { self: ctx.selfGender }))
    .join("\n");
}
