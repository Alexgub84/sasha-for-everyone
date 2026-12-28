import type { Lang } from "../modules/types.js";

/**
 * Picks the localised string from a map.
 * Falls back to English when the requested language is not present.
 *
 * Supported optional keys: ar, zh, ru, ro, tl, th, ti, am
 */
export function pickLang(
  map: {
    en: string;
    he: string;
    ar?: string;
    zh?: string;
    ru?: string;
    ro?: string;
    tl?: string;
    th?: string;
    ti?: string;
    am?: string;
  },
  lang: Lang
): string {
  if (lang === "ar") return map.ar ?? map.en;
  if (lang === "zh") return map.zh ?? map.en;
  if (lang === "ru") return map.ru ?? map.en;
  if (lang === "ro") return map.ro ?? map.en;
  if (lang === "tl") return map.tl ?? map.en;
  if (lang === "th") return map.th ?? map.en;
  if (lang === "ti") return map.ti ?? map.en;
  if (lang === "am") return map.am ?? map.en;
  if (lang === "he") return map.he;
  return map.en;
}

/**
 * Narrow a Lang to the subset a callee knows how to handle.
 * Modules that only have en/he strings use this to get a safe key.
 * Returns "he" for Hebrew; falls back to "en" for everything else.
 * Modules that handle many languages do NOT use narrowLang — they branch
 * directly on `lang`.
 */
export function narrowLang(lang: Lang): "en" | "he" {
  if (lang === "he") return "he";
  return "en";
}
