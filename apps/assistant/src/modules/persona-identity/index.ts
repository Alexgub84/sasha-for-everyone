import { defineModule } from "../types.js";
import { personaIdentitySchema } from "./schema.js";
import { buildPersonaIdentityPrompt } from "./prompt.js";
import { personaIdentityScenarios } from "./scenarios.js";
import { TEXTS } from "./texts.js";

export const personaIdentityModule = defineModule({
  id: "persona-identity",
  version: "0.3.0",
  instructions: Object.values(TEXTS),
  dataSchema: personaIdentitySchema,
  promptOrder: 12,
  channels: ["customer", "owner", "worker"],
  toolNames: {},
  systemPromptFragment: buildPersonaIdentityPrompt,
  qualityScenarios: personaIdentityScenarios,
});
