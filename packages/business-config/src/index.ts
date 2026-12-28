/** The package's public surface: re-exports only. */
export type {
  TeamRole,
  TeamMember,
  TeamDirectory,
  LeadResponsibleOption,
} from "./team.js";
export {
  createTeamDirectory,
  leadResponsibles,
  ASSISTANT_LEAD_KEY,
} from "./team.js";

export type {
  ChannelTemplates,
  AssistantIdentity,
  BusinessConfig,
  BusinessConfigSource,
} from "./loader.js";
export {
  loadBusinessConfig,
  parseBusinessConfig,
  describeBusinessConfigSource,
  BusinessConfigError,
} from "./loader.js";

export { SUPPORTED_LANGS } from "./langs.js";
export type { SupportedLang } from "./langs.js";
export {
  phoneSchema,
  shortNameSchema,
  shortNamesSchema,
  moduleBilingualSchema,
  operatorGenderSchema,
} from "./schema.js";
export { issueLines, looksLikeName, settingName } from "./errors.js";
