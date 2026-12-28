import { and, desc, eq, gte, isNull, lt, lte, or, sql } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { leads, metaLeadInbox, sessions } from "./schema.js";
import { guard } from "./errors.js";

/**
 * Store for the Meta lead inbox. Two independent status columns:
 * `ingest_status` (received > fetched > saved, or fetch-failed/save-failed
 * with a backoff) and `outreach_status` (pending > sending > sent, with
 * deferred/failed/skipped-<reason> as exits). Neither moves the other. No
 * function throws for "not found"; a database failure throws a
 * `DatabaseError`. Times come from a `now` argument defaulting to the host clock.
 */

export type MetaLeadInboxRow = typeof metaLeadInbox.$inferSelect;
export type MetaPlatform = "facebook" | "instagram";

/** Minutes to wait after the 1st..5th failed ingest attempt. */
export const INGEST_BACKOFF_MINUTES: readonly number[] = [1, 5, 30, 120, 360];
/** The 6th failed attempt exhausts the row (no `next_attempt_at`). */
export const INGEST_MAX_ATTEMPTS = 6;
/** A `sending` claim older than this is treated as a crashed sender. */
export const OUTREACH_STALE_MS = 10 * 60_000;
/** A `received` row nobody has scheduled this long after arrival is due. */
const RECEIVED_GRACE_MS = 2 * 60_000;
const PHONE_SUFFIX_DIGITS = 9;

export type OutreachSkipReason =
  | "ai-off"
  | "auto-reply-off"
  | "no-template"
  | "no-phone"
  | "no-name"
  | "no-topic"
  | "opted-out"
  | "team-phone"
  | "known-lead"
  | "recent-contact";

export type OutreachResult =
  | { status: "sent"; messageId: string }
  | { status: "failed"; error: string }
  | { status: "deferred"; sendAfter: Date }
  | { status: "skipped"; reason: OutreachSkipReason };

const suffixOf = (phone: string): string =>
  phone.replace(/\D/g, "").slice(-PHONE_SUFFIX_DIGITS);

/** The idempotency anchor: a second call for the same id never overwrites. */
export async function insertReceived(
  db: DbClient,
  input: { leadgenId: string; pageId: string; formId?: string; adId?: string },
  now: Date = new Date()
): Promise<{ inserted: boolean }> {
  return guard("insertReceived", async () => {
    const rows = await db
      .insert(metaLeadInbox)
      .values({
        leadgenId: input.leadgenId,
        pageId: input.pageId,
        formId: input.formId ?? null,
        adId: input.adId ?? null,
        receivedAt: now,
      })
      .onConflictDoNothing({ target: metaLeadInbox.leadgenId })
      .returning({ id: metaLeadInbox.leadgenId });
    return { inserted: rows.length > 0 };
  });
}

export async function getInboxRow(
  db: DbClient,
  leadgenId: string
): Promise<MetaLeadInboxRow | null> {
  return guard("getInboxRow", async () => {
    const [row] = await db
      .select()
      .from(metaLeadInbox)
      .where(eq(metaLeadInbox.leadgenId, leadgenId));
    return row ?? null;
  });
}

export async function recordFetched(
  db: DbClient,
  leadgenId: string,
  data: {
    fieldData: unknown;
    platform: MetaPlatform | null;
    metaCreatedTime?: Date;
    formId?: string;
    adId?: string;
  }
): Promise<void> {
  await guard("recordFetched", async () => {
    await db
      .update(metaLeadInbox)
      .set({
        ingestStatus: "fetched",
        fieldData: data.fieldData,
        platform: data.platform,
        metaCreatedTime: data.metaCreatedTime ?? null,
        formId: data.formId ?? sql`${metaLeadInbox.formId}`,
        adId: data.adId ?? sql`${metaLeadInbox.adId}`,
      })
      .where(eq(metaLeadInbox.leadgenId, leadgenId));
  });
}

export async function recordSaved(
  db: DbClient,
  leadgenId: string,
  data: { leadId: string; leadCreated: boolean }
): Promise<void> {
  await guard("recordSaved", async () => {
    await db
      .update(metaLeadInbox)
      .set({
        ingestStatus: "saved",
        leadId: data.leadId,
        leadCreated: data.leadCreated,
        lastError: null,
        nextAttemptAt: null,
      })
      .where(eq(metaLeadInbox.leadgenId, leadgenId));
  });
}

export async function recordIngestFailure(
  db: DbClient,
  leadgenId: string,
  failure: { stage: "fetch" | "save"; code: string; message: string },
  now: Date = new Date()
): Promise<void> {
  await guard("recordIngestFailure", async () => {
    const attempts = sql`${metaLeadInbox.attempts} + 1`;
    // Table lookup in SQL so two concurrent failures cannot read the same count.
    const backoff = sql.raw(`ARRAY[${INGEST_BACKOFF_MINUTES.join(",")}]`);
    await db
      .update(metaLeadInbox)
      .set({
        ingestStatus: `${failure.stage}-failed`,
        attempts,
        nextAttemptAt: sql`case when ${attempts} >= ${INGEST_MAX_ATTEMPTS} then null else ${now.toISOString()}::timestamp + (${backoff})[${attempts}] * interval '1 minute' end`,
        lastError: `${failure.code}: ${failure.message}`,
      })
      .where(eq(metaLeadInbox.leadgenId, leadgenId));
  });
}

/** Atomic claim: only the caller that gets a row may send. */
export async function claimOutreach(
  db: DbClient,
  leadgenId: string,
  now: Date,
  staleAfterMs: number
): Promise<MetaLeadInboxRow | null> {
  return guard("claimOutreach", async () => {
    const [row] = await db
      .update(metaLeadInbox)
      .set({ outreachStatus: "sending", claimedAt: now })
      .where(
        and(
          eq(metaLeadInbox.leadgenId, leadgenId),
          or(
            sql`${metaLeadInbox.outreachStatus} in ('pending', 'deferred')`,
            and(
              eq(metaLeadInbox.outreachStatus, "sending"),
              lt(
                metaLeadInbox.claimedAt,
                new Date(now.getTime() - staleAfterMs)
              )
            )
          )
        )
      )
      .returning();
    return row ?? null;
  });
}

export async function recordOutreach(
  db: DbClient,
  leadgenId: string,
  result: OutreachResult
): Promise<void> {
  await guard("recordOutreach", async () => {
    const set =
      result.status === "sent"
        ? { outreachStatus: "sent", outreachMessageId: result.messageId }
        : result.status === "failed"
          ? {
              outreachStatus: "failed",
              outreachError: result.error,
              outreachAttempts: sql`${metaLeadInbox.outreachAttempts} + 1`,
            }
          : result.status === "deferred"
            ? { outreachStatus: "deferred", sendAfter: result.sendAfter }
            : { outreachStatus: `skipped-${result.reason}` };
    await db
      .update(metaLeadInbox)
      .set(set)
      .where(eq(metaLeadInbox.leadgenId, leadgenId));
  });
}

/** Rows the retry sweep should pick up now (ingest and outreach together). */
export async function findDueForRetry(
  db: DbClient,
  now: Date
): Promise<MetaLeadInboxRow[]> {
  return guard("findDueForRetry", () =>
    db
      .select()
      .from(metaLeadInbox)
      .where(
        or(
          and(
            sql`${metaLeadInbox.ingestStatus} in ('received', 'fetch-failed', 'save-failed')`,
            or(
              lte(metaLeadInbox.nextAttemptAt, now),
              and(
                eq(metaLeadInbox.ingestStatus, "received"),
                isNull(metaLeadInbox.nextAttemptAt),
                lt(
                  metaLeadInbox.receivedAt,
                  new Date(now.getTime() - RECEIVED_GRACE_MS)
                )
              )
            )
          ),
          and(
            eq(metaLeadInbox.outreachStatus, "deferred"),
            lte(metaLeadInbox.sendAfter, now)
          ),
          and(
            eq(metaLeadInbox.outreachStatus, "sending"),
            lt(
              metaLeadInbox.claimedAt,
              new Date(now.getTime() - OUTREACH_STALE_MS)
            )
          )
        )
      )
  );
}

/** Rows that used up every ingest attempt. Lists only; alerting is elsewhere. */
export async function listExhausted(db: DbClient): Promise<MetaLeadInboxRow[]> {
  return guard("listExhausted", () =>
    db
      .select()
      .from(metaLeadInbox)
      .where(
        and(
          sql`${metaLeadInbox.ingestStatus} in ('fetch-failed', 'save-failed')`,
          sql`${metaLeadInbox.attempts} >= ${INGEST_MAX_ATTEMPTS}`
        )
      )
  );
}

/**
 * True when a session for this number was active since `since`, or an inbox
 * row for a lead with this number was sent (claimed) since then.
 */
export async function hasRecentContact(
  db: DbClient,
  phone: string,
  since: Date
): Promise<boolean> {
  const suffix = suffixOf(phone);
  if (suffix === "") return false;
  return guard("hasRecentContact", async () => {
    const [session] = await db
      .select({ key: sessions.key })
      .from(sessions)
      .where(
        and(
          sql`regexp_replace(${sessions.phoneNumber}, '\\D', '', 'g') like ${"%" + suffix}`,
          gte(sessions.lastActiveAt, since)
        )
      )
      .limit(1);
    if (session) return true;
    return (await findLatestSentByPhone(db, phone, since)) !== null;
  });
}

/** The newest inbox row that was sent to this number (optionally since a time). */
export async function findLatestSentByPhone(
  db: DbClient,
  phone: string,
  since?: Date
): Promise<MetaLeadInboxRow | null> {
  const suffix = suffixOf(phone);
  if (suffix === "") return null;
  return guard("findLatestSentByPhone", async () => {
    const [row] = await db
      .select({ inbox: metaLeadInbox })
      .from(metaLeadInbox)
      .innerJoin(leads, eq(leads.id, metaLeadInbox.leadId))
      .where(
        and(
          eq(metaLeadInbox.outreachStatus, "sent"),
          sql`regexp_replace(${leads.phone}, '\\D', '', 'g') like ${"%" + suffix}`,
          since ? gte(metaLeadInbox.claimedAt, since) : undefined
        )
      )
      .orderBy(desc(metaLeadInbox.claimedAt))
      .limit(1);
    return row?.inbox ?? null;
  });
}

/** Atomic "first reply seen": only the first caller gets the row. */
export async function claimFirstReply(
  db: DbClient,
  leadgenId: string,
  now: Date = new Date()
): Promise<MetaLeadInboxRow | null> {
  return guard("claimFirstReply", async () => {
    const [row] = await db
      .update(metaLeadInbox)
      .set({ firstReplyAt: now })
      .where(
        and(
          eq(metaLeadInbox.leadgenId, leadgenId),
          isNull(metaLeadInbox.firstReplyAt)
        )
      )
      .returning();
    return row ?? null;
  });
}

export type MetaLeadListItem = {
  leadgenId: string;
  leadId: string | null;
  name: string | null;
  phone: string | null;
  status: string | null;
  platform: string | null;
  outreachStatus: string;
  receivedAt: Date;
};

/** The Facebook-leads list: inbox rows (the Meta set), newest first. */
export async function listMetaLeads(
  db: DbClient,
  opts: { limit: number; offset: number; platform?: MetaPlatform }
): Promise<MetaLeadListItem[]> {
  return guard("listMetaLeads", () =>
    db
      .select({
        leadgenId: metaLeadInbox.leadgenId,
        leadId: metaLeadInbox.leadId,
        name: leads.name,
        phone: leads.phone,
        status: leads.status,
        platform: metaLeadInbox.platform,
        outreachStatus: metaLeadInbox.outreachStatus,
        receivedAt: metaLeadInbox.receivedAt,
      })
      .from(metaLeadInbox)
      .leftJoin(leads, eq(leads.id, metaLeadInbox.leadId))
      .where(
        opts.platform ? eq(metaLeadInbox.platform, opts.platform) : undefined
      )
      .orderBy(desc(metaLeadInbox.receivedAt))
      .limit(opts.limit)
      .offset(opts.offset)
  );
}
