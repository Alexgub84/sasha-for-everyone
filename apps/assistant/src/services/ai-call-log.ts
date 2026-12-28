import { randomUUID } from "node:crypto";
import { aiCalls } from "@sasha/db/schema";
import type { DbClient } from "@sasha/db/client";
import { guard } from "@sasha/db/errors";
import type { IAiClient, AiResponse } from "./ai/types.js";
import type { IBudgetGuard } from "./budget/types.js";
import type { PinoLike } from "../modules/types.js";
import { safeError } from "../utils/safe-error.js";

export type AiCall = typeof aiCalls.$inferInsert;

/**
 * Every model call, kept in the database (not in a log): what she was told,
 * what she answered and what it cost.
 */
export async function recordAiCall(db: DbClient, call: AiCall): Promise<void> {
  await guard("recordAiCall", () => db.insert(aiCalls).values(call));
}

/** Whose conversation a call belongs to. */
export interface CallContext {
  sessionKey: string;
  conversationId: string | null;
  chatId: string;
}

declare const counted: unique symbol;

/**
 * The only client the assistant is given. A raw `IAiClient` is not assignable
 * to it, so a call that is not counted does not type check.
 */
export interface ICountedAiClient {
  readonly [counted]: true;
  chat(
    args: Parameters<IAiClient["chat"]>[0] & { call: CallContext }
  ): Promise<AiResponse>;
}

/**
 * Counts and records every answer of `ai`. It never touches the pause after
 * failures: the handler says how the answer of a turn went. A call that fails
 * has no usage to count. A row that cannot be written is logged and the answer is kept.
 */
export function countedAiClient({
  ai,
  db,
  budgetGuard,
  log,
}: {
  ai: IAiClient;
  db: DbClient;
  budgetGuard: IBudgetGuard;
  log: PinoLike;
}): ICountedAiClient {
  const chat: ICountedAiClient["chat"] = async ({ call, ...args }) => {
    const started = Date.now();
    const response = await ai.chat(args);
    const usage = response.usage;
    budgetGuard.recordTokens(
      (usage?.promptTokens ?? 0) + (usage?.completionTokens ?? 0)
    );
    try {
      await recordAiCall(db, {
        sessionKey: call.sessionKey,
        conversationId: call.conversationId,
        chatId: call.chatId,
        requestId: randomUUID(),
        model: response.modelId ?? "unknown",
        systemPrompt: args.systemPrompt,
        messages: args.messages,
        responseText: response.text,
        toolCalls: response.toolCalls.map((c) => ({
          toolName: c.toolName,
          args: c.args,
        })),
        promptTokens: usage?.promptTokens ?? 0,
        completionTokens: usage?.completionTokens ?? 0,
        cacheReadInputTokens: usage?.cacheReadInputTokens ?? 0,
        cacheCreationInputTokens: usage?.cacheCreationInputTokens ?? 0,
        latencyMs: Date.now() - started,
        createdAt: new Date(),
      });
    } catch (err) {
      log.warn(
        { step: "ai call record", error: safeError(err) },
        "step failed"
      );
    }
    return response;
  };
  return { chat } as ICountedAiClient;
}
