import { z } from "zod";

export const sessionCloseSchema = z.object({
  enabled: z.boolean().default(true),
});

export type SessionCloseData = z.infer<typeof sessionCloseSchema>;
