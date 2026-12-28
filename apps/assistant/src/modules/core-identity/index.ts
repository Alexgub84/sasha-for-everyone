import { defineModule } from "../types.js";
import { coreIdentitySchema } from "./schema.js";
import { buildCoreIdentityPrompt } from "./prompt.js";
import { coreIdentityScenarios } from "./scenarios.js";
import { TEXTS } from "./texts.js";

export const coreIdentityModule = defineModule({
  id: "core-identity",
  version: "0.2.0",
  instructions: Object.values(TEXTS),
  dataSchema: coreIdentitySchema,
  required: true,
  promptOrder: 10,
  channels: ["customer", "owner", "worker"],
  toolNames: {},
  systemPromptFragment: buildCoreIdentityPrompt,
  qualityScenarios: coreIdentityScenarios,
});
