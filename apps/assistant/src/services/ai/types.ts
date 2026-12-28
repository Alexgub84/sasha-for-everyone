import type { ToolSet } from "ai";

export interface AiMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AiToolCall {
  toolName: string;
  args: unknown;
  result?: unknown;
}

export interface AiUsage {
  promptTokens: number;
  completionTokens: number;
  cacheReadInputTokens?: number;
  cacheCreationInputTokens?: number;
}

export interface AiResponse {
  text: string;
  toolCalls: AiToolCall[];
  usage: AiUsage | null;
  /**
   * The model id that actually produced this response (e.g.
   * "claude-sonnet-4-6", "gpt-5.4-mini"). Set by `real.ts` from the underlying
   * model. Lets the handler log the true model on a failover turn instead of
   * the configured primary `AI_MODEL_ID`. Optional — fakes/legacy callers omit it.
   */
  modelId?: string;
  /**
   * Which leg of the failover router served this turn. Set ONLY by
   * `createFailoverAiClient`; `real.ts` leaves it undefined (it is
   * provider-neutral and unaware of primary/secondary roles).
   */
  servedBy?: "primary" | "secondary";
}

export type AiToolChoice = "auto" | "required" | "none";

export interface IAiClient {
  chat(args: {
    messages: AiMessage[];
    tools?: ToolSet;
    systemPrompt: string;
    temperature?: number;
    maxRetries?: number;
    maxSteps?: number;
    /**
     * "auto" (default): model decides whether to call a tool.
     * "required": model MUST call a tool. Use for scenarios where calling
     *   the calendar tools is non-negotiable (e.g. booking quality eval).
     * "none": model is forbidden from calling any tool.
     */
    toolChoice?: AiToolChoice;
  }): Promise<AiResponse>;
}
