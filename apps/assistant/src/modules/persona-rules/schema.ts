import { shortNamesSchema } from "@sasha/business-config";
import { z } from "zod";

export const personaRulesSchema = z.object({
  operatorName: shortNamesSchema.optional(),
  genderMatching: z.boolean().default(true),
  oneQuestionPerTurn: z.boolean().default(true),
  slowPace: z.boolean().default(true),
  tone: z.enum(["casual", "balanced", "crisp"]).default("casual"),
  useContractions: z.boolean().default(true),
  warmthOpeners: z.boolean().default(true),
  /**
   * No bullet lists, numbered lists, or bold/markdown headers in replies -
   * plain sentences, short paragraphs.
   */
  plainFormatting: z.boolean().default(true),
});

export type PersonaRulesData = z.infer<typeof personaRulesSchema>;
