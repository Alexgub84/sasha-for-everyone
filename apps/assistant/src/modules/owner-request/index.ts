import { jsonSchema, tool, type ToolSet } from "ai";
import { z } from "zod";
import { cut } from "../../utils/cut.js";
import { defineModule } from "../types.js";
import { render } from "../../conversation/instruction.js";
import { TEXTS } from "./texts.js";

/** What the tool was asked; the answering code saves and sends afterwards. */
export interface RequestRecorder {
  record(request: string): void;
  /** In the order asked, each once. */
  requests(): string[];
}

export function createRequestRecorder(): RequestRecorder {
  const kept = new Set<string>();
  return {
    record: (request) => void kept.add(request),
    requests: () => [...kept],
  };
}

const MAX_CHARS = 500;

/** Without a recorder (the team), she is told nothing and gets no tool. */
export const ownerRequestModule = defineModule<
  Record<string, never>,
  { recorder?: RequestRecorder }
>({
  id: "owner-request",
  version: "1.0.0",
  instructions: Object.values(TEXTS),
  dataSchema: z.object({}) as unknown as z.ZodType<Record<string, never>>,
  required: true,
  promptOrder: 77,
  channels: ["customer"],
  toolNames: { customer: ["pass_request_to_owner"] },
  systemPromptFragment: ({ services, lang }) =>
    services.recorder ? render(TEXTS.rules, lang) : null,
  tools({ services }): ToolSet {
    const { recorder } = services;
    if (!recorder) return {};
    return {
      pass_request_to_owner: tool({
        description: render(TEXTS.tool, "en"),
        inputSchema: jsonSchema<{ request: string }>({
          type: "object",
          additionalProperties: false,
          required: ["request"],
          properties: {
            request: {
              type: "string",
              description: render(TEXTS.toolRequest, "en"),
            },
          },
        }),
        async execute(input) {
          try {
            const request = cut(String(input?.request ?? "").trim(), MAX_CHARS);
            if (!request) {
              return { ok: false as const, error: render(TEXTS.empty, "en") };
            }
            recorder.record(request);
            return { ok: true as const, passToOwner: true as const };
          } catch {
            return { ok: false as const, error: render(TEXTS.failed, "en") };
          }
        },
      }),
    };
  },
  qualityScenarios: [],
});
