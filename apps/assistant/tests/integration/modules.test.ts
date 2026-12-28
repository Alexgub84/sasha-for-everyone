/** One entry and one switch for every module. */
import { readdirSync, readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { jsonSchema, type ToolSet } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { ALL_MODULES } from "../../src/modules/index.js";
import type { BotModule } from "../../src/modules/types.js";
import { addSuppression, isSuppressed } from "@sasha/db/contact-suppressions";
import { createTestDb } from "../../../../packages/db/tests/test-db.js";
import { createTeamDirectory } from "@sasha/business-config";
import { resolveBusinessForRuntime } from "../../src/business-config/resolve.js";
import {
  handleIncomingMessage,
  type HandlerDeps,
} from "../../src/handlers/incoming-message.handler.js";
import { createInMemoryBudgetGuard } from "../../src/services/budget/in-memory.js";
import { buildClientStore } from "../../src/services/client-store/index.js";
import { createInMemoryLifecycleEmitter } from "../../src/services/lifecycle-events/in-memory.js";
import { createPostgresSessionStore } from "../../src/services/session/postgres.js";
import { FIXED_MESSAGES, inLanguage } from "../../src/messages.js";
import type { ModuleRuntime, Shared } from "../../src/modules/types.js";
import {
  CUSTOMER,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

const MODULES = fileURLToPath(new URL("../../src/modules/", import.meta.url));

describe("a module's data schema", () => {
  it("imports only packages and its own folder", () => {
    const outside = readdirSync(MODULES)
      .map((id) => `${MODULES}${id}/schema.ts`)
      .filter(existsSync)
      .flatMap((file) =>
        [...readFileSync(file, "utf8").matchAll(/from "(\.\.[^"]*)"/g)].map(
          (m) => `${file.slice(MODULES.length)}: ${m[1]}`
        )
      );
    expect(outside).toEqual([]);
  });
});

let outside: Outside;
let running: Running | undefined;

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  running = undefined;
  vi.unstubAllGlobals();
});

const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
const replies = (n: number, to = CUSTOMER) =>
  vi.waitFor(() => expect(sentTo(to)).toHaveLength(n), { timeout: 10_000 });

const oneTool = (name: string): ToolSet => ({
  [name]: { inputSchema: jsonSchema({ type: "object" }) },
});

function sample(over: Partial<BotModule> = {}): BotModule {
  return {
    id: "sample",
    version: "1.0.0",
    dataSchema: z.object({ size: z.number().optional() }),
    promptOrder: 60,
    channels: ["customer"],
    toolNames: { customer: ["sample_tool"] },
    systemPromptFragment: () => "SAMPLE RULE",
    turnContext: () => "SAMPLE NOW",
    tools: () => oneTool("sample_tool"),
    ...over,
  };
}

/** The garden business, with these blocks added under `modules`. */
function start(
  modules: BotModule[],
  blocks: Record<string, unknown> = {}
): Promise<Running> {
  const business = exampleBusiness("garden-care");
  return startAssistant({
    deps: {
      modules: [...ALL_MODULES, ...modules],
      business: {
        ...business,
        enabledModules: new Map([
          ...business.enabledModules,
          ...Object.entries(blocks),
        ]),
      },
    },
  });
}

/** What the model was given for one ordinary message. */
async function asked(): Promise<Outside["asked"][number]> {
  await running!.say("hello there");
  await replies(1);
  return outside.asked[0]!;
}

describe("the one switch", () => {
  it("adds a module's words and tools when its block is there", async () => {
    running = await start([sample()], { sample: {} });
    const got = await asked();
    expect(got.system).toContain("SAMPLE RULE");
    expect(got.last).toContain("SAMPLE NOW");
    expect(got.tools).toContain("sample_tool");
  });

  it.each([
    ["without a block", {}],
    ["with enabled: false", { sample: { enabled: false } }],
  ])("adds nothing %s", async (_name, blocks) => {
    running = await start([sample()], blocks as Record<string, unknown>);
    const got = await asked();
    expect(got.system + got.last).not.toContain("SAMPLE");
    expect(got.tools).not.toContain("sample_tool");
  });

  const lead = sample({
    systemPromptFragment: () => null,
    turnContext: undefined,
    tools: undefined,
    toolNames: {},
    parts: ["first", "second"].map((name) =>
      sample({
        id: `sample-${name}`,
        setting: `${name}Slice`,
        systemPromptFragment: () => `SLICE ${name}`,
        tools: () => oneTool(`${name}_tool`),
        toolNames: { customer: [`${name}_tool`] },
      })
    ),
  });

  it("switches one part by its own setting", async () => {
    running = await start([lead], { sample: { secondSlice: false } });
    const got = await asked();
    expect(got.system).toContain("SLICE first");
    expect(got.system).not.toContain("SLICE second");
    expect(got.tools).toContain("first_tool");
    expect(got.tools).not.toContain("second_tool");
  });

  it("switches every part off with the lead", async () => {
    running = await start([lead], { sample: { enabled: false } });
    expect((await asked()).system).not.toContain("SLICE");
  });

  it("gives a customer no tool of another channel", async () => {
    const owners = sample({
      channels: ["customer", "owner"],
      toolNames: { owner: ["sample_tool"] },
    });
    const elsewhere = sample({
      id: "elsewhere",
      channels: ["owner"],
      toolNames: { owner: ["other_tool"] },
      systemPromptFragment: () => "OWNER ONLY RULE",
      tools: () => oneTool("other_tool"),
    });
    running = await start([owners, elsewhere], { sample: {}, elsewhere: {} });
    const got = await asked();
    expect(got.tools).not.toContain("sample_tool");
    expect(got.tools).not.toContain("other_tool");
    expect(got.system).not.toContain("OWNER ONLY RULE");
  });
});

describe("the check at start", () => {
  const needing = (missing: string[]) =>
    sample({ needs: { missing: () => missing } });

  it("names the setting a module that is on does not have", async () => {
    await expect(
      start([needing(["SAMPLE_KEY"])], { sample: {} })
    ).rejects.toThrow("sample is on, but SAMPLE_KEY is not set");
  });

  it("does not ask a module that is off for its settings", async () => {
    running = await start([needing(["SAMPLE_KEY"])]);
    expect((await asked()).tools).not.toContain("sample_tool");
  });

  it("names both when a needed module is off", async () => {
    const one = sample({ needs: { modules: ["other"], missing: () => [] } });
    const other = sample({ id: "other", toolNames: {}, tools: undefined });
    await expect(start([one, other], { sample: {} })).rejects.toThrow(
      "sample is on, but it needs other, which is off"
    );
  });

  it.each([
    [{ size: "large" }, "modules.sample.size"],
    [{ enabled: "no" }, "modules.sample.enabled: must be true or false"],
  ])("refuses the block %j and says where", async (block, where) => {
    await expect(start([sample()], { sample: block })).rejects.toThrow(where);
  });

  it("refuses a part's setting that is not a boolean", async () => {
    const lead = sample({
      parts: [sample({ id: "sample-part", setting: "slice", toolNames: {} })],
    });
    await expect(start([lead], { sample: { slice: "off" } })).rejects.toThrow(
      "modules.sample.slice: must be true or false"
    );
  });

  it("still refuses a name no module has", async () => {
    await expect(start([], { smaple: {} })).rejects.toThrow("modules.smaple");
  });
});

const OWNER = "972500000001";
const SILENCED = "972500000077";
const quiet = () => new Promise((r) => setTimeout(r, 300));

/** A module with every hook, and what each was asked to do. */
function hooked(
  seen: string[],
  runtime: ModuleRuntime = {},
  started: (shared: Shared) => void = () => {}
): BotModule {
  return sample({
    start: (shared) => {
      started(shared);
      return {
        intercept: async () => (seen.push("intercept"), false as const),
        prepare: async () => {
          seen.push("prepare");
          return {
            services: { word: "PASSED" },
            addendum: { en: "SAMPLE ADDENDUM", he: "כלל לדוגמה" },
          };
        },
        settle: async (_turn, _response, services) => {
          seen.push(`settle ${services["word"]} after ${outside.sent.length}`);
        },
        webhooks: [
          {
            url: "/webhook/sample",
            handshake: (query) =>
              query["token"] === "right" ? "challenge" : null,
            verify: (headers) => headers["x-sample"] === "signed",
            handle: async (raw) => void seen.push(`webhook ${raw}`),
          },
        ],
        routes: (app) => {
          app.get("/sample", async () => (seen.push("route"), { ok: true }));
        },
        jobs: [{ id: "sample-job", run: async () => void seen.push("job") }],
        ...runtime,
      };
    },
    tools: (ctx) => ({
      sample_tool: {
        description: String(ctx.services["word"]),
        inputSchema: jsonSchema({ type: "object" }),
      },
    }),
  });
}

const hook = (signature = "signed") =>
  running!.app.inject({
    method: "POST",
    url: "/webhook/sample",
    headers: { "content-type": "application/json", "x-sample": signature },
    payload: '{"n":1}',
  });

describe("a module's hooks, addresses and jobs", () => {
  it("are used while it is on", async () => {
    const seen: string[] = [];
    running = await start([hooked(seen)], { sample: {} });
    expect((await asked()).system).toContain("SAMPLE ADDENDUM");
    await vi.waitFor(() =>
      expect(seen).toEqual(["intercept", "prepare", "settle PASSED after 1"])
    );
    seen.length = 0;
    expect((await hook()).statusCode).toBe(200);
    expect((await running.app.inject("/webhook/sample?token=right")).body).toBe(
      "challenge"
    );
    expect(
      (await running.app.inject("/webhook/sample?token=wrong")).statusCode
    ).toBe(403);
    expect((await running.app.inject("/sample")).statusCode).toBe(200);
    await running.app.runJobs(new Date());
    expect(seen).toEqual(['webhook {"n":1}', "route", "job"]);
  });

  it("do nothing while it is off", async () => {
    const seen: string[] = [];
    running = await start([hooked(seen)]);
    expect((await asked()).system).not.toContain("SAMPLE ADDENDUM");
    const delivered = await hook();
    expect(delivered.statusCode).toBe(200);
    expect(running.log.join("")).toContain("delivery for a module that is off");
    expect((await running.app.inject("/webhook/sample?token=right")).body).toBe(
      "challenge"
    );
    expect((await running.app.inject("/sample")).statusCode).toBe(404);
    await running.app.runJobs(new Date());
    await quiet();
    expect(seen).toEqual([]);
    expect(outside.sent).toHaveLength(1);
  });

  it.each([{ sample: {} }, {}])(
    "ignore a delivery with a bad signature (%j)",
    async (blocks) => {
      const seen: string[] = [];
      running = await start([hooked(seen)], blocks);
      expect((await hook("forged")).statusCode).toBe(200);
      expect(running.log.join("")).toContain("webhook signature refused");
      expect(seen).toEqual([]);
    }
  );

  it("do not exist for a module that was never configured", async () => {
    const seen: string[] = [];
    running = await start([
      { ...hooked(seen), needs: { missing: () => ["SAMPLE_KEY"] } },
    ]);
    expect((await hook()).statusCode).toBe(404);
  });

  it("do not stop the start when a module that is off cannot start", async () => {
    const broken = sample({
      start: () => {
        throw new Error("key 972500000021 is wrong");
      },
    });
    running = await start([broken]);
    expect((await asked()).tools).not.toContain("sample_tool");
    expect(running.log.join("")).not.toContain("972500000021");
  });

  it("stop the start when a module that is on cannot start", async () => {
    const broken = sample({
      start: () => {
        throw new TypeError("key 972500000021 is wrong");
      },
    });
    await expect(start([broken], { sample: {} })).rejects.toThrow(
      /^sample could not start \(TypeError\)$/
    );
  });

  it("lose nothing when settle or a job throws", async () => {
    const seen: string[] = [];
    const secret = () => Promise.reject(new Error("Dana 972500000021"));
    running = await start(
      [
        hooked(seen, { settle: secret, jobs: [{ id: "bad", run: secret }] }),
        hooked(seen, {
          prepare: undefined,
          routes: undefined,
          webhooks: undefined,
          jobs: [{ id: "good", run: async () => void seen.push("good job") }],
        }),
      ].map((m, i) => ({ ...m, id: i ? "second" : "sample" })),
      { sample: {}, second: {} }
    );
    await asked();
    await vi.waitFor(() =>
      expect(seen.some((s) => s.startsWith("settle"))).toBe(true)
    );
    await running.app.runJobs(new Date());
    expect(seen).toContain("good job");
    const { sql } = running.database;
    await vi.waitFor(async () =>
      // The language question and the answer.
      expect(await sql`select 1 from ai_calls`).toHaveLength(2)
    );
    expect(running.log.join("")).not.toMatch(/Dana|972500000021/);
  });

  it("can take a message for itself", async () => {
    running = await start([hooked([], { intercept: async () => "handled" })], {
      sample: {},
    });
    await running.say("hello there");
    await quiet();
    expect([outside.asked, outside.sent]).toEqual([[], []]);
  });

  it("hands every module what is shared", async () => {
    let shared!: Shared;
    running = await start([hooked([], {}, (s) => (shared = s))]);
    expect(shared.current().business.id).toBe("example-garden-care");
    expect(shared.current().team.phonesWithRole("admin")).toEqual([OWNER]);
    await addSuppression(running.database.db, CUSTOMER, "test");
    const result = await shared.channelClient.sendCustomerNotice(
      `${CUSTOMER}@c.us`,
      "reminder",
      { templateName: "t", params: [], lang: "he" }
    );
    expect(result.success).toBe(false);
  });
});

describe("a conversation taken over", () => {
  const takeover = () =>
    start(
      [
        hooked([], {
          prepare: undefined,
          intercept: async ({ message }) =>
            message.from === SILENCED ? "silence" : false,
        }),
      ],
      { sample: {} }
    );

  const stored = async () =>
    (await running!.database.sql`select content from session_messages`).map(
      (row) => row["content"]
    );

  it("records the message, calls no model and sends nothing", async () => {
    running = await takeover();
    await running.say("is anyone there?", SILENCED);
    await vi.waitFor(async () =>
      expect(await stored()).toEqual(["is anyone there?"])
    );
    await quiet();
    expect([outside.asked, outside.sent]).toEqual([[], []]);
    await running.say("hello there");
    await replies(1);
    expect(sentTo(SILENCED)).toEqual([]);
  });

  it("still takes a wish to stop, and confirms it once", async () => {
    running = await takeover();
    await running.say("stop", SILENCED);
    await replies(1, SILENCED);
    await running.say("stop", SILENCED);
    await quiet();
    expect(sentTo(SILENCED)).toEqual([FIXED_MESSAGES.stopped.en]);
    expect(await isSuppressed(running.database.db, SILENCED)).toBe(true);
  });

  it.each(["image", "audio"])(
    "sends no fixed sentence about a %s",
    async (type) => {
      running = await takeover();
      await running.receive({ type, [type]: { id: "m1" }, from: SILENCED });
      await quiet();
      expect(outside.sent).toEqual([]);
      await running.receive({ type, [type]: { id: "m2" } });
      await replies(1);
    }
  );
});

describe("an error in an address", () => {
  const PRIVATE = `Failed query select 1 params: ${CUSTOMER},Dana`;

  it("puts no number and no name in the log or the answer", async () => {
    const throwing = hooked([], {
      routes: (app) => {
        app.get("/sample", async () => {
          throw new Error(PRIVATE);
        });
        app.get("/logged", async (request) => {
          request.log.error({ err: new Error(PRIVATE) }, "sample failed");
          return { ok: true };
        });
      },
    });
    running = await start([throwing], { sample: {} });
    const response = await running.app.inject("/sample");
    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({ ok: false });
    await running.app.inject("/logged");
    const log = running.log.join("");
    expect(log + response.body).not.toMatch(/Dana|972500000021/);
    expect(log).toContain("request failed");
    expect(log).toMatch(/at .+modules\.test\.ts:\d+/);
  });

  it("keeps the status of a request that was wrong", async () => {
    running = await start(
      [hooked([], { routes: (app) => void app.post("/sample", () => ({})) })],
      { sample: {} }
    );
    const response = await running.app.inject({
      method: "POST",
      url: "/sample",
      headers: { "content-type": "application/json" },
      payload: "{",
    });
    expect([response.statusCode, response.json()]).toEqual([
      400,
      { ok: false },
    ]);
  });
});

const stored = async (): Promise<unknown[]> =>
  (
    await running!.database
      .sql`select content from session_messages where role = 'user'`
  ).map((row) => row["content"]);

describe("a log call with an error and no words", () => {
  const PRIVATE = `params: ${CUSTOMER},Dana`;

  it.each([
    ["an object", { err: new Error(PRIVATE) }, undefined],
    ["the error itself", new Error(PRIVATE), undefined],
    ["its message as the words", { err: new Error(PRIVATE) }, PRIVATE],
    ["a thing shaped like one", { err: { message: PRIVATE } }, undefined],
  ])("writes none of them: %s", async (_name, first, words) => {
    running = await start(
      [
        hooked([], {
          routes: (app) => {
            app.get("/sample", async (request) => {
              const args = words === undefined ? [first] : [first, words];
              (request.log.error as (...a: unknown[]) => void)(...args);
              (app.log.error as (...a: unknown[]) => void)(...args);
              return {};
            });
          },
        }),
      ],
      { sample: {} }
    );
    await running.app.inject("/sample");
    const log = running.log.join("");
    expect(log).toContain('"level":50');
    expect(log).not.toMatch(/Dana|972500000021/);
  });
});

describe("a module that throws while the start is built", () => {
  const broken = () => {
    throw new TypeError(`key ${CUSTOMER} Dana is wrong`);
  };
  const cases: [string, () => BotModule][] = [
    ["routes()", () => hooked([], { routes: broken })],
    [
      "a plugin inside routes()",
      () =>
        hooked([], {
          routes: (app) => void app.register(async () => broken()),
        }),
    ],
    [
      "needs.missing",
      () => ({ ...hooked([]), needs: { missing: broken } }) as BotModule,
    ],
  ];

  it.each(cases)(
    "%s: on, the start names the module only",
    async (_n, make) => {
      const failed = await start([make()], { sample: {} }).then(
        (r) => ((running = r), "started"),
        (err: Error) => err.message
      );
      expect(failed).toBe("sample could not start (TypeError)");
    }
  );

  it.each(cases)("%s: off, the assistant starts", async (_n, make) => {
    running = await start([make()]);
    expect((await asked()).tools).not.toContain("sample_tool");
    expect(running.log.join("")).not.toMatch(/Dana|key 972500000021/);
  });
});

describe("a switch that would be ignored", () => {
  const lead = sample({
    parts: [sample({ id: "sample-part", setting: "slice", toolNames: {} })],
  });

  it.each([true, false])("refuses a part's own enabled: %s", async (value) => {
    await expect(
      start([lead], { sample: {}, "sample-part": { enabled: value } })
    ).rejects.toThrow(
      "modules.sample-part.enabled: a part of sample is switched by modules.sample.slice"
    );
  });

  it("refuses to switch off a module that is always on", async () => {
    await expect(
      start([], { "stop-request": { enabled: false } })
    ).rejects.toThrow("modules.stop-request.enabled: it is always on");
  });
});

describe("a hook that throws", () => {
  const broken = async (): Promise<never> => {
    throw new Error("broken");
  };

  it.each(["intercept", "prepare"] as const)(
    "%s: keeps the words once and says she is busy",
    async (name) => {
      running = await start([hooked([], { [name]: broken })], { sample: {} });
      await running.say("hello there");
      await replies(1);
      expect(sentTo(CUSTOMER)).toEqual([FIXED_MESSAGES.busy.en]);
      await quiet();
      expect(await stored()).toEqual(["hello there"]);
    }
  );

  it.each([
    ["image", "[a message without words - could not be read]"],
    ["audio", "[voice message - could not be transcribed]"],
  ])("intercept, on a %s: records it and says busy", async (type, record) => {
    running = await start([hooked([], { intercept: broken })], { sample: {} });
    await running.receive({ type, [type]: { id: "m1" } });
    await replies(1);
    // Two languages and none heard yet: the sentence in both.
    expect(sentTo(CUSTOMER)).toEqual([
      inLanguage(FIXED_MESSAGES.busy, null, exampleBusiness("garden-care")),
    ]);
    await quiet();
    expect(await stored()).toEqual([record]);
  });
});

describe("messages without words", () => {
  const silencing = () =>
    hooked([], {
      prepare: undefined,
      intercept: async () => "silence" as const,
    });

  it.each([
    ["image", "[a message without words - could not be read]"],
    ["audio", "[voice message - could not be transcribed]"],
  ])("a %s is recorded while she is silenced", async (type, record) => {
    running = await start([silencing()], { sample: {} });
    await running.receive({ type, [type]: { id: "m1" } });
    await vi.waitFor(async () => expect(await stored()).toEqual([record]));
    await quiet();
    expect(outside.sent).toEqual([]);
  });

  it.each(["image", "audio"])(
    "a %s gets its sentence while the module is off",
    async (type) => {
      running = await start([silencing()]);
      await running.receive({ type, [type]: { id: "m1" } });
      await replies(1);
    }
  );
});

describe("the audience", () => {
  it("leaves a customer alone with another channel's hooks", async () => {
    const seen: string[] = [];
    running = await start(
      [
        {
          ...hooked(seen, { intercept: async () => "silence" as const }),
          channels: ["owner"],
          toolNames: {},
        },
      ],
      { sample: {} }
    );
    await asked();
    await quiet();
    expect(seen).toEqual([]);
  });

  it.each([
    ["customer", CUSTOMER],
    ["owner", OWNER],
  ])("tells a module it is a %s", async (audience, from) => {
    const seen = new Set<unknown>();
    const modules = [
      ...ALL_MODULES,
      sample({
        channels: ["customer", "owner"],
        systemPromptFragment: (ctx) => (seen.add(`text ${ctx.audience}`), null),
        turnContext: (ctx) => (seen.add(`turn ${ctx.audience}`), null),
        tools: (ctx) => (seen.add(`tools ${ctx.audience}`), {}),
      }),
    ];
    const example = exampleBusiness("garden-care");
    const business = resolveBusinessForRuntime(
      {
        ...example,
        enabledModules: new Map([...example.enabledModules, ["sample", {}]]),
      },
      modules
    );
    const database = await createTestDb();
    const log = { debug() {}, info() {}, warn() {}, error() {} };
    const instance = (id: string, ownerPhones?: string[]) => ({
      id,
      business,
      modules,
      lifecycleEmitter: createInMemoryLifecycleEmitter({ log }),
      sessionKeyPrefix: id,
      ...(ownerPhones ? { ownerPhones } : {}),
    });
    const deps: HandlerDeps = {
      edits: new Map(),
      db: database.db,
      channelClient: {
        sendMessage: async () => ({ success: true }),
      } as unknown as HandlerDeps["channelClient"],
      aiClient: {
        chat: async () => ({ text: "en", toolCalls: [], usage: null }),
      } as unknown as HandlerDeps["aiClient"],
      sessionStore: createPostgresSessionStore({
        db: database.db,
        idleTtlMinutes: 60,
      }),
      clientStore: buildClientStore(database.db, log),
      budgetGuard: createInMemoryBudgetGuard({
        maxTurnsPerSession: 9,
        dailyTokenBudget: 1_000_000,
        circuitBreakerThreshold: 9,
        circuitBreakerCooldownMs: 1,
        initialDailyTokens: 0,
      }),
      instances: {
        main: instance("main"),
        owner: instance("owner", [OWNER]),
      },
      team: createTeamDirectory([]),
      modules: [],
      log,
      ownerRequestsPerHour: 1,
      userInputMaxChars: 1000,
      outputMaxChars: 1000,
    };
    await handleIncomingMessage(
      { from, chatId: `${from}@c.us`, text: "hello", timestamp: Date.now() },
      deps
    );
    await database.drop();
    expect([...seen].sort()).toEqual(
      ["text", "tools", "turn"].map((kind) => `${kind} ${audience}`)
    );
  });
});

describe("a route that throws nothing", () => {
  it.each([null, undefined, "Dana"])("throw %s", async (thrown) => {
    running = await start(
      [
        hooked([], {
          routes: (app) => {
            app.get("/sample", async () => {
              throw thrown;
            });
          },
        }),
      ],
      { sample: {} }
    );
    const response = await running.app.inject("/sample");
    expect([response.statusCode, response.json()]).toEqual([
      500,
      { ok: false },
    ]);
    expect(running.log.join("")).not.toContain("Dana");
  });
});

/** A module of this id whose start gives this and nothing else. */
const started = (id: string, runtime: unknown): BotModule =>
  sample({
    id,
    toolNames: {},
    tools: undefined,
    start: () => runtime as ModuleRuntime,
  });

const webhook = (url: string, handshake = false) => ({
  url,
  verify: () => true,
  handle: async () => {},
  ...(handshake ? { handshake: () => "x" } : {}),
});

const outcome = (modules: BotModule[], blocks: Record<string, unknown>) =>
  start(modules, blocks).then(
    (r) => ((running = r), "started"),
    (err: Error) => err.message
  );

describe("a webhook address that is wrong or taken", () => {
  const holder = started("holder", { webhooks: [webhook("/w", true)] });
  const cases: [string, ReturnType<typeof webhook>][] = [
    ["the channel's", webhook("/webhook/meta")],
    ["the health address", webhook("/health", true)],
    ["another module's", webhook("/w")],
    ["without a leading slash", webhook("w")],
  ];

  it.each(cases)("%s: on, the start names the module", async (_n, hook) => {
    const sampled = started("sample", { webhooks: [hook] });
    expect(await outcome([holder, sampled], { holder: {}, sample: {} })).toBe(
      "sample could not start: a webhook address is wrong or taken"
    );
  });

  it.each(cases)("%s: off, it is skipped", async (_n, hook) => {
    const sampled = started("sample", { webhooks: [hook] });
    expect(await outcome([sampled, holder], { holder: {} })).toBe("started");
    expect(running!.log.join("")).toContain("webhook not added");
  });

  // Alone: another module's webhook would load the base's addresses first.
  it("the channel's, with no other module: refused on, skipped off", async () => {
    const alone = [started("sample", { webhooks: [webhook("/webhook/meta")] })];
    expect(await outcome(alone, { sample: {} })).toBe(
      "sample could not start: a webhook address is wrong or taken"
    );
    expect(await outcome(alone, {})).toBe("started");
  });
});

describe("an off module listed before an on one", () => {
  const route = (text: string) => ({
    routes: (app: Parameters<NonNullable<ModuleRuntime["routes"]>>[0]) => {
      app.get("/s", async () => text);
    },
  });

  it("does not take its route", async () => {
    const modules = [
      started("sample", route("off")),
      started("holder", route("on")),
    ];
    expect(await outcome(modules, { holder: {} })).toBe("started");
    expect((await running!.app.inject("/s")).body).toBe("on");
  });

  it("does not take its webhook", async () => {
    const modules = [
      started("sample", { webhooks: [webhook("/w")] }),
      started("holder", { webhooks: [webhook("/w", true)] }),
    ];
    expect(await outcome(modules, { holder: {} })).toBe("started");
    expect((await running!.app.inject("/w")).body).toBe("x");
  });
});

describe("routes() that throws something that is not an error", () => {
  const thrower = (thrown: unknown) =>
    started("sample", {
      routes: () => {
        throw thrown;
      },
    });

  it.each([null, undefined, 0, ""])("on, throw %j stops", async (thrown) => {
    expect(await outcome([thrower(thrown)], { sample: {} })).toBe(
      "sample could not start (Error)"
    );
  });

  it.each([null, undefined])("off, throw %j warns", async (thrown) => {
    expect(await outcome([thrower(thrown)], {})).toBe("started");
    expect(running!.log.join("")).toContain("addresses not added");
  });
});

describe("start() that returns nothing", () => {
  it.each([null, undefined])("on, %j stops safely", async (nothing) => {
    expect(await outcome([started("sample", nothing)], { sample: {} })).toBe(
      "sample could not start (Error)"
    );
  });

  it.each([null, undefined])("off, %j is skipped", async (nothing) => {
    expect(await outcome([started("sample", nothing)], {})).toBe("started");
    expect(running!.log.join("")).toContain("module that is off not started");
  });
});
