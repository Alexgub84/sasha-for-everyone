/**
 * The owner's erase command, run as built (`npm run build` first), on a real
 * Postgres. After it, no table but the do-not-contact list holds the number.
 */
import { execFile } from "node:child_process";
import { fileURLToPath } from "node:url";
import * as schema from "@sasha/db/schema";
import { saveSettings } from "@sasha/db/business-settings";
import { getTableColumns, getTableName, is, sql } from "drizzle-orm";
import { PgTable } from "drizzle-orm/pg-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  createTestDb,
  type TestDb,
} from "../../../../packages/db/tests/test-db.js";
import { PERSON_DATA } from "../../../../packages/db/src/erase-person.js";
import { ENV, exampleBusiness } from "../helpers/outside-world.js";

const ROOT = fileURLToPath(new URL("../../../..", import.meta.url));

const RINA = "972500000021";
const GILAD = "972500000022";
const TAL = "972500000025";
const MAYA = "972500000023";
/** The last nine digits: what a number written as 05X... still holds. */
const tail = (phone: string): string => phone.slice(-9);

let database: TestDb;
beforeEach(async () => {
  database = await createTestDb();
});
afterEach(async () => {
  await database.drop();
});

interface Run {
  code: number;
  out: string;
  err: string;
}

/** The command an owner runs on a built copy. */
function erase(...args: string[]): Promise<Run> {
  return new Promise((resolve) => {
    execFile(
      process.execPath,
      ["apps/assistant/dist/erase-person.js", ...args],
      {
        cwd: ROOT,
        env: {
          PATH: process.env["PATH"],
          ...ENV,
          DATABASE_URL: database.url,
          BUSINESS_CONFIG_PATH: "examples/garden-care.yaml",
        },
      },
      (error, out, err) =>
        resolve({ code: error ? Number(error.code) : 0, out, err })
    );
  });
}

/** A row of every table that holds a person, each with the number in it. */
async function seed(phone: string, name: string): Promise<void> {
  const { db } = database;
  const key = `${phone}|${phone}@c.us`;
  const local = `0${phone.slice(3, 5)}-${phone.slice(5, 8)}-${phone.slice(8)}`;
  const text = `${name}, ${phone}`;
  const now = new Date();
  await db
    .insert(schema.sessions)
    .values({ key, phoneNumber: phone, chatId: `${phone}@c.us` });
  await db
    .insert(schema.sessionMessages)
    .values({ sessionKey: key, role: "user", content: text });
  await db.insert(schema.aiCalls).values({
    sessionKey: key,
    chatId: `${phone}@c.us`,
    requestId: "r",
    model: "m",
    systemPrompt: text,
    messages: [{ role: "user", content: text }],
    responseText: text,
    promptTokens: 1,
    completionTokens: 1,
    latencyMs: 1,
  });
  const [lead] = await db
    .insert(schema.leads)
    .values({ name, phone: local })
    .returning({ id: schema.leads.id });
  const leadId = lead!.id;
  await db.insert(schema.conversations).values({ leadId, body: text });
  await db.insert(schema.leadEvents).values({
    leadId,
    actor: "system",
    kind: "create",
    changes: { note: { from: null, to: text } },
  });
  await db.insert(schema.leadAdReferrals).values({
    leadId,
    adId: "ad",
    sourceType: "ad",
    headline: text,
    messageId: `ref-${name}`,
    receivedAt: now,
  });
  // One found by its lead, one only by the number typed into the form.
  await db.insert(schema.metaLeadInbox).values([
    {
      leadgenId: `by-lead-${name}`,
      pageId: "p",
      leadId,
      receivedAt: now,
      fieldData: [{ name: "note", values: [text] }],
    },
    {
      leadgenId: `by-form-${name}`,
      pageId: "p",
      receivedAt: now,
      fieldData: [
        {
          name: "phone_number",
          values: [`+972 ${local.slice(1)}`],
        },
      ],
    },
  ]);
  await db.insert(schema.clients).values({ phone, name });
  await db.insert(schema.ownerRequests).values({ phone, request: text });
  await db.insert(schema.notificationDeliveries).values([
    { recipientPhone: phone, dedupeKey: "stop-notice" },
    { recipientPhone: "owed", dedupeKey: `owed|${phone}` },
  ]);
  await db.insert(schema.operatorCustomerMode).values({ operatorPhone: phone });
  await db
    .insert(schema.taskDigestSubscriptions)
    .values({ recipientPhone: phone, digestTimezone: "Asia/Jerusalem" });
  await db.insert(schema.tasks).values([
    { body: text, createdByPhone: phone },
    { body: text, createdByPhone: "972500000002", ownerPhone: phone },
  ]);
  await db.insert(schema.inboundMessages).values({
    messageId: `in-${name}`,
    payload: { from: phone, text: { body: text } },
  });
  await db.insert(schema.eventSignups).values({
    signupId: `signup-${name}`,
    leadId,
    phone,
    eventDate: "2027-01-01",
  });
  await db
    .insert(schema.contactSuppressions)
    .values({ phone, reason: "asked to stop", createdAt: now });
}

/** The tables the database really has, whoever added them. */
async function tables(): Promise<string[]> {
  const rows = await database.sql<{ name: string }[]>`
    select table_name as name from information_schema.tables
    where table_schema = 'public' and table_type = 'BASE TABLE'`;
  return rows.map((r) => r.name).sort();
}

/** Every row of every table, as text. */
async function dump(): Promise<Record<string, string[]>> {
  const all: Record<string, string[]> = {};
  for (const table of await tables()) {
    const rows = await database.db.execute<{ row: string }>(
      sql`select t::text as row from ${sql.identifier(table)} t`
    );
    all[table] = rows.map((r) => r.row).sort();
  }
  return all;
}

/** True when the row holds the number, however it was punctuated. */
const holds = (row: string, phone: string): boolean =>
  row.replace(/[ ()+-]/g, "").includes(tail(phone));

const without = (all: Record<string, string[]>, phone: string) =>
  Object.fromEntries(
    Object.entries(all).map(([table, rows]) => [
      table,
      table === "contact_suppressions"
        ? rows
        : rows.filter((row) => !holds(row, phone)),
    ])
  );

const schemaTables = (): PgTable[] =>
  (Object.values(schema) as unknown[]).filter((value): value is PgTable =>
    is(value, PgTable)
  );

describe("erasing one person", () => {
  it("after erasing a number no table but the stop list holds it", async () => {
    // Every table says how a person is erased from it, and no other is there.
    const classified = Object.keys(PERSON_DATA)
      .map((key) =>
        getTableName(schema[key as keyof typeof PERSON_DATA] as PgTable)
      )
      .sort();
    expect(classified).toEqual(schemaTables().map(getTableName).sort());
    expect(await tables()).toEqual(classified);
    for (const [key, rule] of Object.entries(PERSON_DATA)) {
      if ("where" in rule) continue;
      const table = schema[key as keyof typeof PERSON_DATA] as PgTable;
      const columns = Object.values(getTableColumns(table)).map((c) => c.name);
      expect(columns.filter((c) => /phone/.test(c)).join()).toBe(
        key === "contactSuppressions" ? "phone" : ""
      );
    }

    await seed(RINA, "Rina");
    await seed(GILAD, "Gilad");
    const before = await dump();
    // A table that is searched by phone but not seeded would prove nothing.
    for (const [key, rule] of Object.entries(PERSON_DATA)) {
      if (!("where" in rule)) continue;
      const name = getTableName(
        schema[key as keyof typeof PERSON_DATA] as PgTable
      );
      for (const phone of [RINA, GILAD]) {
        expect(
          before[name]!.filter((row) => holds(row, phone)).length,
          `${name} is not seeded for ${phone}`
        ).toBeGreaterThan(0);
      }
    }

    const dry = await erase("050-000-0021");
    expect(dry.err).toBe("");
    expect(dry.code).toBe(0);
    expect(dry.out).toContain("Nothing was erased");
    expect(await dump()).toEqual(before);

    const done = await erase("050-000-0021", "--confirm");
    expect(done.err).toBe("");
    expect(done.code).toBe(0);
    const after = await dump();
    for (const [table, rows] of Object.entries(after)) {
      if (table === "contact_suppressions") continue;
      expect(
        rows.filter((row) => holds(row, RINA)),
        `${table} still holds the number`
      ).toEqual([]);
    }
    expect(after["contact_suppressions"]).toEqual(
      before["contact_suppressions"]
    );
    // The other person lost nothing, and nothing else went.
    expect(after).toEqual(without(before, RINA));

    // Names of tables, counts and numbers, never a name or a text.
    for (const out of [dry.out, done.out]) {
      expect(out).toMatch(/^- meta_lead_inbox: 2$/m);
      expect(out).toMatch(/^- tasks: 2$/m);
      expect(out).not.toContain("Rina");
    }
    // The count run shows whose lead and remembered details would go.
    expect(dry.out).toMatch(/^- leads: 1\n {4}050-000-0021$/m);
    expect(dry.out).toMatch(/^- clients: 1\n {4}972500000021$/m);
    expect(done.out).not.toContain(tail(RINA));
  }, 30_000);

  it("leaves a lead that only shares the ending, and lists it", async () => {
    const { db } = database;
    const other = "+44 500 000021";
    const made = await db
      .insert(schema.leads)
      .values([
        { name: "Rina", phone: "+972 50-000-0021" },
        { name: "Gilad", phone: other },
      ])
      .returning({ id: schema.leads.id });
    for (const [i, { id }] of made.entries()) {
      await db
        .insert(schema.conversations)
        .values({ leadId: id, body: `${i}` });
      await db.insert(schema.leadEvents).values({
        leadId: id,
        actor: "system",
        kind: "create",
        changes: {},
      });
    }
    // A form row with no lead, and another lead's old number.
    await db.insert(schema.metaLeadInbox).values({
      leadgenId: "other",
      pageId: "p",
      receivedAt: new Date(),
      fieldData: [{ name: "phone_number", values: ["+44500000021"] }],
    });
    await db.insert(schema.leadEvents).values({
      leadId: made[1]!.id,
      actor: "system",
      kind: "phone",
      changes: { phone: { from: "+44 500 000021", to: other } },
    });
    await db.insert(schema.notificationDeliveries).values({
      recipientPhone: "owed",
      dedupeKey: "owed|44500000021",
    });
    const before = await dump();

    const listed = [
      "Same ending, different number, not erased:",
      `- leads: ${other}`,
      "- meta_lead_inbox: +44500000021",
    ];
    const dry = await erase("050-000-0021");
    const done = await erase("050-000-0021", "--confirm");
    expect(done.code).toBe(0);

    const after = await dump();
    expect(after["leads"]).toEqual([
      before["leads"]!.find((row) => row.includes(other)),
    ]);
    expect(after["conversations"]).toHaveLength(1);
    expect(after["lead_events"]).toEqual(
      before["lead_events"]!.filter((row) => row.includes(made[1]!.id))
    );
    expect(after["meta_lead_inbox"]).toEqual(before["meta_lead_inbox"]);
    expect(after["notification_deliveries"]).toEqual(
      before["notification_deliveries"]
    );
    for (const line of listed) {
      expect(dry.out).toContain(line);
      expect(done.out).toContain(line);
    }

    // With the stored number as it is listed, the owner can erase that one too.
    expect((await erase(other, "--confirm")).code).toBe(0);
    expect((await dump())["leads"]).toEqual([]);
  }, 30_000);

  it("takes an old number out of the change record of a lead that stays", async () => {
    const { db } = database;
    const [lead] = await db
      .insert(schema.leads)
      .values({ name: "Maya", phone: MAYA })
      .returning({ id: schema.leads.id });
    await db.insert(schema.leadEvents).values({
      leadId: lead!.id,
      actor: "system",
      kind: "phone",
      changes: { phone: { from: "050-000-0025", to: MAYA } },
    });

    expect((await erase(TAL, "--confirm")).code).toBe(0);
    const after = await dump();
    expect(after["leads"]).toHaveLength(1);
    expect(after["lead_events"]).toHaveLength(1);
    expect(holds(after["lead_events"]![0]!, TAL)).toBe(false);
  });

  it("refuses the number of a team member, and erases nothing", async () => {
    await seed("972500000001", "Tamir");
    const before = await dump();
    const run = await erase("050-000-0001", "--confirm");
    expect(run.code).toBe(1);
    expect(run.err).toContain("belongs to a member of the team");
    expect(await dump()).toEqual(before);
  });

  it("takes the team from the settings saved in the database", async () => {
    const { document } = exampleBusiness("garden-care");
    const saved = structuredClone(document) as { team: { phone?: string }[] };
    saved.team[1]!.phone = TAL;
    await saveSettings(database.db, 0, saved, "test");

    const run = await erase(TAL);
    expect(run.code).toBe(1);
    expect(run.err).toContain("belongs to a member of the team");
  });

  it.each([
    [[]],
    [["0500"]],
    [["Rina"]],
    [["050-000-0021", "--confrim"]],
    [["050-000-0021", "050-000-0022"]],
  ])("refuses %j and erases nothing", async (args) => {
    await seed(RINA, "Rina");
    const before = await dump();
    const run = await erase(...args);
    expect(run.code).toBe(1);
    expect(run.err).toContain("npm run person:erase");
    expect(await dump()).toEqual(before);
  });
});
