/**
 * The languages that can be detected; a business may limit itself to some of
 * them with `supportedLangs`.
 */
export const SUPPORTED_LANGS = [
  "en",
  "he",
  "ar",
  "ru",
  "ti",
  "am",
  "tl",
  "th",
  "ro",
  "zh",
] as const;

export type SupportedLang = (typeof SUPPORTED_LANGS)[number];

/** A shorter list: the fixed messages must exist in the default language. */
export const DEFAULT_LANGS = ["en", "he", "ar", "zh", "am", "ti"] as const;
