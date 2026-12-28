import {
  moduleBilingualSchema as bilingualSchema,
  operatorGenderSchema,
  shortNamesSchema,
} from "@sasha/business-config";
import { z } from "zod";

export const customerMemorySchema = z.object({
  enabled: z.boolean().default(true),
  operatorName: shortNamesSchema.optional(),
  operatorGender: operatorGenderSchema,
  /** What a participant signed up to, as named in the prompt. */
  eventName: bilingualSchema.optional(),
  /** What happens before the event, told to a participant who asks. */
  eventNextStep: bilingualSchema.optional(),
});

export type CustomerMemoryData = z.infer<typeof customerMemorySchema>;
