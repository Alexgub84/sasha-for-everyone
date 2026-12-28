import { describe, it, expect, beforeAll, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { contactSuppressions } from "../src/schema.js";
import {
  addSuppression,
  isSuppressed,
  removeSuppression,
} from "../src/contact-suppressions.js";
import { createTestDb } from "./test-db.js";

/** The do-not-contact list, on a real Postgres. */
const testDb = await createTestDb();

describe("contact suppressions", () => {
  const { db } = testDb;
  afterAll(testDb.drop);

  it("three forms of one number match; a different number does not", async () => {
    await addSuppression(db, "+972500000021", "stop-phrase");
    expect(await isSuppressed(db, "+972500000021")).toBe(true);
    expect(await isSuppressed(db, "972500000021")).toBe(true);
    expect(await isSuppressed(db, "0500000021")).toBe(true);
    expect(await isSuppressed(db, "0500000022")).toBe(false);
    expect(await isSuppressed(db, "")).toBe(false);
  });

  it("adding a number twice is one row and keeps the first reason", async () => {
    await addSuppression(db, "+972500000023", "first");
    await addSuppression(db, "+972500000023", "second");
    const rows = await db
      .select()
      .from(contactSuppressions)
      .where(eq(contactSuppressions.phone, "972500000023"));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.reason).toBe("first");
  });
});

describe("asking to be written to again", () => {
  let own: Awaited<ReturnType<typeof createTestDb>>;
  beforeAll(async () => {
    own = await createTestDb();
  });
  afterAll(() => own.drop());

  it("removes that number in any of its forms, and no other", async () => {
    await addSuppression(own.db, "972500000022", "a");
    await addSuppression(own.db, "972500000023", "a");
    await removeSuppression(own.db, "0500000022");
    expect(await isSuppressed(own.db, "972500000022")).toBe(false);
    expect(await isSuppressed(own.db, "972500000023")).toBe(true);
  });

  it("removes nothing for an empty number", async () => {
    await removeSuppression(own.db, "");
    expect(await isSuppressed(own.db, "972500000023")).toBe(true);
  });
});
