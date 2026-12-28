import { defineModule } from "../types.js";
import { personaRulesSchema } from "./schema.js";
import { buildPersonaRulesPrompt } from "./prompt.js";
import { personaRulesScenarios } from "./scenarios.js";
import { TEXTS } from "./texts.js";

export const personaRulesModule = defineModule({
  id: "persona-rules",
  version: "0.4.0",
  instructions: Object.values(TEXTS),
  dataSchema: personaRulesSchema,
  promptOrder: 15,
  channels: ["customer", "owner", "worker"],
  toolNames: {},
  systemPromptFragment: buildPersonaRulesPrompt,
  qualityScenarios: personaRulesScenarios,
});
