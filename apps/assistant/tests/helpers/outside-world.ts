/**
 * Everything outside this computer: WhatsApp and the AI providers, replaced at
 * `fetch`. All of our own code runs as it does live, on a real Postgres.
 */
import { createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadBusinessConfig } from "@sasha/business-config";
import type { FastifyInstance } from "fastify";
import { vi } from "vitest";
import {
  createTestDb,
  type TestDb,
} from "../../../../packages/db/tests/test-db.js";
import { buildApp, type AppDeps } from "../../src/app.js";
import { parseConfig } from "../../src/config.js";

export const APP_SECRET = "test-app-secret";
export const PHONE_ID = "100000000000001";
export const CUSTOMER = "972500000021";

export const ENV = {
  DATABASE_URL: "postgresql://unused@localhost/unused",
  AI_API_KEY: "test-key",
  META_WA_TOKEN: "test-token",
  META_APP_SECRET: APP_SECRET,
  META_PHONE_NUMBER_ID: PHONE_ID,
  META_WEBHOOK_VERIFY_TOKEN: "test-verify",
  INBOUND_DEBOUNCE_MS: "0",
};

export function exampleBusiness(name: string) {
  return loadBusinessConfig({
    path: fileURLToPath(
      new URL(`../../../../examples/${name}.yaml`, import.meta.url)
    ),
  });
}

export interface ModelAnswer {
  text?: string;
  tool?: string;
  /** Several tool calls in one answer. */
  tools?: { tool: string; input?: Record<string, unknown> }[];
  input?: Record<string, unknown>;
  /** Never answers: the request ends only when it is given up. */
  hang?: boolean;
  /** Fails with this HTTP status. */
  status?: number;
  /** Runs while the model is "thinking". */
  before?: () => Promise<void>;
}

export interface Outside {
  /**
   * What was sent to WhatsApp, in order. `text` is what the person reads: of a
   * template, the value put into it.
   */
  sent: { to: string; type: string; text: string; template?: string }[];
  /** The conversation requests the model got. */
  asked: {
    system: string;
    tools: string[];
    last: string;
    all: string;
    maxTokens: number;
  }[];
  answers: ModelAnswer[];
  /** Numbers WhatsApp refuses to take a message for. */
  refuses: string[];
  /** When set, every request to the model ends like this. */
  down: ModelAnswer | null;
  /** How often the second provider was asked. */
  second: number;
  transcript: string;
  /** The language hint of each voice note sent to be transcribed. */
  hints: (string | null)[];
}

const json = (status: number, body: unknown): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", "retry-after-ms": "0" },
  });

export function stubOutside(): Outside {
  const outside: Outside = {
    sent: [],
    asked: [],
    answers: [],
    refuses: [],
    down: null,
    second: 0,
    transcript: "",
    hints: [],
  };
  vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
    const url = String(input instanceof Request ? input.url : input);
    if (url.includes("graph.facebook.com") && url.endsWith("/messages")) {
      const body = JSON.parse(String(init?.body));
      if (outside.refuses.includes(body.to)) {
        return json(400, { error: { code: 131000, message: "refused" } });
      }
      outside.sent.push({
        to: body.to,
        type: body.type,
        text:
          body.text?.body ??
          body.template?.components?.[0]?.parameters[0]?.text,
        ...(body.template ? { template: body.template.name } : {}),
      });
      return json(200, { messages: [{ id: `wamid.${outside.sent.length}` }] });
    }
    if (url.includes("graph.facebook.com")) {
      return json(200, {
        url: "https://media.example.com/voice",
        mime_type: "audio/ogg",
      });
    }
    if (url.startsWith("https://media.example.com/")) {
      return new Response(new Uint8Array([79, 103, 103, 83, 0, 0]));
    }
    if (url.includes("/audio/transcriptions")) {
      const form = init?.body as FormData;
      outside.hints.push(form.get("language") as string | null);
      return json(200, { text: outside.transcript });
    }
    if (url.includes("api.anthropic.com")) {
      const body = JSON.parse(String(init?.body));
      const system = (body.system ?? [])
        .map((s: { text: string }) => s.text)
        .join("\n");
      const content = body.messages.at(-1).content;
      const last =
        typeof content === "string"
          ? content
          : content.map((c: { text?: string }) => c.text ?? "").join("");
      let answer: ModelAnswer;
      if (outside.down) {
        answer = outside.down;
      } else if (system.startsWith("Detect the language")) {
        const code = /[\u0590-\u05FF]/.test(last) ? "he" : "en";
        answer = { text: /[\u0E00-\u0E7F]/.test(last) ? "th" : code };
      } else {
        outside.asked.push({
          system,
          tools: (body.tools ?? []).map((t: { name: string }) => t.name),
          last,
          all: JSON.stringify(body.messages),
          maxTokens: body.max_tokens,
        });
        answer = outside.answers.shift() ?? { text: "Happy to help." };
      }
      await answer.before?.();
      if (answer.status) {
        return json(answer.status, {
          type: "error",
          error: { type: "overloaded_error", message: "overloaded" },
        });
      }
      if (answer.hang) {
        return new Promise<Response>((_, reject) =>
          init?.signal?.addEventListener("abort", () =>
            reject(init.signal!.reason)
          )
        );
      }
      const calls =
        answer.tools ??
        (answer.tool ? [{ tool: answer.tool, input: answer.input }] : []);
      return json(200, {
        id: "msg_1",
        type: "message",
        role: "assistant",
        model: "claude-test",
        content: calls.length
          ? calls.map((c, i) => ({
              type: "tool_use",
              id: `toolu_${i + 1}`,
              name: c.tool,
              input: c.input ?? {},
            }))
          : [{ type: "text", text: answer.text ?? "" }],
        stop_reason: calls.length ? "tool_use" : "end_turn",
        stop_sequence: null,
        usage: { input_tokens: 50, output_tokens: 20 },
      });
    }
    if (url.includes("api.openai.com/v1/responses")) {
      outside.second += 1;
      return json(200, {
        id: "resp_1",
        object: "response",
        created_at: 0,
        model: "second",
        status: "completed",
        output: [
          {
            type: "message",
            id: "msg_2",
            role: "assistant",
            status: "completed",
            content: [
              {
                type: "output_text",
                text: "From the second model.",
                annotations: [],
              },
            ],
          },
        ],
        usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
      });
    }
    throw new Error("a call to an address no test knows");
  });
  return outside;
}

export interface Running {
  app: FastifyInstance;
  database: TestDb;
  log: string[];
  /** One message as Meta delivers it, signed. */
  receive(message: Record<string, unknown>, id?: string): Promise<number>;
  say(text: string, from?: string): Promise<number>;
  stop(): Promise<void>;
}

let ids = 0;

/** A request as Meta makes it, signed with the app secret. */
export function signedDelivery(value: Record<string, unknown>) {
  const payload = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: PHONE_ID },
              ...value,
            },
          },
        ],
      },
    ],
  });
  const signature =
    "sha256=" + createHmac("sha256", APP_SECRET).update(payload).digest("hex");
  return {
    method: "POST" as const,
    url: "/webhook/meta",
    payload,
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": signature,
    },
  };
}

export async function startAssistant(
  options: {
    business?: string;
    env?: Record<string, string>;
    deps?: Partial<AppDeps>;
  } = {}
): Promise<Running> {
  const database = await createTestDb();
  const log: string[] = [];
  const app = await buildApp({
    config: parseConfig({ ...ENV, ...options.env }),
    business: exampleBusiness(options.business ?? "garden-care"),
    database,
    logStream: { write: (line) => void log.push(line) },
    ...options.deps,
  });
  const receive: Running["receive"] = async (message, id) => {
    const response = await app.inject(
      signedDelivery({
        contacts: [{ wa_id: message["from"], profile: { name: "Rina Sela" } }],
        messages: [
          {
            from: CUSTOMER,
            id: id ?? `wamid.in.${++ids}`,
            timestamp: String(Math.floor(Date.now() / 1000)),
            ...message,
          },
        ],
      })
    );
    return response.statusCode;
  };
  return {
    app,
    database,
    log,
    receive,
    say: (text, from = CUSTOMER) =>
      receive({ type: "text", text: { body: text }, from }),
    async stop() {
      await app.close();
      await database.drop().catch(() => {});
    },
  };
}
