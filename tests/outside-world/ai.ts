/**
 * The AI model. A test scripts what it says, in order.
 *
 * Read on 2026-12-26:
 * https://platform.claude.com/docs/en/api/messages
 * https://platform.claude.com/docs/en/api/errors
 * https://platform.claude.com/docs/en/api/rate-limits
 * https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons
 * https://developers.openai.com/api/reference/resources/responses/methods/create
 * https://developers.openai.com/api/docs/guides/error-codes
 * https://developers.openai.com/api/docs/guides/rate-limits
 *
 * What this fake does not do:
 * - read the request: a wrong model name, tool schema or message order passes
 * - streaming, prompt caching, token counting (the numbers are fixed)
 * - check the key
 */
import {
  failures,
  type Answer,
  type Request,
  type Service,
} from "./service.js";

type Step = { text: string } | { tool: string; input: Record<string, unknown> };

const usage = { input_tokens: 10, output_tokens: 5 };

const isAnthropic = (request: Request): boolean =>
  request.url.hostname === "api.anthropic.com";

function anthropic(model: string, content: object[], stop: string): Answer {
  return {
    status: 200,
    body: {
      id: "msg_1",
      type: "message",
      role: "assistant",
      model,
      content,
      stop_reason: stop,
      stop_sequence: null,
      usage,
    },
  };
}

function openai(model: string, output: object[], cut?: string): Answer {
  return {
    status: 200,
    body: {
      id: "resp_1",
      object: "response",
      created_at: 1_700_000_000,
      model,
      status: cut ? "incomplete" : "completed",
      incomplete_details: cut ? { reason: cut } : null,
      output,
      usage,
    },
  };
}

export function aiFake(problem: (text: string) => void): Service & {
  reply: (text: string) => void;
  callTool: (name: string, input: Record<string, unknown>) => void;
  failNext: ReturnType<typeof failures>["failNext"];
} {
  const script: Step[] = [];
  const failing = failures();
  let calls = 0;

  return {
    reply: (text) => script.push({ text }),
    callTool: (tool, input) => script.push({ tool, input }),
    failNext: failing.failNext,
    takeFailure: failing.take,
    reset() {
      script.length = 0;
      failing.clear();
    },
    handles: ({ url }) =>
      (url.hostname === "api.anthropic.com" &&
        url.pathname === "/v1/messages") ||
      (url.hostname === "api.openai.com" && url.pathname === "/v1/responses"),
    error(kind, request) {
      if (kind === "refusal") {
        const { model } = request.body as { model: string };
        return isAnthropic(request)
          ? anthropic(model, [], "refusal")
          : openai(model, [], "content_filter");
      }
      if (kind === "overloaded") {
        return isAnthropic(request)
          ? {
              status: 529,
              headers: { "request-id": "req_made_up" },
              body: {
                type: "error",
                error: { type: "overloaded_error", message: "Overloaded" },
              },
            }
          : {
              status: 503,
              body: { error: { message: "Overloaded", type: "server_error" } },
            };
      }
      const message = "Rate limit reached";
      return {
        status: 429,
        headers: isAnthropic(request)
          ? {
              "retry-after": "0",
              "request-id": "req_made_up",
              "anthropic-ratelimit-requests-limit": "50",
              "anthropic-ratelimit-requests-remaining": "0",
              "anthropic-ratelimit-requests-reset": "2030-01-01T00:00:00Z",
            }
          : {
              "retry-after": "0",
              "x-ratelimit-limit-requests": "60",
              "x-ratelimit-remaining-requests": "0",
              "x-ratelimit-reset-requests": "1s",
            },
        body: isAnthropic(request)
          ? { type: "error", error: { type: "rate_limit_error", message } }
          : {
              error: {
                message,
                type: "requests",
                param: null,
                code: "rate_limit_exceeded",
              },
            },
      };
    },
    answer(request) {
      const { model } = request.body as { model: string };
      const step = script.shift();
      if (!step) {
        problem("a model call with no scripted answer");
        return { status: 400, body: { error: { message: "not scripted" } } };
      }
      const id = `call_${++calls}`;
      if (isAnthropic(request)) {
        return "text" in step
          ? anthropic(model, [{ type: "text", text: step.text }], "end_turn")
          : anthropic(
              model,
              [{ type: "tool_use", id, name: step.tool, input: step.input }],
              "tool_use"
            );
      }
      return openai(model, [
        "text" in step
          ? {
              type: "message",
              id: "msg_1",
              role: "assistant",
              status: "completed",
              content: [
                { type: "output_text", text: step.text, annotations: [] },
              ],
            }
          : {
              type: "function_call",
              id: `fc_${calls}`,
              call_id: id,
              name: step.tool,
              arguments: JSON.stringify(step.input),
            },
      ]);
    },
  };
}
