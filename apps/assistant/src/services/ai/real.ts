import type { BusinessConfig } from "@sasha/business-config";
import { generateText, stepCountIs, wrapLanguageModel } from "ai";
import {
  AiCallError,
  DEFAULT_AI_LIMITS,
  attemptTimedOut,
  toAiCallError,
  type AiLimits,
} from "./errors.js";
import type { LanguageModelV4 } from "@ai-sdk/provider";
import type { IAiClient, AiResponse } from "./types.js";
import type { ToolSet } from "ai";
import type { PinoLike } from "../../modules/types.js";

export function createAiClient(args: {
  model: LanguageModelV4;
  log?: PinoLike;
  limits?: AiLimits;
  maxAnswerTokens?: number;
}): IAiClient {
  const { log, limits = DEFAULT_AI_LIMITS, maxAnswerTokens = 4000 } = args;
  // The SDK retries around this, so each attempt gets its own limit.
  const model = wrapLanguageModel({
    model: args.model,
    middleware: {
      specificationVersion: "v4",
      async wrapGenerate({ params, model }) {
        const attempt = AbortSignal.timeout(limits.callMs);
        const signal = params.abortSignal
          ? AbortSignal.any([params.abortSignal, attempt])
          : attempt;
        try {
          return await model.doGenerate({ ...params, abortSignal: signal });
        } catch (err) {
          if (attempt.aborted && !params.abortSignal?.aborted) {
            throw attemptTimedOut();
          }
          throw err;
        }
      },
    },
  });
  return {
    async chat({
      messages,
      tools,
      systemPrompt,
      temperature = 0,
      maxRetries = 4,
      maxSteps,
      toolChoice,
    }) {
      const total = AbortSignal.timeout(limits.totalMs);
      try {
        // Pass the system prompt as a `system`-role message inside `messages`
        // (rather than the top-level `system` string) so we can attach
        // `providerOptions.anthropic.cacheControl: ephemeral`. With the marker,
        // Anthropic caches the system block for ~5 min and charges later turns
        // ~10% of full input rate. The `system: string` API does not carry
        // provider metadata, so the marker would be silently dropped.
        // Mark the LAST conversation message with a second ephemeral cache
        // breakpoint so the whole history prefix (tools + system + messages up
        // to here) is cached and re-read on the next turn — Anthropic's
        // incremental-caching pattern. Clone the array/last element so the
        // caller's `messages` (also logged to ai_calls) is never mutated. The
        // marker is anthropic-namespaced, so the OpenAI failover leg ignores it.
        // Anthropic rejects `cache_control` on empty text blocks (400) — attach
        // a breakpoint only when the block has content to cache. An empty
        // system prompt or an empty trailing message must pass through bare.
        const ephemeral = {
          anthropic: { cacheControl: { type: "ephemeral" as const } },
        };
        const mapped = messages.map((m) => ({
          role: m.role,
          content: m.content,
        }));
        const lastIdx = mapped.length - 1;
        const messagesWithSystem = [
          {
            role: "system" as const,
            content: systemPrompt,
            ...(systemPrompt.trim().length > 0
              ? { providerOptions: ephemeral }
              : {}),
          },
          ...mapped.map((m, i) =>
            i === lastIdx && m.content.trim().length > 0
              ? { ...m, providerOptions: ephemeral }
              : m
          ),
        ];
        const result = await generateText({
          model,
          abortSignal: total,
          // The system message is ours; it sits there to carry the cache mark.
          allowSystemInMessages: true,
          messages: messagesWithSystem as NonNullable<
            Parameters<typeof generateText>[0]["messages"]
          >,
          tools: tools as ToolSet | undefined,
          temperature,
          maxOutputTokens: maxAnswerTokens,
          maxRetries,
          // generateText has its own default for a caller that passes no
          // stopWhen. Always pass one explicitly so a future caller that
          // forgets maxSteps keeps today's 1-step safety margin.
          stopWhen: stepCountIs(maxSteps ?? 1),
          ...(toolChoice !== undefined && tools ? { toolChoice } : {}),
        });

        // With maxSteps > 1, the SDK's `result.toolCalls` holds ONLY the last
        // step's calls. A tool fired on an earlier step (e.g. end_conversation
        // on step 1, empty text on the final step) is silently dropped. Steps
        // always reflect the full execution history, so aggregate across them.
        // Fall back to `result.toolCalls` only if steps is somehow empty.
        const sourceToolCalls =
          (result.steps ?? []).length > 0
            ? (result.steps ?? []).flatMap((step) => step.toolCalls ?? [])
            : (result.toolCalls ?? []);

        const toolCalls = sourceToolCalls.map((tc) => ({
          toolName: tc.toolName,
          args: tc.input as Record<string, unknown>,
        }));

        // Same per-step blindness as toolCalls above, but for TEXT:
        // `result.text` is the FINAL step's text only. The documented
        // session-close shape — farewell text + end_conversation in ONE step,
        // then a silent post-tool step — loses the farewell, so the customer's
        // "bye" gets no reply. Use the last step that actually said something;
        // fall back to result.text when steps are absent (no-tools turns).
        const stepTexts = (result.steps ?? [])
          .map((step) => step.text ?? "")
          .filter((t) => t.trim().length > 0);
        const text =
          stepTexts.length > 0 ? stepTexts[stepTexts.length - 1]! : result.text;

        // `usage` is the sum of all steps (`finalStep.usage` is the last one
        // only, which would miss every earlier call of a tool turn).
        // `inputTokens` is the TOTAL input: cache read and write are parts of it.
        if (result.finishReason === "content-filter") {
          throw new AiCallError("refused", undefined, false);
        }

        const sum = result.usage;
        const usage: AiResponse["usage"] = sum
          ? {
              promptTokens: sum.inputTokens ?? 0,
              completionTokens: sum.outputTokens ?? 0,
              cacheReadInputTokens: sum.inputTokenDetails?.cacheReadTokens ?? 0,
              cacheCreationInputTokens:
                sum.inputTokenDetails?.cacheWriteTokens ?? 0,
            }
          : null;

        return {
          text,
          toolCalls,
          usage,
          modelId: args.model.modelId,
        };
      } catch (err) {
        const failure = toAiCallError(err, total.aborted);
        const length = messages.reduce((n, m) => n + m.content.length, 0);
        log?.error(
          { reason: failure.reason, status: failure.status, length },
          "ai call failed"
        );
        throw failure;
      }
    },
  };
}

/** The client the assistant uses: its time limits are the business's. */
export function createAiClientFromSettings(
  settings: Pick<BusinessConfig, "modelTimeLimits">,
  args: { model: LanguageModelV4; log?: PinoLike; maxAnswerTokens?: number }
): IAiClient {
  const { perCallSeconds, totalSeconds } = settings.modelTimeLimits;
  return createAiClient({
    ...args,
    limits: { callMs: perCallSeconds * 1000, totalMs: totalSeconds * 1000 },
  });
}
