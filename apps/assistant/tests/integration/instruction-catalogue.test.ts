/**
 * Every word put before the model is an entry of the catalogue, and the
 * catalogue is copied into the database so that it can be read there.
 */
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { enforceForbiddenTerms } from "../../src/conversation/forbidden-terms.js";
import { catalogue } from "../../src/conversation/catalogue.js";
import { gatherModuleTools } from "../../src/conversation/gather-tools.js";
import { buildSystemPrompt } from "../../src/conversation/system-prompt.js";
import { resolveBusinessForRuntime } from "../../src/business-config/resolve.js";
import { FIXED_MESSAGES } from "../../src/messages.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import type { BotModule, ChannelKind, Lang } from "../../src/modules/types.js";
import { createRequestRecorder } from "../../src/modules/owner-request/index.js";
import { buildIntroduction } from "../../src/modules/persona-identity/prompt.js";
import { createSessionCloser } from "../../src/modules/session-close/index.js";
import { createStopRecorder } from "../../src/modules/stop-request/index.js";
import {
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

/**
 * While `on`, an entry renders as its values alone, without one word of its
 * own. What the model is then given is our values, and anything that did not
 * come from the catalogue.
 */
const bare = vi.hoisted(() => ({ on: false, rendered: new Set<string>() }));
vi.mock("../../src/conversation/instruction.js", async (original) => {
  const real =
    await original<typeof import("../../src/conversation/instruction.js")>();
  const names = (text: string): string =>
    ` ${(text.match(/\{\w+\}/g) ?? []).join(" ")} `;
  return {
    ...real,
    render: (
      ...[entry, lang, values, gender]: Parameters<typeof real.render>
    ) => {
      bare.rendered.add(entry.key);
      if (!bare.on) return real.render(entry, lang, values, gender);
      return real.render(
        {
          ...entry,
          en: names(real.templateOf(entry, "en")),
          ...(entry.he ? { he: names(real.templateOf(entry, "he")) } : {}),
        },
        lang,
        values,
        gender
      );
    },
  };
});

/** Every time the program set out to copy its texts. */
const copies = vi.hoisted((): Promise<void>[] => []);
vi.mock("@sasha/db/instruction-defaults", async (original) => {
  const real =
    await original<typeof import("@sasha/db/instruction-defaults")>();
  return {
    syncInstructionDefaults: (
      ...args: Parameters<typeof real.syncInstructionDefaults>
    ) => {
      const copy = real.syncInstructionDefaults(...args);
      copies.push(copy);
      return copy;
    },
  };
});

const EXAMPLES = ["dentist", "garden-care", "nail-salon", "required-only"];
const CHANNELS: ChannelKind[] = ["customer", "owner", "worker"];
const LANGS: Lang[] = ["he", "en", "ar", "ru"];
/** The names of settings that she may be told of. */
const KEYS = ["workAnswer", "redirectGoal", "eventNextStep"];
const LANGUAGE_NAMES = ["English", "Hebrew", "Arabic", "Russian", "Thai"];

/** Every text in a value of any shape. */
function strings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (value instanceof Map) return strings([...value.values()]);
  if (!value || typeof value !== "object") return [];
  return Object.values(value).flatMap(strings);
}

/** Letters left once the tags and the values we know of are taken away. */
function outsiders(texts: string[], values: unknown[]): string[] {
  const known = [...strings(values), ...LANGUAGE_NAMES, ...KEYS]
    .flatMap((v) => [v, JSON.stringify(v).slice(1, -1), ...v.split("\n")])
    .filter((v) => /\p{L}/u.test(v))
    .sort((a, b) => b.length - a.length);
  return texts.flatMap((text) => {
    let rest = text.replace(
      /<\/?(?:data|user_message|turn_context)(?: field="[\w-]+")?>/g,
      " "
    );
    // As whole words: "he" also sits inside "the".
    for (const value of known) {
      const literal = value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      rest = rest.replace(
        new RegExp(`(?<!\\p{L})${literal}(?!\\p{L})`, "gu"),
        " "
      );
    }
    return /\p{L}/u.test(rest) ? [rest.trim()] : [];
  });
}

const two = (word: string) => ({ en: `${word} en`, he: `${word} he` });

/** The settings that take the other side of every condition of a text. */
function variants(name: string) {
  const config = exampleBusiness(name);
  const base = resolveBusinessForRuntime(config);
  const patched = (changes: Record<string, object | null>) => {
    const enabledModules = new Map(base.enabledModules);
    for (const [id, change] of Object.entries(changes)) {
      if (change === null) enabledModules.delete(id);
      else {
        const was = enabledModules.get(id) as object | undefined;
        enabledModules.set(id, { ...was, ...change });
      }
    }
    return { ...base, enabledModules };
  };
  const full = (
    selfGender: "feminine" | "masculine",
    tone: "casual" | "balanced" | "crisp"
  ) =>
    patched({
      "persona-identity": {
        name: two("Noa"),
        operator: two("Dana"),
        operatorRole: two("Gardener"),
        operatorGender: selfGender,
        selfGender,
        workAnswer: two("Portfolio"),
      },
      "persona-rules": { tone },
      "safety-rails": { redirectGoal: two("Gardens") },
      "customer-memory": {
        eventName: two("Fair"),
        eventNextStep: two("Tickets"),
      },
      "core-identity": {
        displayName: two("Shop"),
        brandVoice: "calm",
        description: two("Flowers"),
      },
    });
  return {
    config,
    businesses: [
      base,
      full("feminine", "casual"),
      full("masculine", "balanced"),
      full("masculine", "crisp"),
      patched({ "safety-rails": { redirectGoal: two("Gardens") } }),
      patched({
        "persona-identity": null,
        "customer-memory": { operatorName: undefined },
      }),
    ],
  };
}

const LINKS = {
  id: "links",
  version: "1",
  dataSchema: z.object({}),
  required: true,
  promptOrder: 90,
  channels: CHANNELS,
  toolNames: {},
  systemPromptFragment: () => null,
  urlRules: () => "https://example.com",
} as unknown as BotModule;

const STATES = [
  {},
  { knownCustomer: { name: "Rina" } },
  { knownCustomer: { email: "rina@example.com" }, eventDate: "1.2" },
];

describe("completeness", () => {
  afterEach(() => void (bare.on = false));

  const log = { debug() {}, info() {}, warn() {}, error() {} };

  /** What a tool answers, and a rewrite asks, when something is wrong. */
  it("the answers of a failed tool and the request for a rewrite", async () => {
    bare.on = true;
    const config = exampleBusiness("garden-care");
    const fail = (): never => {
      throw new Error("no");
    };
    const tools = gatherModuleTools({
      business: resolveBusinessForRuntime(config),
      team: config.team,
      lang: "en",
      channel: { type: "whatsapp_dm" },
      modules: ALL_MODULES,
      services: {
        "session-close": { closer: { markClose: fail } },
        "stop-request": { recorder: { record: fail } },
        "owner-request": { recorder: { record: fail } },
      },
    });
    const said: string[] = [];
    for (const [name, input] of [
      ["end_conversation", {}],
      ["record_stop_request", {}],
      ["pass_request_to_owner", { request: "" }],
      ["pass_request_to_owner", { request: "call me" }],
    ] as const) {
      const result = (await tools[name]!.execute!(input, {
        toolCallId: "t",
        messages: [],
        context: undefined,
      })) as { error: string };
      said.push(result.error);
    }
    await enforceForbiddenTerms({
      text: "Google 🚀 my tools",
      channel: "owner",
      fallback: "",
      log,
      regenerate: async (hint) => (said.push(hint), "ok"),
    });
    expect(said).toHaveLength(5);
    expect(outsiders(said, [])).toEqual([]);
  });

  it.each(EXAMPLES)("%s: the prompt and the tools", (name) => {
    bare.on = true;
    const { config, businesses } = variants(name);
    const wrong = new Set<string>();
    for (const business of businesses) {
      for (const lang of LANGS) {
        for (const audience of CHANNELS) {
          for (const state of STATES) {
            const args = {
              business,
              team: config.team,
              lang,
              audience,
              channel: { type: "whatsapp_dm" as const },
              modules: [...ALL_MODULES, LINKS],
              services: {
                "session-close": { closer: createSessionCloser() },
                "customer-memory": state,
                ...(audience === "customer"
                  ? {
                      "stop-request": { recorder: createStopRecorder() },
                      "owner-request": { recorder: createRequestRecorder() },
                    }
                  : {}),
              },
            };
            const said = [
              buildSystemPrompt({
                ...args,
                businessText: two("Wishes"),
                extraSystemPrompt: two("Ours"),
              }),
              buildIntroduction(business, lang),
              ...Object.values(gatherModuleTools(args)).flatMap((t) => [
                // Every description of ours is a text, never a function.
                (t.description as string | undefined) ?? "",
                ...descriptions(
                  (t.inputSchema as { jsonSchema: unknown }).jsonSchema
                ),
              ]),
            ];
            const values = [
              business,
              config.team,
              state,
              two("Wishes"),
              two("Ours"),
              "https://example.com",
            ];
            for (const left of outsiders(said, values)) wrong.add(left);
          }
        }
      }
    }
    expect([...wrong].slice(0, 3)).toEqual([]);
  });
});

/** The words of a tool's input schema. */
function descriptions(schema: unknown): string[] {
  if (!schema || typeof schema !== "object") return [];
  return Object.entries(schema).flatMap(([key, value]) =>
    (key === "description" || key === "title") && typeof value === "string"
      ? [value]
      : descriptions(value)
  );
}

describe("the running assistant", () => {
  let outside: Outside;
  let running: Running | undefined;
  /** The bodies of every request to the model. */
  let requests: Record<string, unknown>[];

  beforeEach(() => {
    outside = stubOutside();
    requests = [];
    const fetch = globalThis.fetch;
    vi.stubGlobal("fetch", (url: string, init?: RequestInit) => {
      if (String(url).includes("api.anthropic.com")) {
        requests.push(JSON.parse(String(init?.body)));
      }
      return fetch(url, init);
    });
  });
  afterEach(async () => {
    bare.on = false;
    await running?.stop();
    running = undefined;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const sent = (n: number) =>
    vi.waitFor(() => expect(outside.sent.length).toBeGreaterThanOrEqual(n), {
      timeout: 10_000,
    });

  /** What the model is given to read, without the protocol around it. */
  function read(value: unknown, key = ""): string[] {
    if (
      ["type", "role", "name", "id", "tool_use_id", "required"].includes(key)
    ) {
      return [];
    }
    if (typeof value === "string") {
      return value.startsWith("{") ? read(JSON.parse(value)) : [value];
    }
    if (!value || typeof value !== "object") return [];
    return Object.entries(value).flatMap(([k, v]) => read(v, k));
  }

  it("gives the model nothing from outside the catalogue", async () => {
    bare.on = true;
    running = await startAssistant();
    const mine = [
      "hello there, do you prune olive trees?",
      "my tools say yes",
      "Yes, we do.",
      "look at this please",
      "Sorry.",
    ];
    // The stand-in cannot know the language question without its words, so its
    // answer is queued like the others.
    const language = { text: "en" };
    outside.answers.push(language, { text: mine[1] }, { text: mine[2] });
    await running.say(mine[0]!);
    await sent(1);
    outside.answers.push(
      language,
      { tool: "pass_request_to_owner", input: { request: " " } },
      { text: mine[4] }
    );
    await running.receive({
      type: "image",
      image: { id: "1", caption: mine[3] },
      from: "972500000022",
    });
    await sent(2);

    const texts = requests.flatMap((r) =>
      read([r["system"], r["messages"], r["tools"]])
    );
    const config = exampleBusiness("garden-care");
    const business = resolveBusinessForRuntime(config);
    expect(
      outsiders(texts, [
        business,
        config.team,
        mine,
        "Happy to help.",
        FIXED_MESSAGES,
        "request",
      ])
    ).toEqual([]);
    // The language question, the answer, its rewrite and a tool's refusal.
    expect(requests.length).toBeGreaterThanOrEqual(5);
  });

  const rows = () =>
    running!.database.sql`select * from instruction_defaults
      order by key, lang, version`;
  const copied = (n: number) =>
    vi.waitFor(async () => expect((await rows()).length).toBe(n), {
      timeout: 10_000,
    });
  const expected = catalogue(ALL_MODULES);

  it("copies every text once, with its hash and version", async () => {
    running = await startAssistant({ business: "required-only" });
    await copied(expected.length);
    const all = await rows();
    for (const row of all) {
      expect(row["version"]).toBe(1);
      expect(row["current"]).toBe(true);
      expect(row["hash"]).toBe(
        createHash("sha256").update(row["body"]).digest("hex")
      );
    }
    const of = (key: string) => all.find((r) => r["key"] === key)!;
    expect(of("core-identity")["placeholders"]).toEqual([
      "displayName",
      "brandVoice",
      "description",
    ]);
    expect(of("persona-rules.one-question")["placeholders"]).toEqual([
      "operator",
    ]);
    expect(of("core-identity")["channel"]).toBe("customer,owner,worker");
    expect(of("stop-request")["channel"]).toBe("customer");

    // Modules that are off here are read from the database like the rest.
    expect(all.some((r) => r["module"] === "persona-identity")).toBe(true);

    const second = await startAgain();
    await second.close();
    expect(await rows()).toHaveLength(expected.length);
  });

  async function startAgain(modules?: BotModule[]) {
    const { buildApp } = await import("../../src/app.js");
    const { parseConfig } = await import("../../src/config.js");
    const { ENV } = await import("../helpers/outside-world.js");
    const app = await buildApp({
      config: parseConfig(ENV),
      business: exampleBusiness("required-only"),
      database: running!.database,
      logStream: { write: () => {} },
      ...(modules ? { modules } : {}),
    });
    await app.ready();
    return app;
  }

  const own = (words: string): BotModule => ({
    ...LINKS,
    id: "own",
    urlRules: undefined,
    instructions: [{ key: "own", title: "Own", en: words }],
  });

  it("adds a version for a changed text and marks a text that left", async () => {
    running = await startAssistant({
      business: "required-only",
      deps: { modules: [...ALL_MODULES, own("First words.")] },
    });
    await copied(expected.length + 1);
    await (await startAgain([...ALL_MODULES, own("Second words.")])).close();
    const mine = async () =>
      (await rows())
        .filter((r) => r["key"] === "own")
        .map((r) => [r["version"], r["body"], r["current"]]);
    expect(await mine()).toEqual([
      [1, "First words.", false],
      [2, "Second words.", true],
    ]);
    await (await startAgain()).close();
    expect((await mine()).map((r) => r[2])).toEqual([false, false]);
  });

  it("keeps no name, phone or setting of the business", async () => {
    running = await startAssistant();
    await copied(expected.length);
    const bodies = JSON.stringify(await rows());
    const business = exampleBusiness("garden-care");
    const values = strings([business.displayName, business.team]).concat(
      strings(business.enabledModules.get("persona-identity"))
    );
    const phones = bodies.match(/972\d{9}/g);
    expect(phones).toBeNull();
    for (const value of values.filter((v) => v.includes(" "))) {
      expect(bodies).not.toContain(value);
    }
  });

  it("does not wait for the copy before she answers", async () => {
    const { createTestDb } = await import(
      "../../../../packages/db/tests/test-db.js"
    );
    const database = await createTestDb();
    // Another program holds the table: the copy can write nothing yet.
    const holder = await database.sql.reserve();
    await holder`begin`;
    await holder`lock table instruction_defaults in exclusive mode`;
    running = await startAssistant({ deps: { database } });
    running.database = database;
    await running.say("hello there");
    await sent(1);
    expect(await rows()).toHaveLength(0);

    await holder`commit`;
    holder.release();
    await copied(expected.length);
  });

  const health = async () => {
    await running!.app.inject({ method: "GET", url: "/health" });
    await Promise.allSettled(copies);
  };

  it("copies once a start", async () => {
    copies.length = 0;
    running = await startAssistant();
    await copied(expected.length);
    await running.say("hello there");
    await sent(1);
    await health();
    await health();
    expect(copies).toHaveLength(1);
  });

  it("tries a failing copy once a minute and says each reason once", async () => {
    const { createTestDb } = await import(
      "../../../../packages/db/tests/test-db.js"
    );
    const database = await createTestDb();
    await database.sql`alter table instruction_defaults rename to away`;
    let later = 0;
    const now = Date.now.bind(Date);
    vi.spyOn(Date, "now").mockImplementation(() => now() + later);
    copies.length = 0;
    running = await startAssistant({ deps: { database } });
    running.database = database;
    const said = () =>
      running!.log.filter((l) => l.includes("instruction texts not copied"));

    await running.say("hello there");
    await sent(1);
    for (let i = 0; i < 5; i++) await health();
    expect([copies.length, said().length]).toEqual([1, 1]);

    later += 61_000;
    await health();
    await health();
    expect([copies.length, said().length]).toEqual([2, 1]);

    // Another reason: the table is there and refuses the rows.
    await database.sql`alter table away rename to instruction_defaults`;
    await database.sql`alter table instruction_defaults
      add constraint nothing check (false)`;
    later += 61_000;
    await health();
    await health();
    expect([copies.length, said().length]).toEqual([3, 2]);

    await database.sql`alter table instruction_defaults drop constraint nothing`;
    later += 61_000;
    await health();
    await copied(expected.length);
    later += 61_000;
    await health();
    expect([copies.length, said().length]).toEqual([4, 2]);
  });
});

it("has one entry for each key, and every entry is put to use", () => {
  const rows = catalogue([...ALL_MODULES, LINKS]);
  const keys = rows.map((r) => `${r.key} ${r.lang}`);
  expect(new Set(keys).size).toBe(keys.length);
  const unused = [...new Set(rows.map((r) => r.key))].filter(
    (key) => !bare.rendered.has(key)
  );
  expect(unused).toEqual([]);
  expect(
    [...bare.rendered].filter((k) => !rows.some((r) => r.key === k))
  ).toEqual(["own"].filter((k) => bare.rendered.has(k)));
});

it("marks what protects people as safety, and two texts as editable", () => {
  const rows = catalogue(ALL_MODULES);
  const keys = (of: (r: (typeof rows)[number]) => boolean) =>
    [...new Set(rows.filter(of).map((r) => r.key))].sort();
  expect(keys((r) => r.editable)).toEqual(["core-identity", "fallback-reply"]);
  expect(keys((r) => r.kind === "safety")).toMatchSnapshot();
});

/**
 * A branch no test walks would hide a text from the checks above, so no source
 * file may hold one outside a `texts.ts`. Every file is read unless it is named
 * here with the reason.
 */
describe("the code holds no words for the model", () => {
  const src = fileURLToPath(new URL("../../src/", import.meta.url));
  const NOT_READ: [RegExp, string][] = [
    [/\.test\.ts$/, "tests"],
    [/(^|\/)texts\.ts$/, "the entries of the catalogue"],
    [/\/(scenarios|phrases)\.ts$/, "conversations to test her with"],
    [/^(messages|translations)\.ts$/, "replies sent to people as they are"],
    [/^(config|check-start)\.ts$/, "tells the installer what is wrong"],
    [/^modules\/index\.ts$/, "tells the installer what is wrong"],
    [/^services\/settings-store\.ts$/, "tells the installer what happened"],
    [/^services\/channel\//, "talks to WhatsApp; its errors go to the log"],
    [/^services\/logger\//, "writes the log"],
    [/^services\/ai\/fake\.ts$/, "stands in for the model in tests"],
    [/^conversation\/filter-ai-output\.ts$/, "judges her reply"],
    [/^services\/budget\/postgres-seed\.ts$/, "a database query"],
  ];
  const files = readdirSync(src, { recursive: true, encoding: "utf8" })
    .map((f) => f.replaceAll("\\", "/"))
    .filter(
      (f) => f.endsWith(".ts") && !NOT_READ.some(([path]) => path.test(f))
    );

  /** Strings in these places are not read by the model. */
  function unread(node: ts.Node): boolean {
    // Thrown, imported, or SQL.
    if (
      ts.isImportDeclaration(node) ||
      ts.isTaggedTemplateExpression(node) ||
      (ts.isNewExpression(node) && /Error$/.test(node.expression.getText()))
    ) {
      return true;
    }
    // Words looked for in what a person wrote.
    if (ts.isVariableDeclaration(node)) {
      return node.name.getText() === "ACKNOWLEDGEMENTS";
    }
    if (!ts.isCallExpression(node)) return false;
    const called = node.expression.getText();
    return (
      // The log, an error's own message, and the words looked for.
      /(^|\.)(log\??|console)\.\w+$|^super$|\.replaceAll$/.test(called)
    );
  }

  /** One argument of these calls is kept by us and never shown to the model. */
  const KEPT: Record<string, number> = { safe: 0, addSuppression: 2 };

  /** Hebrew, or two words in a row, or a heading. */
  const PROSE = /[\u0590-\u05FF]|[A-Za-z]{2}[,.:']? +[A-Za-z']{2}|^## /;

  function prose(file: string): string[] {
    const tree = ts.createSourceFile(
      file,
      readFileSync(src + file, "utf8"),
      ts.ScriptTarget.Latest,
      true
    );
    const found: string[] = [];
    const visit = (node: ts.Node): void => {
      if (unread(node)) return;
      const call = node.parent;
      if (
        call &&
        ts.isCallExpression(call) &&
        call.arguments[KEPT[call.expression.getText()] ?? -1] === node
      ) {
        return;
      }
      if (ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node)) {
        // Our tags are markup, not words.
        if (PROSE.test(node.text.replace(/<[^<>]*>/g, ""))) {
          found.push(node.text);
        }
      }
      node.forEachChild(visit);
    };
    visit(tree);
    return found;
  }

  it("finds the files to read", () => {
    expect(files).toContain("modules/owner-request/index.ts");
    for (const file of [
      "conversation/system-prompt.ts",
      "handlers/incoming-message.handler.ts",
      "handlers/incoming-audio.handler.ts",
      "routes/meta-webhook.ts",
      "utils/lang-detect.ts",
      "services/ai/real.ts",
      "app.ts",
    ]) {
      expect(files).toContain(file);
    }
  });

  it.each(files)("%s", (file) => expect(prose(file)).toEqual([]));
});
