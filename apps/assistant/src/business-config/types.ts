import type { BusinessConfig } from "@sasha/business-config";

/**
 * The part of the business settings the modules read. The team, the channel and
 * the rest travel beside it.
 */
export type ResolvedBusinessConfig = Pick<
  BusinessConfig,
  | "id"
  | "displayName"
  | "defaultLang"
  | "brandVoice"
  | "contact"
  | "enabledModules"
  | "supportedLangs"
  | "unsupportedLangMessage"
  | "voicePleaseTypeMessage"
  | "event"
> &
  Partial<Pick<BusinessConfig, "timezone">>;
