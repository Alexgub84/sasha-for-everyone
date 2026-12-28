import {
  resolveModuleContexts,
  type ResolveModulesArgs,
} from "./resolve-modules.js";
import type { AiMessage } from "../services/ai/types.js";

/**
 * Volatile per-turn context: the join of every active module's
 * `turnContext(ctx)`. Rendered into the LAST user message, which is the
 * uncached delta of the request, so the system prompt + history prefix stays
 * cache-stable. Null when no module contributes.
 */
export function buildTurnContext(args: ResolveModulesArgs): string | null {
  const parts = resolveModuleContexts(args)
    .map(({ module, ctx }) => module.turnContext?.(ctx) ?? null)
    .filter((s): s is string => s !== null && s.trim().length > 0);
  return parts.length ? parts.join("\n") : null;
}

/**
 * Returns a copy of `messages` whose final user message carries the turn
 * context in a `<turn_context>` block. The stored history is never mutated —
 * the block is a request-time decoration, not part of the transcript.
 */
export function appendTurnContext(
  messages: AiMessage[],
  turnContext: string | null
): AiMessage[] {
  if (!turnContext) return messages;
  const lastIdx = messages.length - 1;
  if (lastIdx < 0 || messages[lastIdx]!.role !== "user") return messages;
  const last = messages[lastIdx]!;
  return [
    ...messages.slice(0, lastIdx),
    {
      ...last,
      content: `${last.content}\n<turn_context>${turnContext}</turn_context>`,
    },
  ];
}
