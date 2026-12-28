/**
 * Every call to the AI model goes through one counted path: it is a row in
 * `ai_calls` and part of the day's token budget.
 */
import { readFileSync, readdirSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { z } from "zod";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXED_MESSAGES } from "../../src/messages.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import type { BotModule, Shared } from "../../src/modules/types.js";
import {
  CUSTOMER,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

/** What the fake model says each request cost: 50 in and 20 out. */
const PER_CALL = 70;
const OTHER = "972500000022";
const HELLO = "Hello, do you prune fruit trees?";

let outside: Outside;
let running: Running;
/** Every request that reached the model, the language question included. */
let requests: number;

beforeEach(() => {
  outside = stubOutside();
  requests = 0;
  const provider = globalThis.fetch;
  vi.stubGlobal("fetch", (input: unknown, init?: RequestInit) => {
    if (String(input).includes("api.anthropic.com")) requests += 1;
    return provider(input as string, init);
  });
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

const start = async (budget: number): Promise<void> => {
  running = await startAssistant({
    env: { AI_DAILY_TOKEN_BUDGET: String(budget) },
  });
};
/** Says it and waits until the message was handled to its end. */
async function say(text: string, from?: string): Promise<void> {
  await running.say(text, from);
  await vi.waitFor(
    async () => {
      const open = await running.database
        .sql`select 1 from inbound_messages where done_at is null`;
      expect(open).toHaveLength(0);
    },
    { timeout: 10_000 }
  );
}
const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
const rows = () =>
  running.database.sql`
    select response_text, conversation_id, chat_id, request_id,
           prompt_tokens + completion_tokens as tokens
    from ai_calls order by id`;
/** A first message that needs the language question, an answer and a rewrite. */
const threeCalls = () => {
  outside.answers = [{ text: "Use the tool." }, { text: "Yes, we do." }];
};

describe("every call to the model", () => {
  it("every request to the model is recorded and counted", async () => {
    await start(3 * PER_CALL);
    threeCalls();
    await say(HELLO);

    expect(sentTo(CUSTOMER)).toEqual(["Yes, we do."]);
    expect(requests).toBe(3);
    const made = await rows();
    expect(made.map((r) => r["response_text"])).toEqual([
      "en",
      "Use the tool.",
      "Yes, we do.",
    ]);
    expect(made.map((r) => r["tokens"])).toEqual([
      PER_CALL,
      PER_CALL,
      PER_CALL,
    ]);
    expect(new Set(made.map((r) => r["request_id"])).size).toBe(3);
    expect(new Set(made.map((r) => r["conversation_id"])).size).toBe(1);
    expect(new Set(made.map((r) => r["chat_id"])).size).toBe(1);

    // Exactly the three calls fill the budget.
    await say("And on Sunday?");
    expect(sentTo(CUSTOMER)[1]).toBe(FIXED_MESSAGES.busy.en);
    expect(requests).toBe(3);
    expect(await rows()).toHaveLength(3);
  });

  it("is counted once: one token under the budget still answers", async () => {
    await start(3 * PER_CALL + 1);
    threeCalls();
    await say(HELLO);
    await say("And on Sunday?");
    expect(sentTo(CUSTOMER)[1]).toBe("Happy to help.");
    expect(requests).toBe(4);
  });

  it("asks no language question once the day's budget is spent", async () => {
    await start(PER_CALL);
    await say(HELLO);
    // The language question alone spent the budget.
    expect(sentTo(CUSTOMER)).toEqual([FIXED_MESSAGES.busy.en]);
    expect(requests).toBe(1);

    await say(HELLO, OTHER);
    expect(sentTo(OTHER)).toEqual([FIXED_MESSAGES.busy.en]);
    expect(requests).toBe(1);
    expect(await rows()).toHaveLength(1);
  });

  it("still answers and counts when its row cannot be written", async () => {
    await start(2 * PER_CALL);
    await running.database
      .sql`alter table ai_calls add constraint no_rows check (false)`;
    await say(HELLO);
    expect(sentTo(CUSTOMER)).toEqual(["Happy to help."]);
    expect(await rows()).toHaveLength(0);
    expect(running.log.join("")).toContain("ai call record");

    await say("And on Sunday?");
    expect(sentTo(CUSTOMER)[1]).toBe(FIXED_MESSAGES.busy.en);
    expect(requests).toBe(2);
  });
});

// Only the answer of a turn feeds the pause, as before the calls were counted.
describe("the pause after repeated model failures", () => {
  /** The model refuses the next `times` answers. */
  const failing = (times: number) =>
    Array.from({ length: times }, () => ({ status: 400 }));
  const pausingAfter = async (
    threshold: number,
    deps: Parameters<typeof startAssistant>[0] = {}
  ): Promise<void> => {
    running = await startAssistant({
      ...deps,
      env: { AI_CIRCUIT_BREAKER_THRESHOLD: String(threshold) },
    });
  };
  const customer = (n: number) => `9725000001${String(n).padStart(2, "0")}`;

  it("opens at the threshold though the language question is answered", async () => {
    await pausingAfter(3);
    outside.answers = failing(6);
    for (let n = 0; n < 6; n += 1) await say(HELLO, customer(n));

    expect(outside.asked).toHaveLength(3);
    // Three language questions, three answers, and then nothing at all.
    expect(requests).toBe(6);
    expect(sentTo(customer(5))).toEqual([FIXED_MESSAGES.busy.en]);
  });

  it("stays open when a language question is answered during it", async () => {
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    let asking = false;
    const provider = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
      if (String(init?.body).includes("Detect the language")) {
        asking = true;
        await held;
      }
      return provider(input as string, init);
    });
    await pausingAfter(1);
    outside.answers = failing(1);

    await running.say(HELLO, OTHER);
    await vi.waitFor(() => expect(asking).toBe(true), { timeout: 10_000 });
    // While that question waits, another answer fails and opens the pause.
    await running.say("כמה עולה גיזום?");
    await vi.waitFor(() => expect(sentTo(CUSTOMER)).toHaveLength(1), {
      timeout: 10_000,
    });
    release();
    await vi.waitFor(() => expect(sentTo(OTHER)).toHaveLength(1), {
      timeout: 10_000,
    });

    expect(sentTo(OTHER)).toEqual([FIXED_MESSAGES.busy.en]);
    expect(outside.asked).toHaveLength(1);
    expect(await rows()).toHaveLength(1);
  });

  it("is reset, as before, by a turn whose failed answer heard a stop", async () => {
    await pausingAfter(2);
    outside.answers = [
      ...failing(1),
      { tool: "record_stop_request" },
      ...failing(1),
    ];
    await say("כמה עולה גיזום?", customer(1));
    await say("בבקשה בלי עוד הודעות מכם", customer(2));
    expect(sentTo(customer(2))).toEqual([FIXED_MESSAGES.stopped.he]);
    // The turn is kept in the record, with no tokens.
    const made = await rows();
    expect(made.map((r) => [r["response_text"], r["tokens"]])).toEqual([
      [FIXED_MESSAGES.stopped.he, 0],
    ]);

    await say("כמה עולה גיזום?", customer(3));
    expect(sentTo(customer(3))).toEqual(["Happy to help."]);
  });

  /** A module that sends nothing itself and keeps what it was given. */
  let shared!: Shared;
  const reminders: BotModule = {
    id: "reminders",
    version: "1",
    dataSchema: z.unknown(),
    promptOrder: 900,
    channels: [],
    toolNames: {},
    systemPromptFragment: () => null,
    start: (given) => {
      shared = given;
      return {};
    },
  };
  const withModule = { deps: { modules: [...ALL_MODULES, reminders] } };
  /** A module asks the model, in the only conversation there is. */
  const moduleAsks = async (): Promise<void> => {
    const [session] = await running.database
      .sql`select key, conversation_id, chat_id from sessions limit 1`;
    await shared.aiClient.chat({
      messages: [{ role: "user", content: "Remind them." }],
      systemPrompt: "You write reminders.",
      call: {
        sessionKey: session!["key"],
        conversationId: session!["conversation_id"],
        chatId: session!["chat_id"],
      },
    });
  };

  it("records a module's call and counts it against the day's budget", async () => {
    running = await startAssistant({
      ...withModule,
      env: { AI_DAILY_TOKEN_BUDGET: String(2 * PER_CALL) },
    });
    await say("כמה עולה גיזום?");
    await moduleAsks();
    expect((await rows()).map((r) => r["tokens"])).toEqual([
      PER_CALL,
      PER_CALL,
    ]);

    await say("ומחר?");
    expect(sentTo(CUSTOMER)[1]).toBe(FIXED_MESSAGES.busy.he);
    expect(requests).toBe(2);
  });

  it("does not reset the count of failures for a module's call", async () => {
    await pausingAfter(2, withModule);
    outside.answers = [...failing(1), { text: "Reminder." }, ...failing(1)];
    await say("כמה עולה גיזום?", customer(1));
    await moduleAsks();
    await say("כמה עולה גיזום?", customer(2));

    await say("כמה עולה גיזום?", customer(3));
    expect(sentTo(customer(3))).toEqual([FIXED_MESSAGES.busy.he]);
    expect(requests).toBe(3);
  });
});

// The type of `HandlerDeps.aiClient` stops a raw client where one is expected.
// These stop a new way to the model from being made beside it.
describe("the only way to the model", () => {
  const root = fileURLToPath(new URL("../../../../", import.meta.url));
  const sources = ["apps", "packages"].flatMap((group) =>
    readdirSync(join(root, group)).flatMap((name) => {
      const src = join(root, group, name, "src");
      let files: string[];
      try {
        files = readdirSync(src, { recursive: true }) as string[];
      } catch {
        return [];
      }
      return files
        .filter((f) => /\.tsx?$/.test(f) && !/\.test\.tsx?$/.test(f))
        .map((f) => {
          const path = join(src, f);
          return {
            file: relative(root, path),
            text: readFileSync(path, "utf8"),
          };
        });
    })
  );
  const A = "apps/assistant/src/";
  const REAL = `${A}services/ai/real.ts`;

  /** Every import of a file: what from, and the names that exist when run. */
  function imports(text: string): { from: string; names: string[] }[] {
    const found: { from: string; names: string[] }[] = [];
    const visit = (node: ts.Node): void => {
      if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) {
        const from = node.moduleSpecifier;
        if (from && ts.isStringLiteral(from)) {
          const clause = ts.isImportDeclaration(node)
            ? node.importClause
            : undefined;
          const list = ts.isImportDeclaration(node)
            ? clause?.namedBindings
            : node.exportClause;
          const typeOnly = ts.isImportDeclaration(node)
            ? clause?.isTypeOnly
            : node.isTypeOnly;
          let names = ["*"];
          if (
            list &&
            (ts.isNamedImports(list) || ts.isNamedExports(list)) &&
            !clause?.name
          ) {
            names = list.elements
              .filter((e) => !e.isTypeOnly)
              .map((e) => (e.propertyName ?? e.name).text);
          }
          if (!typeOnly) found.push({ from: from.text, names });
        }
      }
      if (
        ts.isCallExpression(node) &&
        (node.expression.kind === ts.SyntaxKind.ImportKeyword ||
          node.expression.getText() === "require")
      ) {
        const from = node.arguments[0];
        if (from && ts.isStringLiteral(from)) {
          found.push({ from: from.text, names: ["*"] });
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(ts.createSourceFile("f.ts", text, ts.ScriptTarget.Latest, true));
    return found;
  }

  const filesWhere = (
    test: (source: { file: string; text: string }) => boolean
  ): string[] =>
    sources
      .filter(test)
      .map((s) => s.file)
      .sort();

  it("only the counted path calls the model", () => {
    expect(sources.map((s) => s.file)).toContain(REAL);
    // What may be taken from the AI library anywhere: nothing that calls out.
    const harmless = ["tool", "jsonSchema", "APICallError", "RetryError"];
    const calling = sources.flatMap(({ file, text }) =>
      imports(text)
        .filter((i) => i.from === "ai")
        .flatMap((i) => i.names)
        .filter((name) => !harmless.includes(name))
        .map((name) => `${file}: ${name}`)
    );
    expect(calling.sort()).toEqual([
      `${REAL}: generateText`,
      `${REAL}: stepCountIs`,
      `${REAL}: wrapLanguageModel`,
      // Voice to text is billed by the minute and is not counted.
      `${A}services/transcription.ts: experimental_transcribe`,
    ]);

    // Nor a provider's own package, its address or the model used directly.
    expect(
      filesWhere((s) =>
        imports(s.text).some((i) =>
          /^@ai-sdk\/(?!provider$)|^@anthropic-ai\/|^openai($|\/)/.test(i.from)
        )
      )
    ).toEqual([`${A}app.ts`]);
    expect(
      filesWhere((s) =>
        /api\.(anthropic|openai)\.com|\/v1\/messages|chat\/completions/.test(
          s.text
        )
      )
    ).toEqual([]);
    expect(filesWhere((s) => /\.do(Generate|Stream)\(/.test(s.text))).toEqual([
      REAL,
    ]);
  });

  it("a raw client is made and held only where it is wrapped", () => {
    const importing = (end: string, name?: string) =>
      filesWhere((s) =>
        imports(s.text).some(
          (i) => i.from.endsWith(end) && (!name || i.names.includes(name))
        )
      );
    expect(importing("ai/real.js")).toEqual([`${A}app.ts`]);
    // The raw client's type, also as a type-only import.
    expect(
      filesWhere(
        (s) =>
          !s.file.startsWith(`${A}services/ai/`) && /\bIAiClient\b/.test(s.text)
      )
    ).toEqual([`${A}app.ts`, `${A}services/ai-call-log.ts`]);
    // Nor passed off as the counted one by a cast.
    expect(filesWhere((s) => /\bas ICountedAiClient\b/.test(s.text))).toEqual([
      `${A}app.ts`,
      `${A}services/ai-call-log.ts`,
    ]);

    const app = sources.find((s) => s.file === `${A}app.ts`)!.text;
    // Declared once and used once, inside the counting.
    expect(app.match(/\bbuildAiClient\(/g)).toHaveLength(2);
    expect(app).toMatch(/countedAiClient\(\{\s*ai: buildAiClient\(/);
    // Only inside buildAiClient: the first provider and the second.
    expect(app.match(/\bcreateAiClientFromSettings\(/g)).toHaveLength(2);
  });
});
