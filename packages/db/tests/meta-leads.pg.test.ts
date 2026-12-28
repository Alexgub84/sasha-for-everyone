import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { randomBytes } from "node:crypto";
import { leads, metaLeadInbox, sessions } from "../src/schema.js";
import {
  INGEST_BACKOFF_MINUTES,
  INGEST_MAX_ATTEMPTS,
  claimFirstReply,
  claimOutreach,
  findDueForRetry,
  findLatestSentByPhone,
  getInboxRow,
  hasRecentContact,
  insertReceived,
  listExhausted,
  listMetaLeads,
  recordFetched,
  recordIngestFailure,
  recordOutreach,
  recordSaved,
  type OutreachSkipReason,
} from "../src/meta-leads.js";
import { createTestDb } from "./test-db.js";

/** The Meta lead inbox, on a real Postgres. */
const testDb = await createTestDb();

const PREFIX = "lead-";
const newId = (): string => `${PREFIX}${randomBytes(6).toString("hex")}`;
/** Invented numbers only, a new one per call. */
let phones = 0;
const newPhone = (): string => `05000000${String(++phones).padStart(2, "0")}`;
const intl = (local: string): string => `+972${local.slice(1)}`;
const MIN = 60_000;

describe("meta-leads inbox store", () => {
  const { db } = testDb;
  afterAll(testDb.drop);
  const seed = async (now = new Date()): Promise<string> => {
    const id = newId();
    await insertReceived(db, { leadgenId: id, pageId: "p1" }, now);
    return id;
  };

  it("insertReceived twice: second is a no-op and never overwrites", async () => {
    const id = newId();
    const first = await insertReceived(db, {
      leadgenId: id,
      pageId: "page-A",
      formId: "form-A",
    });
    const second = await insertReceived(db, {
      leadgenId: id,
      pageId: "page-B",
      formId: "form-B",
    });
    expect(first).toEqual({ inserted: true });
    expect(second).toEqual({ inserted: false });
    const row = await getInboxRow(db, id);
    expect(row?.pageId).toBe("page-A");
    expect(row?.formId).toBe("form-A");
    expect(row?.ingestStatus).toBe("received");
    expect(await getInboxRow(db, `${PREFIX}missing`)).toBeNull();
  });

  it("recordFetched then recordSaved move the ingest status and clear the retry fields", async () => {
    const id = await seed();
    await recordIngestFailure(
      db,
      id,
      { stage: "fetch", code: "x", message: "boom" },
      new Date()
    );
    await recordFetched(db, id, {
      fieldData: [{ name: "full_name", values: ["Rina"] }],
      platform: "instagram",
      adId: "ad-9",
    });
    let row = await getInboxRow(db, id);
    expect(row?.ingestStatus).toBe("fetched");
    expect(row?.platform).toBe("instagram");
    expect(row?.adId).toBe("ad-9");
    expect(row?.fieldData).toEqual([{ name: "full_name", values: ["Rina"] }]);
    await recordSaved(db, id, { leadId: "lead-1", leadCreated: true });
    row = await getInboxRow(db, id);
    expect(row?.ingestStatus).toBe("saved");
    expect(row?.leadId).toBe("lead-1");
    expect(row?.leadCreated).toBe(true);
    expect(row?.lastError).toBeNull();
    expect(row?.nextAttemptAt).toBeNull();
  });

  it("recordIngestFailure x6 follows 1,5,30,120,360 minutes then exhausts (no 7th schedule)", async () => {
    expect(INGEST_BACKOFF_MINUTES).toEqual([1, 5, 30, 120, 360]);
    expect(INGEST_MAX_ATTEMPTS).toBe(6);
    const id = await seed();
    const now = new Date();
    for (let n = 1; n <= 5; n++) {
      await recordIngestFailure(
        db,
        id,
        { stage: "fetch", code: "http-500", message: "down" },
        now
      );
      const row = await getInboxRow(db, id);
      expect(row?.attempts).toBe(n);
      expect(row?.ingestStatus).toBe("fetch-failed");
      expect(row?.nextAttemptAt?.getTime()).toBe(
        now.getTime() + INGEST_BACKOFF_MINUTES[n - 1]! * MIN
      );
    }
    await recordIngestFailure(
      db,
      id,
      { stage: "save", code: "db", message: "down" },
      now
    );
    const last = await getInboxRow(db, id);
    expect(last?.attempts).toBe(6);
    expect(last?.ingestStatus).toBe("save-failed");
    expect(last?.nextAttemptAt).toBeNull();
    expect(last?.lastError).toContain("db");
    const exhausted = (await listExhausted(db)).map((r) => r.leadgenId);
    expect(exhausted).toContain(id);
  });

  it("claimOutreach called twice at once: exactly one winner", async () => {
    const id = await seed();
    const now = new Date();
    const [a, b] = await Promise.all([
      claimOutreach(db, id, now, 10 * MIN),
      claimOutreach(db, id, now, 10 * MIN),
    ]);
    expect([a, b].filter((r) => r !== null)).toHaveLength(1);
    expect((await getInboxRow(db, id))?.outreachStatus).toBe("sending");
  });

  it("claimOutreach: sent row null, sending inside the stale window null, past it the row", async () => {
    const sent = await seed();
    await recordOutreach(db, sent, { status: "sent", messageId: "m1" });
    expect(await claimOutreach(db, sent, new Date(), 10 * MIN)).toBeNull();

    const id = await seed();
    const t0 = new Date();
    expect(await claimOutreach(db, id, t0, 10 * MIN)).not.toBeNull();
    const inside = new Date(t0.getTime() + 5 * MIN);
    expect(await claimOutreach(db, id, inside, 10 * MIN)).toBeNull();
    const past = new Date(t0.getTime() + 11 * MIN);
    const again = await claimOutreach(db, id, past, 10 * MIN);
    expect(again?.leadgenId).toBe(id);
    expect(again?.claimedAt?.getTime()).toBe(past.getTime());
  });

  it("recordOutreach stores every result shape; an unknown skip reason does not compile", async () => {
    const skipped = await seed();
    await recordOutreach(db, skipped, {
      status: "skipped",
      reason: "opted-out",
    });
    expect((await getInboxRow(db, skipped))?.outreachStatus).toBe(
      "skipped-opted-out"
    );

    const sent = await seed();
    await recordOutreach(db, sent, { status: "sent", messageId: "wamid-1" });
    const sentRow = await getInboxRow(db, sent);
    expect(sentRow?.outreachStatus).toBe("sent");
    expect(sentRow?.outreachMessageId).toBe("wamid-1");

    const failed = await seed();
    await recordOutreach(db, failed, { status: "failed", error: "131026" });
    await recordOutreach(db, failed, { status: "failed", error: "131026" });
    const failedRow = await getInboxRow(db, failed);
    expect(failedRow?.outreachStatus).toBe("failed");
    expect(failedRow?.outreachError).toBe("131026");
    expect(failedRow?.outreachAttempts).toBe(2);

    const deferred = await seed();
    const sendAfter = new Date(Date.now() + 3600_000);
    await recordOutreach(db, deferred, { status: "deferred", sendAfter });
    const defRow = await getInboxRow(db, deferred);
    expect(defRow?.outreachStatus).toBe("deferred");
    expect(defRow?.sendAfter?.getTime()).toBe(sendAfter.getTime());

    // @ts-expect-error "bogus" is not an OutreachSkipReason
    const bad: OutreachSkipReason = "bogus";
    expect(bad).toBe("bogus");
  });

  it("findDueForRetry returns due rows only, never exhausted or fresh ones", async () => {
    const now = new Date();
    const dueFailed = await seed();
    await recordIngestFailure(
      db,
      dueFailed,
      { stage: "fetch", code: "c", message: "m" },
      new Date(now.getTime() - 2 * MIN)
    ); // next attempt = now - 1 min
    const notDue = await seed();
    await recordIngestFailure(
      db,
      notDue,
      { stage: "fetch", code: "c", message: "m" },
      now
    ); // next attempt = now + 1 min
    const exhausted = await seed();
    for (let i = 0; i < INGEST_MAX_ATTEMPTS; i++) {
      await recordIngestFailure(
        db,
        exhausted,
        { stage: "save", code: "c", message: "m" },
        new Date(now.getTime() - 1000 * MIN)
      );
    }
    const freshReceived = await seed(new Date(now.getTime() - 1 * MIN));
    const staleReceived = await seed(new Date(now.getTime() - 3 * MIN));
    const deferredDue = await seed();
    await recordOutreach(db, deferredDue, {
      status: "deferred",
      sendAfter: new Date(now.getTime() - MIN),
    });
    const deferredLater = await seed();
    await recordOutreach(db, deferredLater, {
      status: "deferred",
      sendAfter: new Date(now.getTime() + 60 * MIN),
    });
    const stuckSending = await seed();
    await claimOutreach(
      db,
      stuckSending,
      new Date(now.getTime() - 60 * MIN),
      10 * MIN
    );
    const freshSending = await seed();
    await claimOutreach(db, freshSending, now, 10 * MIN);

    const ids = (await findDueForRetry(db, now))
      .map((r) => r.leadgenId)
      .filter((i) => i.startsWith(PREFIX));
    expect(ids).toEqual(
      expect.arrayContaining([
        dueFailed,
        staleReceived,
        deferredDue,
        stuckSending,
      ])
    );
    for (const no of [
      notDue,
      exhausted,
      freshReceived,
      deferredLater,
      freshSending,
    ]) {
      expect(ids).not.toContain(no);
    }
  });

  it("hasRecentContact: session in window, outside window, other number, +972 vs 05", async () => {
    const phone = newPhone();
    const other = newPhone();
    const now = new Date();
    await db.insert(sessions).values({
      key: `${PREFIX}${randomBytes(4).toString("hex")}`,
      phoneNumber: intl(phone).slice(1),
      chatId: `${intl(phone).slice(1)}@c.us`,
      lastActiveAt: new Date(now.getTime() - 2 * 24 * 60 * MIN),
    });
    const since = (days: number): Date =>
      new Date(now.getTime() - days * 24 * 60 * MIN);
    expect(await hasRecentContact(db, phone, since(7))).toBe(true);
    expect(await hasRecentContact(db, intl(phone), since(7))).toBe(true);
    expect(await hasRecentContact(db, phone, since(1))).toBe(false);
    expect(await hasRecentContact(db, other, since(7))).toBe(false);
  });

  it("hasRecentContact: another inbox row for that number sent since counts", async () => {
    const phone = newPhone();
    const leadId = `${PREFIX}${randomBytes(4).toString("hex")}`;
    await db.insert(leads).values({ id: leadId, name: "Sent Before", phone });
    const id = await seed();
    await recordSaved(db, id, { leadId, leadCreated: true });
    const t = new Date();
    await claimOutreach(db, id, t, 10 * MIN);
    await recordOutreach(db, id, { status: "sent", messageId: "m" });
    expect(
      await hasRecentContact(db, intl(phone), new Date(t.getTime() - MIN))
    ).toBe(true);
    expect(
      await hasRecentContact(db, intl(phone), new Date(t.getTime() + MIN))
    ).toBe(false);
    const latest = await findLatestSentByPhone(db, phone);
    expect(latest?.leadgenId).toBe(id);
    expect(await findLatestSentByPhone(db, newPhone())).toBeNull();
  });

  it("listMetaLeads: newest first, limit/offset, platform filter, row with no lead yet", async () => {
    const base = Date.UTC(2090, 0, 1);
    const mk = async (
      minutes: number,
      platform: "facebook" | "instagram",
      withLead: boolean
    ): Promise<string> => {
      const id = await seed(new Date(base + minutes * MIN));
      await recordFetched(db, id, { fieldData: [], platform });
      if (withLead) {
        const leadId = `${PREFIX}${randomBytes(4).toString("hex")}`;
        await db
          .insert(leads)
          .values({ id: leadId, name: `Name ${minutes}`, phone: newPhone() });
        await recordSaved(db, id, { leadId, leadCreated: true });
      }
      return id;
    };
    const oldest = await mk(1, "facebook", true);
    const mid = await mk(2, "instagram", true);
    const newest = await mk(3, "facebook", false);

    const all = await listMetaLeads(db, { limit: 3, offset: 0 });
    expect(all.map((r) => r.leadgenId)).toEqual([newest, mid, oldest]);
    expect(all[0]?.leadId).toBeNull();
    expect(all[0]?.name).toBeNull();
    expect(all[1]?.name).toBe("Name 2");
    expect(all[1]?.platform).toBe("instagram");
    expect(all[1]?.outreachStatus).toBe("pending");

    const page = await listMetaLeads(db, { limit: 1, offset: 1 });
    expect(page.map((r) => r.leadgenId)).toEqual([mid]);

    const ig = await listMetaLeads(db, {
      limit: 50,
      offset: 0,
      platform: "instagram",
    });
    const igMine = ig.filter(
      (r) => r.leadgenId.startsWith(PREFIX) && r.receivedAt.getTime() >= base
    );
    expect(igMine.map((r) => r.leadgenId)).toEqual([mid]);
    expect(ig.every((r) => r.platform === "instagram")).toBe(true);
  });

  it("claimFirstReply twice: the second returns null", async () => {
    const id = await seed();
    const t = new Date();
    const first = await claimFirstReply(db, id, t);
    expect(first?.leadgenId).toBe(id);
    expect(first?.firstReplyAt?.getTime()).toBe(t.getTime());
    expect(await claimFirstReply(db, id, new Date())).toBeNull();
    expect(
      (
        await db
          .select()
          .from(metaLeadInbox)
          .where(eq(metaLeadInbox.leadgenId, id))
      )[0]?.firstReplyAt?.getTime()
    ).toBe(t.getTime());
  });
});
