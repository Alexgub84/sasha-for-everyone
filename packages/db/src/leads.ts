import { desc, eq, ilike, or, sql, type SQL } from "drizzle-orm";
import type { DbClient } from "./client.js";
import {
  leads,
  leadEvents,
  conversations,
  leadAdReferrals,
  leadStatusEnum,
  leadOutcomeEnum,
  leadChannelEnum,
} from "./schema.js";
import { guard } from "./errors.js";

/**
 * The one place that writes leads: every app calls these functions. Each write
 * uses the app's clock and inserts its `lead_events` row in the same
 * transaction, so a change without its record cannot exist. A failure is thrown
 * as a `DatabaseError`; each caller decides what to do with it.
 */

/** Allowed values: the database enums are the single source. */
export const LEAD_STATUSES = leadStatusEnum.enumValues;
export const LEAD_OUTCOMES = leadOutcomeEnum.enumValues;
export const LEAD_CHANNELS = leadChannelEnum.enumValues;
/** Outcomes a person can pick when closing, never "pending". */
export const CLOSE_OUTCOMES = [
  "won",
  "lost",
  "disqualified",
] as const satisfies readonly (typeof LEAD_OUTCOMES)[number][];

/**
 * What the layer needs from a connection: a `DbClient` or an open transaction
 * (a nested transaction is a savepoint), so a caller that already holds a
 * transaction (event sign-up) writes its lead through the same code.
 */
export type LeadDb = Pick<DbClient, "transaction" | "select">;

export type LeadRow = typeof leads.$inferSelect;
export type ConversationRow = typeof conversations.$inferSelect;
export type LeadStatus = (typeof LEAD_STATUSES)[number];
export type CloseOutcome = (typeof CLOSE_OUTCOMES)[number];
export type LeadChannel = (typeof LEAD_CHANNELS)[number];

/** Map a close outcome to its terminal pipeline status. */
export const OUTCOME_STATUS: Record<CloseOutcome, LeadStatus> = {
  won: "won",
  lost: "lost",
  disqualified: "lost",
};

/** `{ field: { from, to } }`, changed fields only. */
export type LeadChanges = Record<string, { from: unknown; to: unknown }>;

export interface LeadCreateFields {
  name: string;
  company?: string;
  phone?: string;
  email?: string;
  channel?: LeadChannel;
  /** Integer agorot (shekels x 100). */
  estimatedValue?: number;
  ownerId?: string;
  notes?: string;
  nextFollowUpAt?: Date;
  source?: string;
  /** Optional first timeline entry, written in the same transaction. */
  firstConversation?: string;
}

/**
 * Text fields: `null` or "" clears, `undefined` leaves. `status` and
 * `responsible` never clear; the caller checks `responsible` against the team.
 */
export interface LeadPatch {
  status?: LeadStatus;
  responsible?: string;
  businessDescription?: string | null;
  summary?: string | null;
  notes?: string | null;
  phone?: string | null;
  /** Integer agorot; null clears. */
  estimatedValue?: number | null;
}

export interface LeadFindQuery {
  query: string;
  /** Default 5. */
  limit?: number;
}

const PATCH_FIELDS = [
  "status",
  "responsible",
  "businessDescription",
  "summary",
  "notes",
  "phone",
  "estimatedValue",
] as const satisfies readonly (keyof LeadPatch)[];

const escapeLike = (s: string): string => s.replace(/[\\%_]/g, "\\$&");

/** Last 9 digits: the "+972 5X" and "05X" forms of one number end the same. */
const PHONE_SUFFIX_DIGITS = 9;

export async function findLeads(
  db: LeadDb,
  { query, limit = 5 }: LeadFindQuery
): Promise<{ leads: LeadRow[]; total: number }> {
  return guard("findLeads", async () => {
    const term = query.trim();
    if (!term) return { leads: [], total: 0 };
    const like = `%${escapeLike(term)}%`;
    const matches: SQL[] = [
      ilike(leads.name, like),
      ilike(leads.company, like),
    ];
    const digits = term.replace(/\D/g, "");
    if (digits.length >= 5) {
      const suffix = digits.slice(-PHONE_SUFFIX_DIGITS);
      matches.push(
        sql`regexp_replace(${leads.phone}, '\\D', '', 'g') like ${"%" + suffix}`
      );
    }
    const where = or(...matches);
    const rows = await db
      .select()
      .from(leads)
      .where(where)
      .orderBy(desc(leads.updatedAt))
      .limit(limit);
    const [count] = await db
      .select({ n: sql<number>`count(*)::int` })
      .from(leads)
      .where(where);
    return { leads: rows, total: count?.n ?? 0 };
  });
}

export async function createLead(
  db: LeadDb,
  input: LeadCreateFields,
  actor: string
): Promise<LeadRow> {
  return guard("createLead", async () => {
    return db.transaction(async (tx) => {
      const now = new Date();
      const [lead] = await tx
        .insert(leads)
        .values({
          name: input.name,
          company: input.company,
          phone: input.phone,
          email: input.email,
          channel: input.channel,
          estimatedValue: input.estimatedValue,
          ownerId: input.ownerId,
          notes: input.notes,
          nextFollowUpAt: input.nextFollowUpAt,
          source: input.source,
          // One clock for both columns: mixing the database's now() with the
          // app's clock made updated_at go backwards when the two differed.
          createdAt: now,
          updatedAt: now,
        })
        .returning();
      if (input.firstConversation) {
        await tx.insert(conversations).values({
          leadId: lead!.id,
          body: input.firstConversation,
          channel: input.channel,
        });
      }
      await tx.insert(leadEvents).values({
        leadId: lead!.id,
        at: now,
        actor,
        kind: "create",
        changes: { name: { from: null, to: lead!.name } },
      });
      return lead!;
    });
  });
}

/**
 * Create a lead unless one already carries the same phone (digits only, last 9,
 * so +972 and 0 forms are equal). Returns the existing row with `created:false`
 * and writes nothing. No phone, or fewer than 5 digits: always creates (a name
 * is not identity). Lookup and insert share one transaction behind a per-phone
 * advisory lock, so two concurrent calls for one phone make exactly one lead.
 */
export async function createLeadUnlessPhoneExists(
  db: LeadDb,
  input: LeadCreateFields,
  actor: string
): Promise<{ lead: LeadRow; created: boolean }> {
  return guard("createLeadUnlessPhoneExists", async () => {
    const digits = (input.phone ?? "").replace(/\D/g, "");
    if (digits.length < 5) {
      return { lead: await createLead(db, input, actor), created: true };
    }
    const suffix = digits.slice(-PHONE_SUFFIX_DIGITS);
    return db.transaction(async (tx) => {
      await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${suffix}))`);
      const [existing] = await tx
        .select()
        .from(leads)
        .where(
          sql`regexp_replace(${leads.phone}, '\\D', '', 'g') like ${"%" + suffix}`
        )
        .orderBy(leads.createdAt)
        .limit(1);
      if (existing) return { lead: existing, created: false };
      return { lead: await createLead(tx, input, actor), created: true };
    });
  });
}

/**
 * Apply a patch. Returns the updated row plus the changed fields, or null
 * when the lead does not exist (nothing written). `updatedAt` is always
 * bumped; an event row is written only when a field changed.
 */
export async function applyLeadPatch(
  db: LeadDb,
  id: string,
  patch: LeadPatch,
  actor: string
): Promise<{ lead: LeadRow; changes: LeadChanges } | null> {
  return guard("applyLeadPatch", async () => {
    return db.transaction(async (tx) => {
      const [before] = await tx.select().from(leads).where(eq(leads.id, id));
      if (!before) return null;
      const set: Partial<typeof leads.$inferInsert> = {};
      const changes: LeadChanges = {};
      for (const field of PATCH_FIELDS) {
        const raw = patch[field];
        if (raw === undefined) continue;
        const value = raw === "" ? null : raw;
        (set as Record<string, unknown>)[field] = value;
        if (before[field] !== value) {
          changes[field] = { from: before[field], to: value };
        }
      }
      const now = new Date();
      const [lead] = await tx
        .update(leads)
        .set({ ...set, updatedAt: now })
        .where(eq(leads.id, id))
        .returning();
      if (Object.keys(changes).length > 0) {
        await tx.insert(leadEvents).values({
          leadId: id,
          at: now,
          actor,
          kind: eventKind(changes),
          changes,
        });
      }
      return { lead: lead!, changes };
    });
  });
}

function eventKind(changes: LeadChanges): string {
  const fields = Object.keys(changes);
  if (fields.length === 1 && fields[0] === "status") return "status";
  if (fields.length === 1 && fields[0] === "phone") return "phone";
  return "details";
}

export async function closeLead(
  db: LeadDb,
  id: string,
  outcome: CloseOutcome,
  actor: string
): Promise<{ lead: LeadRow; changes: LeadChanges } | null> {
  return guard("closeLead", async () => {
    return db.transaction(async (tx) => {
      const [before] = await tx.select().from(leads).where(eq(leads.id, id));
      if (!before) return null;
      const status = OUTCOME_STATUS[outcome];
      const now = new Date();
      const [lead] = await tx
        .update(leads)
        .set({ outcome, status, updatedAt: now })
        .where(eq(leads.id, id))
        .returning();
      const changes: LeadChanges = {};
      if (before.outcome !== outcome) {
        changes["outcome"] = { from: before.outcome, to: outcome };
      }
      if (before.status !== status) {
        changes["status"] = { from: before.status, to: status };
      }
      if (Object.keys(changes).length > 0) {
        await tx
          .insert(leadEvents)
          .values({ leadId: id, at: now, actor, kind: "close", changes });
      }
      return { lead: lead!, changes };
    });
  });
}

export async function appendConversation(
  db: LeadDb,
  leadId: string,
  input: { body: string; channel?: LeadChannel; occurredAt?: Date },
  actor: string
): Promise<ConversationRow> {
  return guard("appendConversation", async () => {
    return db.transaction(async (tx) => {
      const [conversation] = await tx
        .insert(conversations)
        .values({
          leadId,
          body: input.body,
          channel: input.channel,
          occurredAt: input.occurredAt,
        })
        .returning();
      const now = new Date();
      await tx
        .update(leads)
        .set({ updatedAt: now })
        .where(eq(leads.id, leadId));
      await tx.insert(leadEvents).values({
        leadId,
        at: now,
        actor,
        kind: "note",
        changes: { note: { from: null, to: input.body } },
      });
      return conversation!;
    });
  });
}

export interface AdReferral {
  adId: string;
  sourceType: string;
  ctwaClid: string | null;
  headline: string | null;
  messageId: string;
  receivedAt: Date;
}

/** Longest headline stored (outside text). */
const MAX_HEADLINE = 200;

/**
 * Record "this lead came from ad X". Idempotent on the message id: a redelivery
 * returns `{ recorded: false }`. Never touches the `leads` row. The caller
 * strips bidi and control characters; this layer only enforces the length.
 */
export async function recordAdReferral(
  db: LeadDb,
  leadId: string,
  input: {
    adId: string;
    sourceType: string;
    ctwaClid?: string;
    headline?: string;
    messageId: string;
  }
): Promise<{ recorded: boolean }> {
  return guard("recordAdReferral", async () => {
    const inserted = await db.transaction((tx) =>
      tx
        .insert(leadAdReferrals)
        .values({
          leadId,
          adId: input.adId,
          sourceType: input.sourceType,
          ctwaClid: input.ctwaClid,
          headline: input.headline?.slice(0, MAX_HEADLINE),
          messageId: input.messageId,
          receivedAt: new Date(),
        })
        .onConflictDoNothing({ target: leadAdReferrals.messageId })
        .returning({ id: leadAdReferrals.id })
    );
    return { recorded: inserted.length > 0 };
  });
}

/** The newest ad this lead arrived from, or null. */
export async function getLatestAdReferral(
  db: LeadDb,
  leadId: string
): Promise<AdReferral | null> {
  return guard("getLatestAdReferral", async () => {
    const [row] = await db
      .select({
        adId: leadAdReferrals.adId,
        sourceType: leadAdReferrals.sourceType,
        ctwaClid: leadAdReferrals.ctwaClid,
        headline: leadAdReferrals.headline,
        messageId: leadAdReferrals.messageId,
        receivedAt: leadAdReferrals.receivedAt,
      })
      .from(leadAdReferrals)
      .where(eq(leadAdReferrals.leadId, leadId))
      .orderBy(desc(leadAdReferrals.receivedAt))
      .limit(1);
    return row ?? null;
  });
}
