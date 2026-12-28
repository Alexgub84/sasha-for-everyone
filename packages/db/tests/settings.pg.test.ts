import { describe, it, expect, afterAll, beforeEach } from "vitest";
import { eq } from "drizzle-orm";
import { settings, metaLeadInbox, contactSuppressions } from "../src/schema.js";
import {
  DEFAULT_FEATURE_SWITCHES,
  getFeatureSwitches,
  setFeatureSwitches,
} from "../src/settings.js";
import { createTestDb } from "./test-db.js";

/** The two on/off switches, on a real Postgres. */
const testDb = await createTestDb();

describe("feature switches (the one settings row)", () => {
  const { db } = testDb;
  afterAll(testDb.drop);
  beforeEach(async () => {
    await db.delete(settings);
  });

  const rows = () => db.select().from(settings);

  it("no row: returns the defaults, both on", async () => {
    expect(await getFeatureSwitches(db)).toEqual({
      aiConversationEnabled: true,
      metaLeadsAutoReplyEnabled: true,
    });
    expect(DEFAULT_FEATURE_SWITCHES).toEqual({
      aiConversationEnabled: true,
      metaLeadsAutoReplyEnabled: true,
    });
  });

  it("set one key: the other stays, the upsert creates the row", async () => {
    const result = await setFeatureSwitches(db, {
      metaLeadsAutoReplyEnabled: false,
    });
    expect(result).toEqual({
      aiConversationEnabled: true,
      metaLeadsAutoReplyEnabled: false,
    });
    expect(await getFeatureSwitches(db)).toEqual(result);
  });

  it("turning AI off leaves the other switch untouched (negative)", async () => {
    await setFeatureSwitches(db, { metaLeadsAutoReplyEnabled: true });
    await setFeatureSwitches(db, { aiConversationEnabled: false });
    const [row] = await rows();
    expect(row?.metaLeadsAutoReplyEnabled).toBe(true);
    expect(row?.aiConversationEnabled).toBe(false);
  });

  it("empty patch creates no row (negative)", async () => {
    expect(await setFeatureSwitches(db, {})).toEqual(DEFAULT_FEATURE_SWITCHES);
    expect(await rows()).toHaveLength(0);
  });

  it("a non-boolean value throws naming the key and the value (negative)", async () => {
    await expect(
      setFeatureSwitches(db, {
        aiConversationEnabled: "no" as unknown as boolean,
      })
    ).rejects.toThrow(/aiConversationEnabled.*string/);
    expect(await rows()).toHaveLength(0);
  });

  it("stamps updated_at with the host clock on a later write", async () => {
    await setFeatureSwitches(db, { aiConversationEnabled: true });
    const [first] = await rows();
    await new Promise((r) => setTimeout(r, 20));
    await setFeatureSwitches(db, { aiConversationEnabled: false });
    const [second] = await rows();
    expect(second!.updatedAt.getTime()).toBeGreaterThan(
      first!.updatedAt.getTime()
    );
    expect(Date.now() - second!.updatedAt.getTime()).toBeLessThan(60_000);
  });

  it("the new tables accept rows and apply their defaults", async () => {
    const leadgenId = "lead-1";
    await db
      .insert(metaLeadInbox)
      .values({ leadgenId, pageId: "p1", receivedAt: new Date(Date.now()) });
    const [row] = await db
      .select()
      .from(metaLeadInbox)
      .where(eq(metaLeadInbox.leadgenId, leadgenId));
    expect(row?.ingestStatus).toBe("received");
    expect(row?.outreachStatus).toBe("pending");
    expect(row?.attempts).toBe(0);
    expect(row?.outreachAttempts).toBe(0);
    expect(row?.platform).toBeNull();

    const phone = "972500000021";
    await db
      .insert(contactSuppressions)
      .values({ phone, reason: "stop", createdAt: new Date(Date.now()) });
    const sup = await db
      .select()
      .from(contactSuppressions)
      .where(eq(contactSuppressions.phone, phone));
    expect(sup).toHaveLength(1);
  });
});
