import type { IAiClient, AiResponse, AiToolCall } from "./types.js";

interface FakeAiCall {
  systemPrompt: string;
  messages: unknown[];
  tools: string[];
}

export interface FakeAiClient extends IAiClient {
  setNextResponse(r: Partial<AiResponse>): void;
  setNextError(err: Error): void;
  getCallHistory(): FakeAiCall[];
  clearCallHistory(): void;
}

export function createFakeAiClient(): FakeAiClient {
  let nextResponse: Partial<AiResponse> = {
    text: "Fake AI response.",
    toolCalls: [],
    usage: null,
  };
  let nextError: Error | null = null;
  const callHistory: FakeAiCall[] = [];

  return {
    setNextResponse(r) {
      nextResponse = r;
      nextError = null;
    },
    setNextError(err) {
      nextError = err;
    },
    getCallHistory() {
      return callHistory;
    },
    clearCallHistory() {
      callHistory.length = 0;
    },
    async chat({ messages, tools, systemPrompt }) {
      callHistory.push({
        systemPrompt,
        messages,
        tools: tools ? Object.keys(tools) : [],
      });

      if (nextError) {
        const err = nextError;
        nextError = null;
        throw err;
      }

      const toolCalls: AiToolCall[] = nextResponse.toolCalls ?? [];
      return {
        text: nextResponse.text ?? "",
        toolCalls,
        usage: nextResponse.usage ?? null,
      };
    },
  };
}
