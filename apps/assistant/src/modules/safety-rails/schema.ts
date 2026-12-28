import {
  moduleBilingualSchema as bilingualSchema,
  operatorGenderSchema,
  shortNamesSchema,
} from "@sasha/business-config";
import { z } from "zod";

/**
 * safety-rails is `required: true`, so it runs on every instance. Both fields
 * are optional: without them the secrecy deflects and the out-of-role
 * escalation use a neutral word and a neutral goal.
 */
export const safetyRailsSchema = z.object({
  /** Operator the assistant represents and escalates to. */
  operatorName: shortNamesSchema.optional(),
  operatorGender: operatorGenderSchema,
  /**
   * Noun phrase the implementation-secrecy deflect steers toward after the
   * playful "can't tell you how I work".
   */
  redirectGoal: bilingualSchema.optional(),
});

export type SafetyRailsData = z.infer<typeof safetyRailsSchema>;
