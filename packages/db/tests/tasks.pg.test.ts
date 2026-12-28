import { describe, it, expect, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { tasks, taskDigestSubscriptions } from "../src/schema.js";
import { createTestDb } from "./test-db.js";

/** Tasks and the morning list subscriptions, on a real Postgres. */
const testDb = await createTestDb();

const FIXTURE_PHONE = "972500000002";
// Distinct from FIXTURE_PHONE so owner-vs-creator tests prove the two
// columns are independent, not merely both populated.
const FIXTURE_OWNER_PHONE = "972500000003";
const FIXTURE_SUBSCRIBER_PHONE = "972500000001";
const SECOND_SUBSCRIBER_PHONE = "972500000031";
const THIRD_SUBSCRIBER_PHONE = "972500000032";

describe("tasks", () => {
  const { db } = testDb;
  afterAll(testDb.drop);

  it("inserts a task with the default status/remind_mode and reads it back", async () => {
    const [inserted] = await db
      .insert(tasks)
      .values({
        body: "Collect the hose fittings from the depot",
        createdByPhone: FIXTURE_PHONE,
      })
      .returning();

    expect(inserted?.id).toMatch(/^[a-z0-9]+$/);
    expect(inserted?.status).toBe("open");
    expect(inserted?.remindMode).toBe("daily");
    expect(inserted?.remindOn).toBeNull();
    expect(inserted?.doneAt).toBeNull();
    expect(inserted?.archivedAt).toBeNull();
    expect(inserted?.createdByPhone).toBe(FIXTURE_PHONE);

    const [found] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, inserted!.id));
    expect(found?.body).toBe("Collect the hose fittings from the depot");
  });

  it("stores an on_date reminder as a concrete date, never a relative expression", async () => {
    const [inserted] = await db
      .insert(tasks)
      .values({
        body: "Follow up with the client",
        createdByPhone: FIXTURE_PHONE,
        remindMode: "on_date",
        remindOn: "2026-10-20",
      })
      .returning();

    expect(inserted?.remindMode).toBe("on_date");
    expect(inserted?.remindOn).toBe("2026-10-20");
  });

  it("marking a task done sets status and done_at together", async () => {
    const [inserted] = await db
      .insert(tasks)
      .values({
        body: "Renew the trailer licence",
        createdByPhone: FIXTURE_PHONE,
      })
      .returning();

    const now = new Date();
    const [updated] = await db
      .update(tasks)
      .set({ status: "done", doneAt: now })
      .where(eq(tasks.id, inserted!.id))
      .returning();

    expect(updated?.status).toBe("done");
    expect(updated?.doneAt?.getTime()).toBe(
      new Date(now.toISOString()).getTime()
    );
  });

  it("archiving is the soft delete: status flips, the row is never removed", async () => {
    const [inserted] = await db
      .insert(tasks)
      .values({
        body: "Cancelled errand",
        createdByPhone: FIXTURE_PHONE,
      })
      .returning();

    const archivedAt = new Date();
    await db
      .update(tasks)
      .set({ status: "archived", archivedAt })
      .where(eq(tasks.id, inserted!.id));

    const [stillThere] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, inserted!.id));
    expect(stillThere?.status).toBe("archived");
    expect(stillThere?.archivedAt).not.toBeNull();
  });

  it("stores and reads back a task whose owner differs from its creator", async () => {
    const [inserted] = await db
      .insert(tasks)
      .values({
        body: "Order mulch for the side yard",
        createdByPhone: FIXTURE_PHONE,
        ownerPhone: FIXTURE_OWNER_PHONE,
      })
      .returning();

    expect(inserted?.createdByPhone).toBe(FIXTURE_PHONE);
    expect(inserted?.ownerPhone).toBe(FIXTURE_OWNER_PHONE);
    expect(inserted?.ownerPhone).not.toBe(inserted?.createdByPhone);

    const [found] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, inserted!.id));
    expect(found?.createdByPhone).toBe(FIXTURE_PHONE);
    expect(found?.ownerPhone).toBe(FIXTURE_OWNER_PHONE);
  });

  it("a task created with no owner_phone leaves it null", async () => {
    const [inserted] = await db
      .insert(tasks)
      .values({
        body: "A task with no owner",
        createdByPhone: FIXTURE_PHONE,
      })
      .returning();

    expect(inserted?.ownerPhone).toBeNull();
  });

  it("inserts and reads back a per-person digest subscription", async () => {
    const [inserted] = await db
      .insert(taskDigestSubscriptions)
      .values({
        recipientPhone: FIXTURE_SUBSCRIBER_PHONE,
        digestTime: "09:30:00",
        digestTimezone: "Europe/Lisbon",
      })
      .returning();

    expect(inserted?.recipientPhone).toBe(FIXTURE_SUBSCRIBER_PHONE);
    expect(inserted?.digestTime).toBe("09:30:00");
    expect(inserted?.digestTimezone).toBe("Europe/Lisbon");
    expect(inserted?.lastSentOn).toBeNull();

    const [found] = await db
      .select()
      .from(taskDigestSubscriptions)
      .where(
        eq(taskDigestSubscriptions.recipientPhone, FIXTURE_SUBSCRIBER_PHONE)
      );
    expect(found?.digestTime).toBe("09:30:00");

    await db
      .update(taskDigestSubscriptions)
      .set({ lastSentOn: "2026-10-18" })
      .where(
        eq(taskDigestSubscriptions.recipientPhone, FIXTURE_SUBSCRIBER_PHONE)
      );

    const [updated] = await db
      .select()
      .from(taskDigestSubscriptions)
      .where(
        eq(taskDigestSubscriptions.recipientPhone, FIXTURE_SUBSCRIBER_PHONE)
      );
    expect(updated?.lastSentOn).toBe("2026-10-18");
  });

  it("two subscriptions carry independent times and last-sent dates", async () => {
    await db.insert(taskDigestSubscriptions).values([
      {
        recipientPhone: SECOND_SUBSCRIBER_PHONE,
        digestTime: "08:00:00",
        digestTimezone: "Europe/Lisbon",
        lastSentOn: "2026-10-18",
      },
      {
        recipientPhone: THIRD_SUBSCRIBER_PHONE,
        digestTime: "20:00:00",
        digestTimezone: "America/Toronto",
      },
    ]);

    const [first] = await db
      .select()
      .from(taskDigestSubscriptions)
      .where(
        eq(taskDigestSubscriptions.recipientPhone, SECOND_SUBSCRIBER_PHONE)
      );
    const [second] = await db
      .select()
      .from(taskDigestSubscriptions)
      .where(
        eq(taskDigestSubscriptions.recipientPhone, THIRD_SUBSCRIBER_PHONE)
      );
    expect(first?.lastSentOn).toBe("2026-10-18");
    expect(second?.digestTime).toBe("20:00:00");
    expect(second?.lastSentOn).toBeNull();
  });
});
