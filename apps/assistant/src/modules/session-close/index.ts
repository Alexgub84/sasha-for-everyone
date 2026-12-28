import { defineModule } from "../types.js";
import type { BotModuleContext } from "../types.js";
import { sessionCloseSchema, type SessionCloseData } from "./schema.js";
import { buildSessionClosePrompt } from "./prompt.js";
import { buildSessionCloseTools } from "./tools.js";
import { sessionCloseScenarios } from "./scenarios.js";
import type { SessionCloser } from "./types.js";
import { TEXTS } from "./texts.js";

export interface SessionCloseServices extends Record<string, unknown> {
  closer: SessionCloser;
}

export const sessionCloseModule = defineModule<
  SessionCloseData,
  SessionCloseServices
>({
  id: "session-close",
  version: "0.2.0",
  instructions: Object.values(TEXTS),
  dataSchema: sessionCloseSchema,
  required: true,
  promptOrder: 80,
  channels: ["customer", "owner", "worker"],
  toolNames: {
    customer: ["end_conversation"],
    owner: ["end_conversation"],
    worker: ["end_conversation"],
  },
  systemPromptFragment: buildSessionClosePrompt,
  tools(ctx: BotModuleContext<SessionCloseData, SessionCloseServices>) {
    const { data, services, log } = ctx;
    if (!data.enabled) return {};
    if (!services.closer) return {};
    return buildSessionCloseTools({ closer: services.closer, log });
  },
  qualityScenarios: sessionCloseScenarios,
});

export { createSessionCloser } from "./types.js";
export type { SessionCloser } from "./types.js";
