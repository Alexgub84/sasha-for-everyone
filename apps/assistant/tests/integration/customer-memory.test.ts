/**
 * Nothing saves a customer's name yet, the documents say so, and a row put in
 * `clients` by hand is read only while `customer-memory` is on.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOMER,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

/** The WhatsApp profile name the helper sends with every message. */
const PROFILE_NAME = "Rina Sela";

const ROOT = fileURLToPath(new URL("../../../../", import.meta.url));
const read = (path: string): string => readFileSync(ROOT + path, "utf8");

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

const replies = (n: number) =>
  vi.waitFor(() => expect(outside.sent).toHaveLength(n), { timeout: 10_000 });

/** A greeting from a number whose row in `clients` was put there by hand. */
async function greetKnown(business: string): Promise<Running> {
  const app = await startAssistant({ business });
  running = app;
  await app.database
    .sql`insert into clients (phone, name) values (${CUSTOMER}, 'Maya')`;
  await app.say("שלום");
  await replies(1);
  return app;
}

/** The tables that hold these words anywhere in a row. */
async function tablesHolding(app: Running, words: string): Promise<string[]> {
  const { sql } = app.database;
  const tables = await sql`
    select table_name from information_schema.tables
    where table_schema = 'public'`;
  expect(tables.length).toBeGreaterThan(0);
  const holding: string[] = [];
  for (const table of tables) {
    const name = String(table["table_name"]);
    const found = await sql`
      select 1 from ${sql(name)} t where t::text like ${`%${words}%`} limit 1`;
    if (found.length > 0) holding.push(name);
  }
  return holding;
}

describe("customer memory", () => {
  it("nothing saves or claims customer memory", async () => {
    const app = await startAssistant();
    running = app;
    outside.answers = [
      { tool: "end_conversation" },
      { text: "Bye." },
      { text: "Hello again." },
    ];
    await app.say("שלום");
    await replies(1);
    await app.say("עוד שאלה");
    await replies(2);

    const { sql } = app.database;
    const conversations =
      await sql`select distinct conversation_id from session_messages`;
    expect(conversations).toHaveLength(2);
    expect(await sql`select * from clients`).toEqual([]);
    expect(JSON.stringify(outside.asked)).not.toContain(PROFILE_NAME);
    // A message is kept until it is answered, then its words are removed.
    await vi.waitFor(async () =>
      expect(await tablesHolding(app, PROFILE_NAME)).toEqual([])
    );

    const source = "apps/assistant/src";
    const writes = readdirSync(ROOT + source, {
      recursive: true,
      encoding: "utf8",
    })
      .filter((file) => file.endsWith(".ts") && !file.endsWith(".test.ts"))
      .some((file) =>
        /clientStore\??\.upsert\(/.test(read(`${source}/${file}`))
      );
    // Once something writes the table, the documents are to be rewritten.
    if (!writes) {
      expect(read("docs/assistant.md").replace(/\s+/g, " ")).toContain(
        "Nothing in the program saves a customer's name or e-mail yet"
      );
      expect(read("README.md")).not.toMatch(
        /returning customer|customer memory|by name|(remembers?|memory)[^.\n]*\b(customers?|names?|conversations?|chats?)\b/i
      );
    }
  });

  it("gives no saved name to the model while customer-memory is off", async () => {
    await greetKnown("nail-salon");
    expect(JSON.stringify(outside.asked[0])).not.toContain("Maya");
    // She is still asked to say who she is.
    expect(outside.asked[0]!.last).toContain("ה-AI");
  });

  it("gives a saved name to the model while customer-memory is on", async () => {
    await greetKnown("garden-care");
    expect(outside.asked[0]!.system).toContain("Maya");
    expect(outside.asked[0]!.last).not.toContain("ה-AI");
  });
});
