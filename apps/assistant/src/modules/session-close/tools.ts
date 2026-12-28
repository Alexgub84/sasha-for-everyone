import { tool, jsonSchema } from "ai";
import type { ToolSet } from "ai";
import type { PinoLike } from "../types.js";
import type { SessionCloser } from "./types.js";
import { safeError } from "../../utils/safe-error.js";
import { render } from "../../conversation/instruction.js";
import { TEXTS } from "./texts.js";

export interface SessionCloseToolDeps {
  closer: SessionCloser;
  log: PinoLike;
}

interface EndConversationArgs {
  reason?: string;
}

export function buildSessionCloseTools(deps: SessionCloseToolDeps): ToolSet {
  const { closer, log } = deps;
  const endConversationParams = jsonSchema<EndConversationArgs>({
    type: "object",
    additionalProperties: false,
    properties: {
      reason: {
        type: "string",
        maxLength: 200,
        description: render(TEXTS.toolReason, "en"),
      },
    },
  });

  return {
    end_conversation: tool({
      description: render(TEXTS.tool, "en"),
      inputSchema: endConversationParams,
      async execute({ reason }) {
        try {
          closer.markClose();
          log.info(
            // The note is the model's own words about the customer: not logged.
            { noteLength: reason?.length ?? 0 },
            "session-close: end_conversation invoked"
          );
          return { ok: true as const };
        } catch (err) {
          log.warn({ error: safeError(err) }, "end_conversation tool failed");
          return { ok: false as const, error: render(TEXTS.failed, "en") };
        }
      },
    }),
  };
}
