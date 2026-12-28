import {
  moduleBilingualSchema as bilingualSchema,
  operatorGenderSchema,
  shortNamesSchema,
} from "@sasha/business-config";
import { z } from "zod";

export const personaIdentitySchema = z.object({
  name: shortNamesSchema,
  operator: shortNamesSchema,
  operatorGender: operatorGenderSchema,
  operatorRole: bilingualSchema,
  selfGender: z.enum(["feminine", "masculine", "neutral"]).default("neutral"),
  transparentAi: z.boolean().default(true),
  /**
   * The instruction for what to say when asked to see the operator's work.
   * Without it: examples can gladly be shown.
   */
  workAnswer: bilingualSchema.optional(),
});

export type PersonaIdentityData = z.infer<typeof personaIdentitySchema>;
