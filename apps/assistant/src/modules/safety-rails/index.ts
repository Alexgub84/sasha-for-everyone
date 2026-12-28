import { defineModule } from "../types.js";
import { buildSafetyRailsPrompt } from "./prompt.js";
import { safetyRailsSchema } from "./schema.js";
import { TEXTS } from "./texts.js";

export const safetyRailsModule = defineModule({
  id: "safety-rails",
  version: "0.2.0",
  instructions: Object.values(TEXTS),
  dataSchema: safetyRailsSchema,
  required: true,
  // First in her instructions: nothing else is allowed an earlier place.
  promptOrder: 1,
  channels: ["customer", "owner", "worker"],
  toolNames: {},
  systemPromptFragment: buildSafetyRailsPrompt,
});
