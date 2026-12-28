import {
  pgTable,
  pgEnum,
  index,
  uniqueIndex,
  primaryKey,
  text,
  timestamp,
  serial,
  integer,
  boolean,
  jsonb,
  date,
  time,
  check,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";

/** A phone number as WhatsApp sends it: digits, starting with a country code. */
const isPhone = (column: AnyPgColumn) => sql`${column} ~ '^[1-9][0-9]{7,14}$'`;

/** Lifecycle of a session row. Sessions are never deleted: completing one
 * (idle TTL or the end_conversation tool) marks it "completed" and the next
 * inbound message from the same phone|chatId opens a fresh episode. */
export const sessionStatusEnum = pgEnum("session_status", [
  "active",
  "completed",
]);

export const sessions = pgTable(
  "sessions",
  {
    key: text("key").primaryKey(),
    phoneNumber: text("phone_number").notNull(),
    chatId: text("chat_id").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    lastActiveAt: timestamp("last_active_at").notNull().defaultNow(),
    botPausedAt: timestamp("bot_paused_at"),
    /**
     * Which chat channel owns the session (the customer one, or another). Changed
     * by a keyword that enters or leaves a channel.
     */
    instanceId: text("instance_id").notNull().default("main"),
    detectedLang: text("detected_lang"),
    /**
     * Lifecycle status. "active" while the conversation is live; flipped to
     * "completed" on idle-TTL expiry or end_conversation (the row is NOT
     * deleted, so transcript + ai_calls survive for analytics).
     */
    status: sessionStatusEnum("status").notNull().default("active"),
    /** When the session was last marked completed. Null while active. */
    completedAt: timestamp("completed_at"),
    /**
     * Current conversation episode. A returning visitor reuses the same row but
     * gets a new conversationId, so the history starts empty again while earlier
     * episodes stay readable under their own id.
     */
    conversationId: text("conversation_id")
      .notNull()
      .default(sql`gen_random_uuid()::text`)
      .$defaultFn(createId),
    /**
     * The customer's latest confirmed booking, put into the prompt on later turns
     * so the model does not see its own event as a taken slot. start and end are
     * ISO 8601 with an explicit offset. Null until the first booking; kept when a
     * new episode starts, because the calendar event still exists.
     */
    bookedMeeting: jsonb("booked_meeting").$type<{
      eventId: string;
      start: string;
      end: string;
      summary: string;
      /** The name given in the conversation, if any. */
      customerName?: string;
    }>(),
  },
  (t) => [
    check("sessions_phone_number_digits", isPhone(t.phoneNumber)),
    // For closing the idle chats, asked on every message.
    index("sessions_status_last_active_at_idx").on(t.status, t.lastActiveAt),
  ]
);

export const sessionMessages = pgTable(
  "session_messages",
  {
    id: serial("id").primaryKey(),
    sessionKey: text("session_key")
      .notNull()
      .references(() => sessions.key, { onDelete: "cascade" }),
    /**
     * The episode this message belongs to (sessions.conversationId when it was
     * written). History is read for the current episode only.
     */
    conversationId: text("conversation_id"),
    role: text("role", { enum: ["user", "assistant"] }).notNull(),
    content: text("content").notNull(),
    /** An assistant message that is the model's own words, not a fixed one. */
    byModel: boolean("by_model").notNull().default(false),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    // For "has the model ever answered this number", asked on every message.
    index("session_messages_by_model_idx")
      .on(table.sessionKey)
      .where(sql`${table.byModel}`),
    // For the history of the current episode, in order.
    index("session_messages_episode_idx").on(
      table.sessionKey,
      table.conversationId,
      table.createdAt
    ),
  ]
);

/**
 * A call whose words were not emptied yet. The index and the query that empties
 * them both use it: written differently, the query would not use the index.
 */
export const aiCallHasWords = (
  t: Record<
    "systemPrompt" | "responseText" | "messages" | "toolCalls",
    AnyPgColumn
  >
) =>
  sql`(${t.systemPrompt} <> '' or ${t.responseText} <> '' or ${t.messages} <> '[]'::jsonb or ${t.toolCalls} is not null)`;

export const aiCalls = pgTable(
  "ai_calls",
  {
    id: serial("id").primaryKey(),
    sessionKey: text("session_key")
      .notNull()
      .references(() => sessions.key, { onDelete: "cascade" }),
    /** The episode of this call, for token and cost totals per conversation. */
    conversationId: text("conversation_id"),
    chatId: text("chat_id").notNull(),
    requestId: text("request_id").notNull(),
    model: text("model").notNull(),
    systemPrompt: text("system_prompt").notNull(),
    messages: jsonb("messages").notNull(),
    responseText: text("response_text").notNull(),
    toolCalls: jsonb("tool_calls"),
    promptTokens: integer("prompt_tokens").notNull(),
    completionTokens: integer("completion_tokens").notNull(),
    cacheReadInputTokens: integer("cache_read_input_tokens")
      .notNull()
      .default(0),
    cacheCreationInputTokens: integer("cache_creation_input_tokens")
      .notNull()
      .default(0),
    latencyMs: integer("latency_ms").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    // For the last day's token spend, read at the start.
    index("ai_calls_created_at_idx").on(t.createdAt),
    // For the removal of old words: only the rows that still have some.
    index("ai_calls_with_words_idx").on(t.createdAt).where(aiCallHasWords(t)),
  ]
);

// ---------------------------------------------------------------------------
// Leads. Ids are cuid2, made in the app, so every writer mints them alike.
// ---------------------------------------------------------------------------

/** Sales pipeline stage. */
export const leadStatusEnum = pgEnum("lead_status", [
  "new",
  "contacted",
  "qualified",
  "proposal",
  "won",
  "lost",
]);

/** Final outcome, set when a lead is closed; "pending" while still open. */
export const leadOutcomeEnum = pgEnum("lead_outcome", [
  "pending",
  "won",
  "lost",
  "disqualified",
]);

/** How the lead (or a conversation touch) reached us. */
export const leadChannelEnum = pgEnum("lead_channel", [
  "whatsapp",
  "phone",
  "email",
  "referral",
  "web",
  "other",
]);

export const leads = pgTable(
  "leads",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    name: text("name").notNull(),
    company: text("company"),
    /**
     * As a person or an ad form wrote it, so no format is enforced: the country
     * is not known. Lookups compare the last nine digits.
     */
    phone: text("phone"),
    email: text("email"),
    status: leadStatusEnum("status").notNull().default("new"),
    outcome: leadOutcomeEnum("outcome"),
    channel: leadChannelEnum("channel").notNull().default("whatsapp"),
    /** Estimated deal size in the smallest unit (agorot), to avoid float money. */
    estimatedValue: integer("estimated_value"),
    /** Set by whoever creates the lead; nothing requires it. */
    ownerId: text("owner_id"),
    /** What the business does, as free text, distinct from `company` (the name). */
    businessDescription: text("business_description"),
    /** Short conversation summary, distinct from free-form `notes`. */
    summary: text("summary"),
    /**
     * Who is on the hook for this lead: a team member's `leadKey` from the
     * business config, or "assistant" until someone takes it.
     */
    responsible: text("responsible").notNull().default("assistant"),
    notes: text("notes"),
    nextFollowUpAt: timestamp("next_follow_up_at"),
    /** Which flow captured the lead. Null is the main conversation. */
    source: text("source"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    index("leads_status_idx").on(table.status),
    index("leads_next_follow_up_at_idx").on(table.nextFollowUpAt),
    index("leads_responsible_idx").on(table.responsible),
    index("leads_source_idx").on(table.source),
  ]
);

export const conversations = pgTable(
  "conversations",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    leadId: text("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    channel: leadChannelEnum("channel"),
    occurredAt: timestamp("occurred_at").notNull().defaultNow(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (table) => [
    index("conversations_lead_id_occurred_at_idx").on(
      table.leadId,
      table.occurredAt
    ),
  ]
);

/**
 * Audit trail: who changed which lead field. One row per lead
 * write, inserted in the SAME transaction as the write by the shared lead
 * layer (`@sasha/db/leads`), so a change without its row cannot exist.
 * `actor` is `chat:<team member name>`, `web`, or `system`; `kind` is
 * create | status | close | details | note | phone; `changes` is
 * `{ field: { from, to } }`.
 */
export const leadEvents = pgTable(
  "lead_events",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    leadId: text("lead_id")
      .notNull()
      .references(() => leads.id),
    at: timestamp("at").notNull().defaultNow(),
    actor: text("actor").notNull(),
    kind: text("kind").notNull(),
    changes: jsonb("changes").notNull(),
  },
  (table) => [index("lead_events_lead_id_at_idx").on(table.leadId, table.at)]
);

/**
 * Per-operator "customer mode" flag. A row's existence = "this operator asked
 * to be treated as a customer" (via the /customer on command); /customer off
 * deletes the row. Lives in its own per-phone table (not on the session row)
 * because the flag must survive episode completion, idle TTL, and restarts:
 * an operator may run several test conversations before toggling off.
 */
export const operatorCustomerMode = pgTable(
  "operator_customer_mode",
  {
    /** Bare international form (normalized, no @c.us). */
    operatorPhone: text("operator_phone").primaryKey(),
    enabledAt: timestamp("enabled_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "operator_customer_mode_operator_phone_digits",
      isPhone(t.operatorPhone)
    ),
  ]
);

/**
 * What has already been sent, so a notification goes out once across many cron
 * runs and restarts. A row is claimed with `INSERT ... ON CONFLICT DO NOTHING`
 * on (recipient_phone, dedupe_key), and deleted when the send fails so a later
 * run retries. Example keys: `reminder|<calendar event id>`,
 * `owner-summary|<YYYY-MM-DD>`. The recipient is a phone number, or one of two
 * words: `owed` (something still to be sent) and `__telegram__` (the operator's
 * alert channel).
 */
export const notificationDeliveries = pgTable(
  "notification_deliveries",
  {
    recipientPhone: text("recipient_phone").notNull(),
    dedupeKey: text("dedupe_key").notNull(),
    sentAt: timestamp("sent_at").notNull().defaultNow(),
  },
  (t) => [
    primaryKey({ columns: [t.recipientPhone, t.dedupeKey] }),
    check(
      "notification_deliveries_recipient_phone_digits",
      sql`${isPhone(t.recipientPhone)} or ${t.recipientPhone} in ('owed', '__telegram__')`
    ),
  ]
);

/**
 * What is remembered about a customer between conversations, keyed by phone
 * (digits, international form), so a returning person is not asked again. Name
 * and email arrive over time and are only overwritten by a non-empty value.
 * Not the same as `leads`, which is the sales pipeline.
 */
export const clients = pgTable(
  "clients",
  {
    phone: text("phone").primaryKey(),
    name: text("name"),
    email: text("email"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [check("clients_phone_digits", isPhone(t.phone))]
);

/**
 * Event sign-ups sent by a website. `signup_id` is the website's own id, so the
 * same sign-up arriving twice is one row and one welcome. `phone` is digits, the
 * shape WhatsApp sends.
 */
export const eventSignups = pgTable(
  "event_signups",
  {
    signupId: text("signup_id").primaryKey(),
    leadId: text("lead_id").references(() => leads.id, {
      onDelete: "set null",
    }),
    phone: text("phone").notNull(),
    eventDate: date("event_date").notNull(),
    welcomeStatus: text("welcome_status", {
      enum: ["pending", "sending", "sent", "failed"],
    })
      .notNull()
      .default("pending"),
    welcomeMessageId: text("welcome_message_id"),
    welcomeError: text("welcome_error"),
    /** First message after a sent welcome; claimed once to tell the owner. */
    firstReplyAt: timestamp("first_reply_at"),
    /** Null when not given: readers fall back to the lead. */
    name: text("name"),
    /** Only ever set from the owner's answer. */
    attendance: text("attendance", { enum: ["attended", "no_show"] }),
    attendanceMarkedAt: timestamp("attendance_marked_at"),
    cancelledAt: timestamp("cancelled_at"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    index("event_signups_phone_idx").on(t.phone),
    check("event_signups_phone_digits", isPhone(t.phone)),
  ]
);

/**
 * The details of each event date: what the assistant says about it and what the
 * public address gives the website. Null means "not known".
 */
export const eventDates = pgTable("event_dates", {
  date: date("date").primaryKey(),
  /** "HH:MM". */
  startTime: text("start_time"),
  endTime: text("end_time"),
  label: text("label", { enum: ["evening", "morning"] }),
  note: text("note"),
  soldOut: boolean("sold_out").notNull().default(false),
  heldByHand: integer("held_by_hand"),
  seats: integer("seats"),
  priceIls: integer("price_ils"),
  priceIncludesVat: boolean("price_includes_vat"),
  venue: text("venue"),
  cancellation: text("cancellation"),
  prepDate: date("prep_date"),
  prepStartTime: text("prep_start_time"),
  published: boolean("published").notNull().default(false),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
  updatedBy: text("updated_by").notNull(),
});

// ---------------------------------------------------------------------------
// Task manager. Standalone: no link to a lead.
// ---------------------------------------------------------------------------

/**
 * "archived" is the soft delete: the owner's "delete" hides the task from the
 * open list and can be undone, so there is no separate deleted flag.
 */
export const taskStatusEnum = pgEnum("task_status", [
  "open",
  "done",
  "archived",
]);

/**
 * How a task's reminder repeats. "daily" (the default) surfaces the task in
 * every morning digest until it is done. "on_date" surfaces it from
 * `remindOn` onward (not only on that single day, so a task is never lost by
 * one missed morning), also until done.
 */
export const taskRemindModeEnum = pgEnum("task_remind_mode", [
  "daily",
  "on_date",
]);

export const tasks = pgTable(
  "tasks",
  {
    /** cuid2, made in the app, like leads.id. */
    id: text("id").primaryKey().$defaultFn(createId),
    /** Free-text task body, as the owner said it. */
    body: text("body").notNull(),
    status: taskStatusEnum("status").notNull().default("open"),
    /** Creating phone (bare normalized international form, no `@c.us`). */
    createdByPhone: text("created_by_phone").notNull(),
    /**
     * Whose list this task lives on, distinct from `createdByPhone` (who typed
     * it): a person sees tasks they own plus tasks they created for someone
     * else. Nullable in the database; the service layer writes it on create.
     */
    ownerPhone: text("owner_phone"),
    /**
     * "daily" (default) or "on_date". `remindOn` is null while daily; a
     * relative owner phrase ("in 2 days") is resolved to a concrete date in
     * the business timezone AT WRITE TIME; never store the relative
     * expression itself.
     */
    remindMode: taskRemindModeEnum("remind_mode").notNull().default("daily"),
    /** Date only (no time of day), null unless remindMode is "on_date". */
    remindOn: date("remind_on"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    /** Set when status flips to "done". Null while open or archived-unfinished. */
    doneAt: timestamp("done_at"),
    /** Set when status flips to "archived" (the soft delete). */
    archivedAt: timestamp("archived_at"),
  },
  (table) => [
    index("tasks_status_idx").on(table.status),
    check("tasks_created_by_phone_digits", isPhone(table.createdByPhone)),
    check("tasks_owner_phone_digits", isPhone(table.ownerPhone)),
  ]
);

// ---------------------------------------------------------------------------
// Shopping list: a to-buy list and a usual-items list in one table, so that
// "bought" moves a row from one to the other in a single update.
// ---------------------------------------------------------------------------

/** Which of the two fixed lists a row belongs to. No named/per-person lists. */
export const shoppingListKindEnum = pgEnum("shopping_list_kind", [
  "to_buy",
  "usual",
]);

export const shoppingItems = pgTable(
  "shopping_items",
  {
    /** cuid2, made in the app, like tasks.id. */
    id: text("id").primaryKey().$defaultFn(createId),
    list: shoppingListKindEnum("list").notNull(),
    /** Display form, as last said (e.g. "Tomatoes "). */
    name: text("name").notNull(),
    /**
     * The name trimmed, lowercased and without vowel points: the merge key.
     * Singular, plural and translations are not folded together.
     */
    normalizedName: text("normalized_name").notNull(),
    /** The quantity note, free text (e.g. "2 kg"). Null when none was given. */
    note: text("note"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("shopping_items_list_normalized_name_idx").on(
      table.list,
      table.normalizedName
    ),
  ]
);

/**
 * The app-wide switches, in one row with the fixed id "global", so a writer can
 * upsert it without looking it up first.
 */
export const settings = pgTable("settings", {
  id: text("id").primaryKey().default("global"),
  /** The AI conversation answers WhatsApp messages. */
  aiConversationEnabled: boolean("ai_conversation_enabled")
    .notNull()
    .default(true),
  /** A new lead from a Meta ad gets the automatic first message. */
  metaLeadsAutoReplyEnabled: boolean("meta_leads_auto_reply_enabled")
    .notNull()
    .default(true),
  createdAt: timestamp("created_at").notNull().defaultNow(),
  updatedAt: timestamp("updated_at").notNull().defaultNow(),
});

/**
 * One row per lead a Meta ad form reports: the durable queue between the webhook
 * and the lead write. Statuses are plain text, not enums, so a new one needs no
 * irreversible ALTER TYPE. `last_error` holds a code and message only, never a
 * person's answers. `lead_id` is a copy without a foreign key.
 */
export const metaLeadInbox = pgTable(
  "meta_lead_inbox",
  {
    leadgenId: text("leadgen_id").primaryKey(),
    pageId: text("page_id").notNull(),
    formId: text("form_id"),
    adId: text("ad_id"),
    /** null, "facebook" or "instagram". */
    platform: text("platform"),
    metaCreatedTime: timestamp("meta_created_time"),
    receivedAt: timestamp("received_at").notNull(),
    /** received | fetched | saved | fetch-failed | save-failed */
    ingestStatus: text("ingest_status").notNull().default("received"),
    attempts: integer("attempts").notNull().default(0),
    nextAttemptAt: timestamp("next_attempt_at"),
    lastError: text("last_error"),
    fieldData: jsonb("field_data"),
    leadId: text("lead_id"),
    leadCreated: boolean("lead_created"),
    /** pending | deferred | sending | sent | failed | skipped-<reason> */
    outreachStatus: text("outreach_status").notNull().default("pending"),
    outreachAttempts: integer("outreach_attempts").notNull().default(0),
    outreachMessageId: text("outreach_message_id"),
    outreachError: text("outreach_error"),
    sendAfter: timestamp("send_after"),
    claimedAt: timestamp("claimed_at"),
    firstReplyAt: timestamp("first_reply_at"),
  },
  (t) => [
    index("meta_lead_inbox_ingest_idx").on(t.ingestStatus, t.nextAttemptAt),
    index("meta_lead_inbox_outreach_idx").on(t.outreachStatus, t.sendAfter),
    index("meta_lead_inbox_lead_id_idx").on(t.leadId),
    index("meta_lead_inbox_received_at_idx").on(t.receivedAt),
  ]
);

/**
 * One row per "this lead came from ad X". `message_id` is WhatsApp's message id
 * and unique, so a redelivered message cannot write twice. `received_at` is our
 * clock, not Meta's. `headline` is outside text, stored cut to 200 characters.
 */
export const leadAdReferrals = pgTable(
  "lead_ad_referrals",
  {
    id: text("id").primaryKey().$defaultFn(createId),
    leadId: text("lead_id")
      .notNull()
      .references(() => leads.id, { onDelete: "cascade" }),
    adId: text("ad_id").notNull(),
    sourceType: text("source_type").notNull(),
    ctwaClid: text("ctwa_clid"),
    headline: text("headline"),
    messageId: text("message_id").notNull().unique(),
    receivedAt: timestamp("received_at").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
  },
  (t) => [
    index("lead_ad_referrals_lead_received_idx").on(t.leadId, t.receivedAt),
    index("lead_ad_referrals_ad_id_idx").on(t.adId),
  ]
);

/** Do-not-contact list. */
export const contactSuppressions = pgTable(
  "contact_suppressions",
  {
    phone: text("phone").primaryKey(),
    reason: text("reason").notNull(),
    createdAt: timestamp("created_at").notNull(),
  },
  (t) => [check("contact_suppressions_phone_digits", isPhone(t.phone))]
);

/**
 * One morning task list per person who asked for it, each with their own time,
 * time zone and "sent today" mark.
 */
export const taskDigestSubscriptions = pgTable(
  "task_digest_subscriptions",
  {
    /** Bare normalized international form (no `@c.us`). */
    recipientPhone: text("recipient_phone").primaryKey(),
    digestTime: time("digest_time").notNull().default("08:00:00"),
    digestTimezone: text("digest_timezone").notNull(),
    /** Date (YYYY-MM-DD) this recipient's digest last sent. Null until first send. */
    lastSentOn: date("last_sent_on"),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "task_digest_subscriptions_recipient_phone_digits",
      isPhone(t.recipientPhone)
    ),
  ]
);

/** What a customer asked to have passed on to the owner. */
export const ownerRequests = pgTable(
  "owner_requests",
  {
    id: serial("id").primaryKey(),
    phone: text("phone").notNull(),
    request: text("request").notNull(),
    createdAt: timestamp("created_at").notNull().defaultNow(),
    /** Null while the owner has not been told. */
    notifiedAt: timestamp("notified_at"),
  },
  (t) => [
    check("owner_requests_phone_digits", isPhone(t.phone)),
    // For the hourly limit, counted on every passed request.
    index("owner_requests_phone_notified_at_idx").on(t.phone, t.notifiedAt),
  ]
);

/** Ids of the messages taken for answering, so none is answered twice. */
export const inboundMessages = pgTable("inbound_messages", {
  messageId: text("message_id").primaryKey(),
  receivedAt: timestamp("received_at").notNull().defaultNow(),
  /** The message itself, kept only until it is answered. */
  payload: jsonb("payload"),
  doneAt: timestamp("done_at"),
  /** Set when a later start took it up, so that it happens once. */
  retriedAt: timestamp("retried_at"),
});

/**
 * The business's settings, one row for each saved version and never changed: the
 * history, and in the highest version the settings in force. No key or token
 * belongs in the document.
 */
export const businessSettings = pgTable("business_settings", {
  version: integer("version").primaryKey(),
  document: jsonb("document").$type<Record<string, unknown>>().notNull(),
  savedBy: text("saved_by").notNull(),
  savedAt: timestamp("saved_at").notNull().defaultNow(),
});

/**
 * The instruction texts of the program, a row for each version of each, so that
 * they can be read from the database. Written by the program's start; the
 * program never reads its texts from here.
 */
export const instructionDefaults = pgTable(
  "instruction_defaults",
  {
    key: text("key").notNull(),
    lang: text("lang").notNull(),
    version: integer("version").notNull(),
    hash: text("hash").notNull(),
    body: text("body").notNull(),
    module: text("module").notNull(),
    channel: text("channel").notNull(),
    position: integer("position").notNull(),
    title: text("title").notNull(),
    kind: text("kind", { enum: ["safety", "ordinary"] }).notNull(),
    editable: boolean("editable").notNull(),
    placeholders: jsonb("placeholders").$type<string[]>().notNull(),
    requiredTokens: jsonb("required_tokens").$type<string[]>().notNull(),
    /** False once the program no longer has this text. */
    current: boolean("current").notNull().default(true),
  },
  (t) => [primaryKey({ columns: [t.key, t.lang, t.version] })]
);

/**
 * An instruction text edited by the business, one row per key and language. No
 * row, or a row without a text, means the program's own. A reset keeps the row,
 * so that its version number never comes back.
 */
export const instructionOverrides = pgTable(
  "instruction_overrides",
  {
    key: text("key").notNull(),
    lang: text("lang").notNull(),
    text: text("text"),
    /** Hash of the program's text this edit started from. */
    basedOnDefaultHash: text("based_on_default_hash").notNull(),
    updatedBy: text("updated_by").notNull(),
    updatedAt: timestamp("updated_at").notNull().defaultNow(),
    version: integer("version").notNull().default(1),
  },
  (t) => [primaryKey({ columns: [t.key, t.lang] })]
);

/** Every save and reset of an edit. A null `newText` is a reset. */
export const instructionOverrideHistory = pgTable(
  "instruction_override_history",
  {
    id: serial("id").primaryKey(),
    key: text("key").notNull(),
    lang: text("lang").notNull(),
    previousText: text("previous_text"),
    newText: text("new_text"),
    changedBy: text("changed_by").notNull(),
    changedAt: timestamp("changed_at").notNull().defaultNow(),
  },
  (t) => [
    index("instruction_override_history_key_lang_changed_idx").on(
      t.key,
      t.lang,
      t.changedAt
    ),
  ]
);
