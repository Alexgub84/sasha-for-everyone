import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { leads, leadEvents, leadAdReferrals } from "../src/schema.js";
import {
  createLead,
  recordAdReferral,
  getLatestAdReferral,
} from "../src/leads.js";
import { createTestDb } from "./test-db.js";

/** Which ad a lead came from, on a real Postgres. */
const testDb = await createTestDb();

describe("lead ad referrals", () => {
  const { db } = testDb;
  afterAll(testDb.drop);
  let counter = 0;
  const mid = () => `wamid-${counter++}`;
  const newLead = (suffix: string) =>
    createLead(db, { name: suffix, source: "original-src" }, "test");

  it("records a referral and reads it back with every field", async () => {
    const lead = await newLead("a");
    const messageId = mid();
    const res = await recordAdReferral(db, lead.id, {
      adId: "ad-1",
      sourceType: "ad",
      ctwaClid: "clid-1",
      headline: "Event",
      messageId,
    });
    expect(res).toEqual({ recorded: true });
    const got = await getLatestAdReferral(db, lead.id);
    expect(got).toMatchObject({
      adId: "ad-1",
      sourceType: "ad",
      ctwaClid: "clid-1",
      headline: "Event",
      messageId,
    });
    expect(Math.abs(got!.receivedAt.getTime() - Date.now())).toBeLessThan(5000);
  });

  it("is idempotent on the same messageId", async () => {
    const lead = await newLead("b");
    const messageId = mid();
    const input = { adId: "ad-1", sourceType: "ad", messageId };
    expect(await recordAdReferral(db, lead.id, input)).toEqual({
      recorded: true,
    });
    expect(await recordAdReferral(db, lead.id, input)).toEqual({
      recorded: false,
    });
    const rows = await db
      .select()
      .from(leadAdReferrals)
      .where(eq(leadAdReferrals.leadId, lead.id));
    expect(rows).toHaveLength(1);
  });

  it("keeps two ads, returns the newer, and never rewrites the lead", async () => {
    const lead = await newLead("c");
    await recordAdReferral(db, lead.id, {
      adId: "ad-old",
      sourceType: "ad",
      messageId: mid(),
    });
    await new Promise((r) => setTimeout(r, 15));
    await recordAdReferral(db, lead.id, {
      adId: "ad-new",
      sourceType: "ad",
      messageId: mid(),
    });
    const rows = await db
      .select()
      .from(leadAdReferrals)
      .where(eq(leadAdReferrals.leadId, lead.id));
    expect(rows).toHaveLength(2);
    expect((await getLatestAdReferral(db, lead.id))?.adId).toBe("ad-new");
    const [after] = await db.select().from(leads).where(eq(leads.id, lead.id));
    expect(after).toEqual(lead);
  });

  it("returns null for a lead with no referral", async () => {
    const lead = await newLead("d");
    expect(await getLatestAdReferral(db, lead.id)).toBeNull();
  });

  it("removes referral rows when the lead is deleted (cascade)", async () => {
    const lead = await newLead("e");
    await recordAdReferral(db, lead.id, {
      adId: "ad-1",
      sourceType: "ad",
      messageId: mid(),
    });
    await db.delete(leadEvents).where(eq(leadEvents.leadId, lead.id));
    await db.delete(leads).where(eq(leads.id, lead.id));
    const rows = await db
      .select()
      .from(leadAdReferrals)
      .where(eq(leadAdReferrals.leadId, lead.id));
    expect(rows).toHaveLength(0);
  });

  it("stores a 5,000 character headline cut to 200 characters", async () => {
    const lead = await newLead("f");
    await recordAdReferral(db, lead.id, {
      adId: "ad-1",
      sourceType: "ad",
      headline: "x".repeat(5000),
      messageId: mid(),
    });
    const got = await getLatestAdReferral(db, lead.id);
    expect(got!.headline).toHaveLength(200);
  });
});
