/**
 * The settings file fills an empty database once; after that the database
 * rules, and what is saved there reaches the assistant at the next message.
 */
import { connect, createServer, type AddressInfo } from "node:net";
import {
  latestSettingsVersion,
  readSettings,
  saveSettings,
} from "@sasha/db/business-settings";
import { createDbClient, type DbBundle } from "@sasha/db/client";
import { setFeatureSwitches } from "@sasha/db/settings";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { createTestDb } from "../../../../packages/db/tests/test-db.js";
import { buildApp, type AppDeps } from "../../src/app.js";
import { parseConfig } from "../../src/config.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import type { BotModule } from "../../src/modules/types.js";
import {
  createSettingsStore,
  replaceSettings,
  saveBusinessSettings,
} from "../../src/services/settings-store.js";
import {
  CUSTOMER,
  ENV,
  exampleBusiness,
  signedDelivery,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

/** The parts of a settings document these tests change. */
type Document = Record<string, unknown> & {
  modules: Record<string, Record<string, unknown>>;
  team: { phone: string }[];
  channel: { templates: { ownerUpdate: string } };
};

const OWNER = "972500000001";
const config = parseConfig(ENV);
const garden = () => exampleBusiness("garden-care");

let outside: Outside;
let running: Running | undefined;
const extra: FastifyInstance[] = [];

beforeEach(() => void (outside = stubOutside()));
afterEach(async () => {
  for (const app of extra.splice(0)) await app.close();
  await running?.stop();
  running = undefined;
  vi.unstubAllGlobals();
});

const sentTo = (to = CUSTOMER) =>
  outside.sent.filter((m) => m.to === to).map((m) => m.text);
const replies = (n: number, to = CUSTOMER) =>
  vi.waitFor(() => expect(sentTo(to)).toHaveLength(n), { timeout: 10_000 });

/** One message, and everything done about it. */
async function exchange(text: string, from = CUSTOMER): Promise<void> {
  const before = await handled();
  await running!.say(text, from);
  await vi.waitFor(async () => expect(await handled()).toBe(before + 1), {
    timeout: 10_000,
  });
}

async function handled(): Promise<number> {
  const [row] = await running!.database
    .sql`select count(*)::int as n from inbound_messages where done_at is not null`;
  return row!["n"] as number;
}

const rows = () =>
  running!.database
    .sql`select version, document, saved_by from business_settings order by version`;

async function saved(): Promise<{ version: number; document: Document }> {
  const { db } = running!.database;
  const row = await readSettings(db, (await latestSettingsVersion(db))!);
  return {
    version: row!.version,
    document: structuredClone(row!.document) as Document,
  };
}

/** Writes the next version as it is, past every check. */
async function write(change: (document: Document) => void): Promise<void> {
  const { version, document } = await saved();
  change(document);
  await saveSettings(running!.database.db, version, document, "test");
}

/** A start on the same database; the log is its own. */
async function restart(deps: Partial<AppDeps> = {}) {
  const log: string[] = [];
  const app = await buildApp({
    config,
    business: garden(),
    database: running!.database,
    logStream: { write: (line) => void log.push(line) },
    ...deps,
  });
  extra.push(app);
  await app.ready();
  return { app, log };
}

const health = async (app: FastifyInstance) => {
  const response = await app.inject({ method: "GET", url: "/health" });
  return [response.statusCode, response.json()];
};

const lines = (log: string[], words: string) =>
  log.filter((line) => line.includes(words)).map((line) => JSON.parse(line));

const rename = (name: string) => (document: Document) => {
  document.modules["persona-identity"].name = { en: name, he: name };
};

describe("the first start", () => {
  it("saves the file once, without a key, and never reads it again", async () => {
    running = await startAssistant();
    await exchange("hello there");
    expect((await rows()).map((r) => r["version"])).toEqual([1]);
    const kept = JSON.stringify((await rows())[0]!["document"]);
    expect(kept).toContain("persona-identity");
    for (const key of ["test-key", "test-token", "test-app-secret"]) {
      expect(kept).not.toContain(key);
    }

    const read = vi.fn(() => exampleBusiness("nail-salon"));
    const second = await restart({ business: read });
    expect(read).not.toHaveBeenCalled();
    expect(lines(second.log, "the settings file is not read")).toHaveLength(1);
    expect(await rows()).toHaveLength(1);

    // What the model is told does not change by going through the database.
    const response = await second.app.inject(
      signedDelivery({
        messages: [
          {
            from: "972500000022",
            id: "wamid.second",
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: "text",
            text: { body: "hello there" },
          },
        ],
      })
    );
    expect(response.statusCode).toBe(200);
    await replies(1, "972500000022");
    expect(outside.asked[1]!.system).toBe(outside.asked[0]!.system);
  });

  it("is refused without a row or a file", async () => {
    const database = await createTestDb();
    try {
      await expect(
        buildApp({
          config,
          business: () => {
            throw new Error("there is no settings file");
          },
          database,
        })
      ).rejects.toThrow("there is no settings file");
    } finally {
      await database.drop();
    }
  });
});

describe("a saved change", () => {
  it("is in the next message: name, language, team and template", async () => {
    running = await startAssistant();
    await exchange("hello there");

    const { version, document } = await saved();
    rename("Marigold")(document);
    document.supportedLangs = ["he"];
    document.defaultLang = "he";
    document.team[0].phone = "972500000009";
    document.channel.templates.ownerUpdate = "new_owner_update";
    await saveBusinessSettings(
      running.database.db,
      config,
      ALL_MODULES,
      version,
      document,
      "Tamir"
    );
    await exchange("hello again");
    expect(outside.asked[1]!.system).toContain("Marigold");
    // One language now, whatever the person writes.
    expect(outside.asked[1]!.last).toContain("in Hebrew");

    // The owner has not written lately, so WhatsApp takes only the template.
    const inner = globalThis.fetch;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const body = String(init?.body ?? "");
      return body.includes('"to":"972500000009"') &&
        !body.includes('"template"')
        ? new Response(JSON.stringify({ error: { code: 131047 } }), {
            status: 400,
          })
        : inner(url, init);
    });
    outside.answers = [{ tool: "record_stop_request" }];
    await exchange("please never write to me again");
    expect(sentTo("972500000009")).toEqual(["new_owner_update"]);
    expect(sentTo(OWNER)).toEqual([]);
  });

  it("changes how long she waits for the model", async () => {
    running = await startAssistant();
    await exchange("hello there");
    await write((d) => {
      d.modelTimeLimits = { perCallSeconds: 1, totalSeconds: 1 };
    });
    outside.answers = [{ hang: true }];
    await exchange("are you there");
    expect(sentTo().at(-1)).toContain("write");
  });

  it("is refused when it is based on an old version, or is not valid", async () => {
    running = await startAssistant();
    const { db } = running.database;
    const { document } = await saved();
    const save = (read: number, d: Document) =>
      saveBusinessSettings(db, config, ALL_MODULES, read, d, "Tamir");
    expect(await save(1, document)).toBe(2);
    await expect(save(1, document)).rejects.toThrow(
      "the settings were changed since you read them (version 2); read them again"
    );
    await expect(save(2, { ...document, secretSetting: 1 })).rejects.toThrow(
      /secretSetting/
    );
    await expect(
      save(2, { ...document, modules: { "no-such": {} } })
    ).rejects.toThrow(/modules\.no-such/);
    expect(await rows()).toHaveLength(2);
  });
});

describe("a newest version that is not valid", () => {
  const broken = (document: Document) => {
    document.timezone = "Secret/Place";
    document.modules["customer-memory"] = { enabled: false };
    rename("Thistle")(document);
  };

  it("leaves a running program on the last good one, and says so once", async () => {
    running = await startAssistant();
    await exchange("hello there");
    await write(broken);
    await exchange("hello again");
    await exchange("and again");
    expect(sentTo()).toHaveLength(3);
    expect(outside.asked[2]!.system).not.toContain("Thistle");
    const said = lines(running.log, "the earlier ones stay in force");
    expect(said).toHaveLength(1);
    expect(said[0].fields).toEqual(["timezone"]);
    expect(running.log.join("")).not.toContain("Secret/Place");

    await write((d) => void (d.timezone = "Europe/Lisbon"));
    await exchange("once more");
    expect(outside.asked[3]!.system).toContain("Thistle");
  });

  it("is passed over at a start, which health and the log say", async () => {
    running = await startAssistant();
    await write(rename("Marigold"));
    await write(broken);
    const second = await restart();
    expect(await health(second.app)).toEqual([
      200,
      { ok: true, settings: "older_version" },
    ]);
    const [said] = lines(second.log, "using an earlier version");
    expect(said).toMatchObject({
      level: 50,
      version: 3,
      using: 2,
      fields: ["timezone"],
      modulesOnOnlyInUse: ["customer-memory"],
    });
    expect(second.log.join("")).not.toContain("Secret/Place");

    await write((d) => void (d.timezone = "Europe/Lisbon"));
    expect(await health(second.app)).toEqual([200, { ok: true }]);
  });

  it("refuses the start when no version is valid, naming the fields", async () => {
    running = await startAssistant();
    await write(broken);
    await running.database.sql`delete from business_settings where version = 1`;
    const failed = await restart().catch((err: Error) => err.message);
    expect(failed).toContain("timezone");
    expect(failed).not.toContain("Secret/Place");
  });
});

it("loads a saved document with a field it does not know, and names it once", async () => {
  running = await startAssistant();
  await write((d) => {
    rename("Marigold")(d);
    d.droppedSetting = "secret value";
    d.modules["persona-identity"].droppedField = "secret value";
    d.modules["dropped-module"] = {};
  });
  await exchange("hello there");
  await exchange("hello again");
  expect(outside.asked[1]!.system).toContain("Marigold");
  const said = lines(running.log, "this version does not know");
  expect(said).toHaveLength(1);
  expect(said[0].fields.sort()).toEqual([
    "droppedSetting",
    "modules.dropped-module",
    "modules.persona-identity.droppedField",
  ]);
  expect(running.log.join("")).not.toContain("secret value");
});

describe("the AI switch", () => {
  it("applies to the next message, off and on", async () => {
    running = await startAssistant();
    const { db } = running.database;
    await exchange("hello there");
    await setFeatureSwitches(db, { aiConversationEnabled: false });
    await exchange("are you there");
    expect(sentTo()).toHaveLength(1);
    const [kept] = await running.database
      .sql`select count(*)::int as n from session_messages where content = 'are you there'`;
    expect(kept!["n"]).toBe(1);
    await setFeatureSwitches(db, { aiConversationEnabled: true });
    await exchange("hello again");
    expect(sentTo()).toHaveLength(2);
  });
});

describe("a module switched on by a saved change", () => {
  const module: BotModule = {
    id: "sample",
    version: "1.0.0",
    dataSchema: z.object({}),
    promptOrder: 60,
    channels: ["customer"],
    toolNames: {},
    needs: {
      missing: (_config, business) =>
        business.unsupportedLangMessage ? [] : ["unsupportedLangMessage"],
    },
    systemPromptFragment: () => "SAMPLE RULE",
    start: () => ({
      prepare: async () => ({ addendum: { en: "STARTED", he: "STARTED" } }),
      webhooks: [
        { url: "/webhook/sample", verify: () => true, handle: vi.fn() },
      ],
    }),
  };

  it("is used at once, and the log says its address needs a restart", async () => {
    running = await startAssistant({
      deps: { modules: [...ALL_MODULES, module] },
    });
    await exchange("hello there");
    expect(outside.asked[0]!.system).not.toContain("STARTED");
    await write((d) => {
      d.unsupportedLangMessage = "Hebrew or English, please.";
      d.modules.sample = {};
    });
    await exchange("hello again");
    await exchange("and again");
    expect(outside.asked[1]!.system).toContain("SAMPLE RULE");
    expect(outside.asked[1]!.system).toContain("STARTED");
    const said = lines(running.log, "needs a restart");
    expect(said).toHaveLength(1);
    expect(said[0]).toMatchObject({ level: 50, module: "sample" });
  });
});

/** Stands before the real server: refuses every connection while shut. */
async function door(url: string) {
  const target = new URL(url);
  let open = false;
  const through = new Set<{ destroy(): void }>();
  const server = createServer((client) => {
    if (!open) return void client.destroy();
    const far = connect(Number(target.port || 5432), target.hostname);
    client.pipe(far).pipe(client);
    through.add(client);
    // Both sides end together: a connection left half open on the server, not
    // yet signed in, holds up every `drop database` there for a minute.
    client.on("close", () => far.destroy());
    client.on("error", () => far.destroy());
    far.on("error", () => client.destroy());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const address = new URL(url);
  address.host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
  const bundle: DbBundle = createDbClient(address.toString(), {
    connectSeconds: 1,
    querySeconds: 2,
  });
  return {
    bundle,
    up: () => void (open = true),
    down() {
      open = false;
      for (const socket of through) socket.destroy();
    },
    async close() {
      await bundle.sql.end({ timeout: 1 });
      server.close();
    },
  };
}

describe("a database that cannot be reached", () => {
  const message = (id: string) =>
    signedDelivery({
      messages: [
        {
          from: CUSTOMER,
          id,
          timestamp: String(Math.floor(Date.now() / 1000)),
          type: "text",
          text: { body: "hello there" },
        },
      ],
    });

  it("at start: 503 and the busy sentence, never the file, until it is back", async () => {
    const real = await createTestDb();
    const gate = await door(real.url);
    const read = vi.fn(garden);
    const app = await buildApp({
      config,
      business: read,
      database: gate.bundle,
      logStream: { write: () => {} },
    });
    try {
      expect(await health(app)).toEqual([503, { ok: false }]);
      await app.inject(message("wamid.down"));
      await replies(1);
      expect(sentTo()[0]).toContain("write");
      expect(outside.asked).toHaveLength(0);
      expect(read).not.toHaveBeenCalled();

      gate.up();
      await vi.waitFor(
        async () => expect(await health(app)).toEqual([200, { ok: true }]),
        { timeout: 15_000, interval: 200 }
      );
      await app.inject(message("wamid.up"));
      await replies(2);
      expect(outside.asked).toHaveLength(1);
    } finally {
      await app.close();
      await gate.close();
      await real.drop();
    }
  }, 30_000);

  it("while running: the settings read last stay", async () => {
    const real = await createTestDb();
    const gate = await door(real.url);
    gate.up();
    const app = await buildApp({
      config,
      business: garden(),
      database: gate.bundle,
      logStream: { write: () => {} },
    });
    try {
      gate.down();
      await app.inject(message("wamid.gone"));
      await replies(1);
      gate.up();
      await vi.waitFor(
        async () => expect(await health(app)).toEqual([200, { ok: true }]),
        { timeout: 15_000, interval: 200 }
      );
    } finally {
      await app.close();
      await gate.close();
      await real.drop();
    }
  }, 30_000);
});

describe("replacing the saved settings from the file", () => {
  async function replace(
    business: ReturnType<typeof garden>,
    confirm: boolean
  ) {
    const printed: string[] = [];
    await replaceSettings({
      db: running!.database.db,
      config,
      business,
      confirm,
      print: (line) => void printed.push(line),
    });
    return printed.join("\n");
  }

  const changed = () => {
    const business = garden();
    const document = structuredClone(business.document) as Document;
    document.team[0].phone = "972500000088";
    document.brandVoice = "secret-voice";
    return { ...business, document };
  };

  it("lists what differs, no value, and writes only when confirmed", async () => {
    running = await startAssistant();
    const printed = await replace(changed(), false);
    expect(printed).toContain("team[0].phone");
    expect(printed).toContain("brandVoice");
    expect(printed).toContain("Nothing was written");
    expect(printed).not.toMatch(/972500000088|secret-voice|972500000001/);
    expect(await rows()).toHaveLength(1);

    expect(await replace(changed(), true)).toContain("version 2");
    expect((await rows()).map((r) => r["saved_by"])).toEqual([
      expect.any(String),
      "settings:replace",
    ]);
    expect((await saved()).document.brandVoice).toBe("secret-voice");

    expect(await replace(changed(), true)).toContain("Nothing differs");
    expect(await rows()).toHaveLength(2);
  });

  it("writes nothing from a file that is not valid", async () => {
    running = await startAssistant();
    const business = changed();
    business.document.timezone = "Secret/Place";
    await expect(replace(business, true)).rejects.toThrow(/timezone/);
    expect(await rows()).toHaveLength(1);
  });
});

/** Holds one person's message after it began, before the model is asked. */
function held(from: string) {
  let open!: () => void;
  const opened = new Promise<void>((done) => (open = done));
  let reached = false;
  const module: BotModule = {
    id: "gate",
    version: "1.0.0",
    required: true,
    dataSchema: z.object({}),
    promptOrder: 61,
    channels: ["customer"],
    toolNames: {},
    systemPromptFragment: () => null,
    start: () => ({
      prepare: async ({ message }) => {
        if (message.from !== from) return {};
        reached = true;
        await opened;
        return {};
      },
    }),
  };
  return {
    module,
    open,
    wait: () =>
      vi.waitFor(() => expect(reached).toBe(true), { timeout: 10_000 }),
  };
}

const OTHER = "972500000022";

// Longer than the waits inside, so that a failure says what it waited for.
describe(
  "a save while a message waits for its answer",
  { timeout: 30_000 },
  () => {
    const start = async (gate: ReturnType<typeof held>) =>
      (running = await startAssistant({
        deps: { modules: [...ALL_MODULES, gate.module] },
      }));

    /** Another person writes, so the new version is read. */
    async function another(): Promise<void> {
      await running!.say("hello", OTHER);
      await replies(1, OTHER);
    }

    it("leaves it the team and the template it began with", async () => {
      const gate = held(CUSTOMER);
      await start(gate);
      const before = (await saved()).document.channel.templates.ownerUpdate;
      // Nobody of the team has written lately: WhatsApp takes only templates.
      const inner = globalThis.fetch;
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        const body = String(init?.body ?? "");
        return /"to":"97250000000[19]"/.test(body) &&
          !body.includes('"template"')
          ? new Response(JSON.stringify({ error: { code: 131047 } }), {
              status: 400,
            })
          : inner(url, init);
      });
      outside.answers = [
        { text: "Hello." },
        { tool: "pass_request_to_owner", input: { request: "call me back" } },
      ];
      await running!.say("please have someone call me");
      await gate.wait();
      await write((d) => {
        d.team[0]!.phone = "972500000009";
        d.channel.templates.ownerUpdate = "new_owner_update";
      });
      await another();
      gate.open();
      await vi.waitFor(async () => expect(await handled()).toBe(2), {
        timeout: 10_000,
      });
      expect(sentTo(OWNER)).toEqual([before]);
      expect(sentTo("972500000009")).toEqual([]);
    });

    it("leaves it the model's time limit it began with", async () => {
      const gate = held(CUSTOMER);
      await start(gate);
      await write((d) => {
        d.modelTimeLimits = { perCallSeconds: 1, totalSeconds: 1 };
      });
      outside.answers = [{ text: "Hello." }, { hang: true }];
      await running!.say("are you there");
      await gate.wait();
      await write((d) => {
        d.modelTimeLimits = { perCallSeconds: 60, totalSeconds: 150 };
      });
      await another();
      gate.open();
      await replies(1);
      expect(sentTo()[0]).toContain("write");
    });

    it("leaves a voice note the settings it was read with", async () => {
      let open!: () => void;
      const opened = new Promise<void>((done) => (open = done));
      let fetching = false;
      running = await startAssistant({
        env: { TRANSCRIPTION_API_KEY: "test-key" },
      });
      const inner = globalThis.fetch;
      vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
        if (String(url).startsWith("https://media.example.com/")) {
          fetching = true;
          await opened;
        }
        return inner(url, init);
      });
      outside.transcript = "can you help";
      await running.receive({
        type: "audio",
        audio: { id: "v1" },
        from: CUSTOMER,
      });
      await vi.waitFor(() => expect(fetching).toBe(true), { timeout: 10_000 });
      await write(rename("Marigold"));
      await another();
      open();
      await replies(1);
      expect(outside.asked[0]!.system).toContain("Marigold");
      expect(outside.asked[1]!.system).not.toContain("Marigold");
    });
  }
);

describe("a saved document that is not an object", () => {
  it.each(["null", "[]", '"text"', "5"])(
    "%s is a version that is not valid, like any other",
    async (json) => {
      running = await startAssistant();
      await running.database.sql.unsafe(
        `insert into business_settings (version, document, saved_by) values (2, '${json}'::jsonb, 'test')`
      );
      await exchange("hello there");
      expect(sentTo()).toEqual(["Happy to help."]);
      const second = await restart();
      expect(await health(second.app)).toEqual([
        200,
        { ok: true, settings: "older_version" },
      ]);
      const printed: string[] = [];
      await replaceSettings({
        db: running.database.db,
        config,
        business: garden(),
        confirm: true,
        print: (line) => void printed.push(line),
      });
      expect(printed.join("\n")).toContain("version 3");
    }
  );
});

it("tells settings:replace on a database without tables to migrate", async () => {
  const database = await createTestDb({ migrate: false });
  try {
    await expect(
      replaceSettings({
        db: database.db,
        config,
        business: garden(),
        confirm: false,
        print: () => {},
      })
    ).rejects.toThrow(/database has no tables.*npm run db:migrate/s);
  } finally {
    await database.drop();
  }
});

/**
 * Holds the table's lock until `waiting` queries stand before it, so that they
 * all go on at the same moment.
 */
async function together<T>(
  database: DbBundle,
  mode: "share" | "access exclusive",
  waiting: number,
  start: () => Promise<T>[]
): Promise<PromiseSettledResult<T>[]> {
  const holder = await database.sql.reserve();
  await holder`begin`;
  await holder.unsafe(`lock table business_settings in ${mode} mode`);
  const all = Promise.allSettled(start());
  await vi.waitFor(
    async () => {
      const [row] = await database.sql`select count(*)::int as n from pg_locks
        where relation = 'business_settings'::regclass and not granted`;
      expect(row!["n"]).toBe(waiting);
    },
    { timeout: 10_000 }
  );
  await holder`commit`;
  holder.release();
  return all;
}

it("two first starts at the same moment both run on the one row", async () => {
  const database = await createTestDb();
  try {
    // Both have found no row and wait to write it.
    const results = await together(database, "share", 2, () =>
      [1, 2].map(() =>
        buildApp({
          config,
          business: garden(),
          database,
          logStream: { write: () => {} },
        })
      )
    );
    for (const result of results) {
      expect(result.status).toBe("fulfilled");
      if (result.status !== "fulfilled") continue;
      expect(await health(result.value)).toEqual([200, { ok: true }]);
      await result.value.close();
    }
    expect(
      await database.sql`select version from business_settings`
    ).toHaveLength(1);
  } finally {
    await database.drop();
  }
});

it("loads a new version once when many messages arrive together", async () => {
  running = await startAssistant();
  const changed = vi.fn();
  const store = createSettingsStore({
    db: running.database.db,
    config,
    modules: ALL_MODULES,
    seed: garden(),
    log: { debug() {}, info() {}, warn() {}, error() {} },
    changed,
  });
  // All five learn of the new version at once.
  const read = await together(running.database, "access exclusive", 5, () =>
    [1, 2, 3, 4, 5].map(() => store.refresh())
  );
  expect(changed).toHaveBeenCalledTimes(1);
  expect(
    // Each call has its own snapshot, of the one set of settings loaded.
    new Set(read.map((r) => (r.status === "fulfilled" ? r.value!.business : r)))
      .size
  ).toBe(1);
});

it("keeps the last settings while the database is dead", async () => {
  const seen: (string | undefined)[] = [];
  const module: BotModule = {
    id: "clock",
    version: "1.0.0",
    required: true,
    dataSchema: z.object({}),
    promptOrder: 62,
    channels: ["customer"],
    toolNames: {},
    systemPromptFragment: () => null,
    start: (shared) => ({
      jobs: [
        {
          id: "note",
          run: async () => void seen.push(shared.current().business.brandName),
        },
      ],
    }),
  };
  running = await startAssistant();
  const gate = await door(running.database.url);
  gate.up();
  const app = await buildApp({
    config,
    business: garden(),
    database: gate.bundle,
    modules: [...ALL_MODULES, module],
    logStream: { write: () => {} },
  });
  try {
    await write((d) => void (d.brandName = "Marigold"));
    await app.runJobs(new Date());
    gate.down();
    await app.runJobs(new Date());
    expect(seen).toEqual(["Marigold", "Marigold"]);
  } finally {
    await app.close();
    await gate.close();
  }
}, 30_000);

it("says it is busy while there are no settings to answer with", async () => {
  const real = await createTestDb();
  const gate = await door(real.url);
  const log: string[] = [];
  const app = await buildApp({
    config,
    business: () => {
      throw new Error("there is no settings file");
    },
    database: gate.bundle,
    logStream: { write: (line) => void log.push(line) },
  });
  try {
    gate.up();
    await vi.waitFor(
      async () => {
        await health(app);
        expect(log.join("")).toContain("there are no settings to answer with");
      },
      { timeout: 15_000, interval: 200 }
    );
    await app.inject(
      signedDelivery({
        messages: [
          {
            from: CUSTOMER,
            id: "wamid.none",
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: "text",
            text: { body: "hello there" },
          },
        ],
      })
    );
    await replies(1);
    expect(sentTo()[0]).toContain("write");
    expect(outside.asked).toHaveLength(0);
  } finally {
    await app.close();
    await gate.close();
    await real.drop();
  }
}, 30_000);

it("speaks to a voice note in the one language a save left", async () => {
  running = await startAssistant();
  await write((d) => {
    d.supportedLangs = ["he"];
    d.defaultLang = "he";
  });
  await exchange("hello there");
  const voice = () =>
    running!.receive({ type: "audio", audio: { id: "v1" }, from: CUSTOMER });
  const hebrewOnly = (text: string) => {
    expect(text).toMatch(/[\u0590-\u05FF]/);
    expect(text).not.toMatch(/[a-z]{3}/i);
  };
  await voice();
  await replies(2);
  hebrewOnly(sentTo()[1]!);
  // And when the message cannot even be taken.
  await running.database
    .sql`alter table inbound_messages rename to inbound_away`;
  await voice();
  await replies(3);
  hebrewOnly(sentTo()[2]!);
});

describe("a message without typed words", () => {
  /** How often the newest saved version is asked for from now on. */
  function countReads(): () => number {
    const select = vi.spyOn(running!.database.db, "select");
    return () =>
      select.mock.calls.filter(([fields]) => fields && "version" in fields)
        .length;
  }

  it.each([
    ["a voice note", { type: "audio", audio: { id: "v1" } }],
    ["a picture", { type: "image" }],
  ])("reads the settings once for %s", async (_name, message) => {
    running = await startAssistant({
      env: { TRANSCRIPTION_API_KEY: "test-key" },
    });
    outside.transcript = "can you help";
    await exchange("hello there");
    const reads = countReads();
    await running.receive({ ...message, from: CUSTOMER });
    await vi.waitFor(async () => expect(await handled()).toBe(2), {
      timeout: 10_000,
    });
    expect(sentTo()).toHaveLength(2);
    expect(reads()).toBe(1);
  });
});
