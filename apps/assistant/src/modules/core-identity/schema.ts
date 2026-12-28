import { shortNamesSchema } from "@sasha/business-config";
import { z } from "zod";

export const coreIdentitySchema = z.object({
  displayName: shortNamesSchema,
  defaultLang: z.enum(["en", "he"]).default("en"),
  brandVoice: z.string().default("professional"),
  description: z
    .object({
      en: z.string().optional(),
      he: z.string().optional(),
    })
    .optional(),
});

export type CoreIdentityData = z.infer<typeof coreIdentitySchema>;
