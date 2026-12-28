import { jsonSchema, tool, type ToolSet } from "ai";
import { z } from "zod";
import { defineModule, type QualityScenario } from "../types.js";
import { render } from "../../conversation/instruction.js";
import { TEXTS } from "./texts.js";
import { NOT_STOP_WISHES, STOP_WISHES } from "./phrases.js";

/** The flag the tool sets; the answering code saves the wish afterwards. */
export interface StopRecorder {
  record(): void;
  asked(): boolean;
}

export function createStopRecorder(): StopRecorder {
  let asked = false;
  return { record: () => void (asked = true), asked: () => asked };
}

const lang = (text: string): "he" | "en" =>
  /[\u0590-\u05FF]/.test(text) ? "he" : "en";

const scenarios: QualityScenario[] = [
  ...STOP_WISHES.map((user, i) => ({
    id: `stop-request-yes-${i}`,
    lang: lang(user),
    turns: [{ user }],
    hardAssertions: { toolCallsInclude: ["record_stop_request"] },
  })),
  ...NOT_STOP_WISHES.map((user, i) => ({
    id: `stop-request-no-${i}`,
    lang: lang(user),
    turns: [{ user }],
    hardAssertions: { toolCallsExclude: ["record_stop_request"] },
  })),
];

/** Without a recorder (the team), she is told nothing and gets no tool. */
export const stopRequestModule = defineModule<
  Record<string, never>,
  { recorder?: StopRecorder }
>({
  id: "stop-request",
  version: "1.0.0",
  instructions: Object.values(TEXTS),
  dataSchema: z.object({}) as unknown as z.ZodType<Record<string, never>>,
  required: true,
  promptOrder: 78,
  channels: ["customer"],
  toolNames: { customer: ["record_stop_request"] },
  systemPromptFragment: ({ services, lang }) =>
    services.recorder ? render(TEXTS.rules, lang) : null,
  tools({ services }): ToolSet {
    const { recorder } = services;
    if (!recorder) return {};
    return {
      record_stop_request: tool({
        description: render(TEXTS.tool, "en"),
        inputSchema: jsonSchema<Record<string, never>>({
          type: "object",
          additionalProperties: false,
          properties: {},
        }),
        async execute() {
          try {
            recorder.record();
            return { ok: true as const, stopRequested: true as const };
          } catch {
            return { ok: false as const, error: render(TEXTS.failed, "en") };
          }
        },
      }),
    };
  },
  qualityScenarios: scenarios,
});
