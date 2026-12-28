import { defineModule } from "../types.js";
import { customerMemorySchema, type CustomerMemoryData } from "./schema.js";
import { buildCustomerMemoryPrompt } from "./prompt.js";
import type { CustomerMemoryServices } from "./types.js";
import { TEXTS } from "./texts.js";

export const customerMemoryModule = defineModule<
  CustomerMemoryData,
  CustomerMemoryServices
>({
  id: "customer-memory",
  version: "0.3.0",
  instructions: Object.values(TEXTS),
  dataSchema: customerMemorySchema,
  // Recall only: what is already known about a returning customer, placed after
  // the identity. It has no tools and says nothing when nothing is known, so a
  // first message is not turned into a form.
  promptOrder: 20,
  channels: ["customer"],
  toolNames: {},
  systemPromptFragment: buildCustomerMemoryPrompt,
});
