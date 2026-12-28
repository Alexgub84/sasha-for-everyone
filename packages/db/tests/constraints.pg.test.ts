import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { sql } from "drizzle-orm";
import {
  businessSettings,
  aiCalls,
  clients,
  contactSuppressions,
  inboundMessages,
  ownerRequests,
  conversations,
  eventDates,
  eventSignups,
  instructionDefaults,
  instructionOverrideHistory,
  instructionOverrides,
  leadAdReferrals,
  leadEvents,
  leads,
  metaLeadInbox,
  notificationDeliveries,
  operatorCustomerMode,
  sessionMessages,
  sessions,
  settings,
  shoppingItems,
  taskDigestSubscriptions,
  tasks,
} from "../src/schema.js";
import { createTestDb } from "./test-db.js";

/** What the database itself refuses, and what it does not. */
const testDb = await createTestDb();
const { db } = testDb;
afterAll(testDb.drop);

const NOW = new Date();
const PHONE = "972500000021";

const chat = { key: "chat-1", phoneNumber: PHONE, chatId: "chat-1" };
const lead = { id: "lead-1", name: "Rina Sela" };
const message = {
  sessionKey: chat.key,
  role: "user" as const,
  content: "hello",
};
const aiCall = {
  sessionKey: chat.key,
  chatId: chat.chatId,
  requestId: "request-1",
  model: "model",
  systemPrompt: "prompt",
  messages: [],
  responseText: "answer",
  promptTokens: 1,
  completionTokens: 1,
  latencyMs: 1,
};
const note = { leadId: lead.id, body: "called" };
const change = { leadId: lead.id, actor: "web", kind: "note", changes: {} };
const referral = {
  leadId: lead.id,
  adId: "ad-1",
  sourceType: "ad",
  messageId: "wamid-1",
  receivedAt: NOW,
};
const signup = {
  signupId: "signup-1",
  leadId: lead.id,
  phone: PHONE,
  eventDate: "2026-11-05",
};

beforeEach(async () => {
  const tables = await db.execute<{ name: string }>(sql`
    select table_name as name from information_schema.tables
    where table_schema = 'public'`);
  const list = [...tables].map((t) => `"${t.name}"`).join(", ");
  await db.execute(sql.raw(`truncate ${list}`));
  await db.insert(sessions).values(chat);
  await db.insert(leads).values(lead);
});

/** The name of the Postgres constraint that refused the statement. */
async function refusedBy(statement: PromiseLike<unknown>): Promise<string> {
  try {
    await statement;
  } catch (err) {
    const cause = (err as { cause?: { constraint_name?: string } }).cause;
    return cause?.constraint_name ?? String(err);
  }
  return "accepted";
}

const instruction = {
  key: "k",
  lang: "en",
  version: 1,
  hash: "h",
  body: "b",
  module: "m",
  channel: "customer",
  position: 1,
  title: "t",
  kind: "ordinary" as const,
  editable: false,
  placeholders: [],
  requiredTokens: [],
};

// Every unique rule in the schema, and an insert that breaks it.
const UNIQUE: Record<string, () => Promise<string>> = {
  sessions_pkey: () => refusedBy(db.insert(sessions).values(chat)),
  leads_pkey: () => refusedBy(db.insert(leads).values(lead)),
  session_messages_pkey: () => twice(sessionMessages, { ...message, id: 1 }),
  ai_calls_pkey: () => twice(aiCalls, { ...aiCall, id: 1 }),
  clients_pkey: () => twice(clients, { phone: PHONE }),
  conversations_pkey: () => twice(conversations, { ...note, id: "n" }),
  lead_events_pkey: () => twice(leadEvents, { ...change, id: "e" }),
  lead_ad_referrals_pkey: async () => {
    await db.insert(leadAdReferrals).values({ ...referral, id: "r" });
    return refusedBy(
      db
        .insert(leadAdReferrals)
        .values({ ...referral, id: "r", messageId: "wamid-2" })
    );
  },
  lead_ad_referrals_message_id_unique: () => twice(leadAdReferrals, referral),
  meta_lead_inbox_pkey: () =>
    twice(metaLeadInbox, { leadgenId: "g", pageId: "p", receivedAt: NOW }),
  event_dates_pkey: () =>
    twice(eventDates, { date: "2026-11-05", updatedBy: "web" }),
  event_signups_pkey: () => twice(eventSignups, signup),
  tasks_pkey: () =>
    twice(tasks, { id: "t", body: "prune", createdByPhone: PHONE }),
  task_digest_subscriptions_pkey: () =>
    twice(taskDigestSubscriptions, {
      recipientPhone: PHONE,
      digestTimezone: "Europe/Lisbon",
    }),
  shopping_items_pkey: async () => {
    const item = { id: "i", list: "to_buy" as const, name: "Twine" };
    await db.insert(shoppingItems).values({ ...item, normalizedName: "a" });
    return refusedBy(
      db.insert(shoppingItems).values({ ...item, normalizedName: "b" })
    );
  },
  shopping_items_list_normalized_name_idx: () =>
    twice(shoppingItems, {
      list: "to_buy",
      name: "Twine",
      normalizedName: "twine",
    }),
  settings_pkey: () => twice(settings, {}),
  business_settings_pkey: () =>
    twice(businessSettings, { version: 1, document: {}, savedBy: "web" }),
  instruction_defaults_key_lang_version_pk: () =>
    twice(instructionDefaults, instruction),
  instruction_overrides_key_lang_pk: () =>
    twice(instructionOverrides, {
      key: "k",
      lang: "en",
      text: "t",
      basedOnDefaultHash: "h",
      updatedBy: "web",
    }),
  instruction_override_history_pkey: () =>
    twice(instructionOverrideHistory, {
      id: 1,
      key: "k",
      lang: "en",
      changedBy: "web",
    }),
  operator_customer_mode_pkey: () =>
    twice(operatorCustomerMode, { operatorPhone: PHONE }),
  notification_deliveries_recipient_phone_dedupe_key_pk: () =>
    twice(notificationDeliveries, {
      recipientPhone: PHONE,
      dedupeKey: "reminder|1",
    }),
  owner_requests_pkey: () =>
    twice(ownerRequests, { id: 1, phone: PHONE, request: "call me" }),
  inbound_messages_pkey: () => twice(inboundMessages, { messageId: "wamid.1" }),
  contact_suppressions_pkey: () =>
    twice(contactSuppressions, {
      phone: PHONE,
      reason: "stop",
      createdAt: NOW,
    }),
};

async function twice<T extends Parameters<typeof db.insert>[0]>(
  table: T,
  row: T["$inferInsert"]
): Promise<string> {
  await db.insert(table).values(row as never);
  return refusedBy(db.insert(table).values(row as never));
}

describe("unique rules", () => {
  it("has a case here for every unique rule in the database", async () => {
    const found = await db.execute<{ name: string }>(sql`
      select indexname as name from pg_indexes
      where schemaname = 'public' and indexdef like 'CREATE UNIQUE%'`);
    expect(Object.keys(UNIQUE).sort()).toEqual(
      [...found].map((r) => r.name).sort()
    );
  });

  it.each(Object.keys(UNIQUE))("%s refuses the repeat", async (name) => {
    expect(await UNIQUE[name]!()).toBe(name);
  });
});

describe("links between tables", () => {
  const count = async (table: string): Promise<number> => {
    const [row] = await db.execute<{ n: number }>(
      sql.raw(`select count(*)::int as n from ${table}`)
    );
    return row!.n;
  };

  it.each([
    ["session_messages", () => db.insert(sessionMessages).values(message)],
    ["ai_calls", () => db.insert(aiCalls).values(aiCall)],
  ])("deleting a chat deletes its %s", async (table, insert) => {
    await insert();
    await db.delete(sessions);
    expect(await count(table)).toBe(0);
  });

  it.each([
    ["conversations", () => db.insert(conversations).values(note)],
    ["lead_ad_referrals", () => db.insert(leadAdReferrals).values(referral)],
  ])("deleting a lead deletes its %s", async (table, insert) => {
    await insert();
    await db.delete(leads);
    expect(await count(table)).toBe(0);
  });

  it("deleting a lead keeps its sign-ups and clears the link", async () => {
    await db.insert(eventSignups).values(signup);
    await db.delete(leads);
    const [row] = await db.select().from(eventSignups);
    expect(row?.leadId).toBeNull();
  });

  it("a lead with a record of changes is not deleted", async () => {
    await db.insert(leadEvents).values(change);
    expect(await refusedBy(db.delete(leads))).toBe(
      "lead_events_lead_id_leads_id_fk"
    );
    expect(await count("leads")).toBe(1);
  });

  it.each([
    [
      "session_messages",
      () =>
        db.insert(sessionMessages).values({ ...message, sessionKey: "none" }),
    ],
    [
      "ai_calls",
      () => db.insert(aiCalls).values({ ...aiCall, sessionKey: "none" }),
    ],
    [
      "conversations",
      () => db.insert(conversations).values({ ...note, leadId: "none" }),
    ],
    [
      "lead_events",
      () => db.insert(leadEvents).values({ ...change, leadId: "none" }),
    ],
    [
      "lead_ad_referrals",
      () => db.insert(leadAdReferrals).values({ ...referral, leadId: "none" }),
    ],
    [
      "event_signups",
      () => db.insert(eventSignups).values({ ...signup, leadId: "none" }),
    ],
  ])("%s cannot point at a row that does not exist", async (table, insert) => {
    expect(await refusedBy(insert())).toContain(`${table}_`);
    expect(await count(table)).toBe(0);
  });
});

// Pinned so that whoever builds these flows knows the database will not help.
describe("repeats the database accepts", () => {
  it("the same message of a chat, twice", async () => {
    await db.insert(sessionMessages).values(message);
    expect(await refusedBy(db.insert(sessionMessages).values(message))).toBe(
      "accepted"
    );
  });

  it("two chats holding the same booked time", async () => {
    const bookedMeeting = {
      eventId: "e1",
      start: "2026-11-05T10:00:00+02:00",
      end: "2026-11-05T10:30:00+02:00",
      summary: "Pruning",
    };
    expect(
      await refusedBy(
        db.insert(sessions).values([
          { ...chat, key: "a", bookedMeeting },
          { ...chat, key: "b", bookedMeeting },
        ])
      )
    ).toBe("accepted");
  });

  it("one person on one event under two sign-up ids", async () => {
    await db.insert(eventSignups).values(signup);
    expect(
      await refusedBy(
        db.insert(eventSignups).values({ ...signup, signupId: "signup-2" })
      )
    ).toBe("accepted");
  });
});
