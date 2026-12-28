import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { eq } from "drizzle-orm";
import { sessions, sessionMessages } from "@sasha/db/schema";
import { createPostgresSessionStoreFromUrl } from "./postgres.js";
import {
  createTestDb,
  type TestDb,
} from "../../../../../packages/db/tests/test-db.js";

describe("postgresSessionStore", () => {
  let testDb: TestDb;
  let db: TestDb["db"];
  let DATABASE_URL: string;

  beforeAll(async () => {
    testDb = await createTestDb();
    ({ db, url: DATABASE_URL } = testDb);
  });

  beforeEach(async () => {
    await db.delete(sessionMessages);
    await db.delete(sessions);
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  it("creates session and retrieves it", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const session = await store.getOrCreate({
      phoneNumber: "972500000021",
      chatId: "972500000021@c.us",
    });
    expect(session.key).toBe("972500000021|972500000021@c.us");
    expect(session.phoneNumber).toBe("972500000021");
    expect(session.chatId).toBe("972500000021@c.us");
    expect(session.createdAt).toBeInstanceOf(Date);
    await store.close?.();
  });

  it("same key returns same session (idempotent)", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const s1 = await store.getOrCreate({
      phoneNumber: "972500000022",
      chatId: "chat1",
    });
    const s2 = await store.getOrCreate({
      phoneNumber: "972500000022",
      chatId: "chat1",
    });
    expect(s1.key).toBe(s2.key);
    expect(s1.createdAt.getTime()).toBe(s2.createdAt.getTime());
    await store.close?.();
  });

  it("appends and retrieves messages in order", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const session = await store.getOrCreate({
      phoneNumber: "972500000023",
      chatId: "c2",
    });
    await store.appendMessage(session.key, { role: "user", content: "Hello" });
    await store.appendMessage(session.key, {
      role: "assistant",
      content: "Hi!",
    });
    const history = await store.getHistory(session.key);
    expect(history).toHaveLength(2);
    expect(history[0]!.role).toBe("user");
    expect(history[0]!.content).toBe("Hello");
    expect(history[1]!.role).toBe("assistant");
    await store.close?.();
  });

  it("setBookedMeeting persists the booking fact; it survives an episode reopen", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const meeting = {
      eventId: "evt-123",
      start: "2026-06-16T09:30:00+03:00",
      end: "2026-06-16T10:00:00+03:00",
      summary: "business consultation",
    };
    const s = await store.getOrCreate({
      phoneNumber: "972500000029",
      chatId: "c-bm",
    });
    expect(s.bookedMeeting).toBeNull();

    await store.setBookedMeeting(s.key, meeting);
    const after = await store.getOrCreate({
      phoneNumber: "972500000029",
      chatId: "c-bm",
    });
    expect(after.bookedMeeting).toEqual(meeting);

    // Episode reopen keeps the fact — the calendar event still exists.
    await store.completeSession(s.key);
    const reopened = await store.getOrCreate({
      phoneNumber: "972500000029",
      chatId: "c-bm",
    });
    expect(reopened.conversationId).not.toBe(s.conversationId);
    expect(reopened.bookedMeeting).toEqual(meeting);
    await store.close?.();
  });

  it("touchSession updates lastActiveAt", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const session = await store.getOrCreate({
      phoneNumber: "972500000024",
      chatId: "c3",
    });
    const before = session.lastActiveAt;
    await new Promise((r) => setTimeout(r, 20));
    await store.touchSession(session.key);
    const updated = await store.getOrCreate({
      phoneNumber: "972500000024",
      chatId: "c3",
    });
    expect(updated.lastActiveAt.getTime()).toBeGreaterThan(before.getTime());
    await store.close?.();
  });

  it("completeSession marks completed and RETAINS the row + messages (no delete)", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const session = await store.getOrCreate({
      phoneNumber: "972500000025",
      chatId: "c4",
    });
    await store.appendMessage(session.key, { role: "user", content: "Bye" });
    await store.completeSession(session.key);

    // Row survives, flipped to completed with a completedAt stamp.
    const [row] = await db
      .select()
      .from(sessions)
      .where(eq(sessions.key, session.key));
    expect(row).toBeDefined();
    expect(row!.status).toBe("completed");
    expect(row!.completedAt).toBeInstanceOf(Date);

    // Transcript survives in the table (analytics archive).
    const msgs = await db
      .select()
      .from(sessionMessages)
      .where(eq(sessionMessages.sessionKey, session.key));
    expect(msgs).toHaveLength(1);
    expect(msgs[0]!.content).toBe("Bye");
    await store.close?.();
  });

  it("returning visitor after completion gets a fresh episode while prior messages are retained", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const first = await store.getOrCreate({
      phoneNumber: "972500000026",
      chatId: "c4b",
    });
    await store.appendMessage(first.key, { role: "user", content: "old turn" });
    await store.completeSession(first.key);

    const reopened = await store.getOrCreate({
      phoneNumber: "972500000026",
      chatId: "c4b",
    });
    // Fresh episode: new conversationId, active, empty live history.
    expect(reopened.status).toBe("active");
    expect(reopened.conversationId).not.toBe(first.conversationId);
    expect(await store.getHistory(reopened.key)).toEqual([]);

    // But the prior episode's message is still in the DB (not deleted).
    const allMsgs = await db
      .select()
      .from(sessionMessages)
      .where(eq(sessionMessages.sessionKey, first.key));
    expect(allMsgs).toHaveLength(1);
    expect(allMsgs[0]!.content).toBe("old turn");
    await store.close?.();
  });

  it("getHistory returns empty array for unknown session", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const history = await store.getHistory("nonexistent|key");
    expect(history).toEqual([]);
    await store.close?.();
  });

  it("markBotPaused sets botPausedAt; default is null", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const session = await store.getOrCreate({
      phoneNumber: "972500000027",
      chatId: "c7",
    });
    expect(session.botPausedAt).toBeNull();

    const at = new Date("2026-05-20T12:34:56Z");
    await store.markBotPaused(session.key, at);

    const after = await store.getOrCreate({
      phoneNumber: "972500000027",
      chatId: "c7",
    });
    expect(after.botPausedAt).toBeInstanceOf(Date);
    expect(after.botPausedAt?.getTime()).toBe(at.getTime());
    await store.close?.();
  });

  it("idle TTL expiry wipes botPausedAt by minting a fresh session", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const first = await store.getOrCreate({
      phoneNumber: "972500000028",
      chatId: "c8",
    });
    await store.markBotPaused(first.key, new Date());

    await db
      .update(sessions)
      .set({ lastActiveAt: new Date(Date.now() - 31 * 60 * 1000) })
      .where(eq(sessions.key, first.key));

    const fresh = await store.getOrCreate({
      phoneNumber: "972500000028",
      chatId: "c8",
    });
    expect(fresh.botPausedAt).toBeNull();
    await store.close?.();
  });

  it("markBotPaused on unknown key is a no-op", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    await expect(
      store.markBotPaused("nonexistent|key", new Date())
    ).resolves.toBeUndefined();
    await store.close?.();
  });

  it("idle TTL expiry completes the session (not delete) and reopens a fresh episode", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const first = await store.getOrCreate({
      phoneNumber: "972500000030",
      chatId: "c5",
    });
    await store.appendMessage(first.key, { role: "user", content: "hi" });

    await db
      .update(sessions)
      .set({ lastActiveAt: new Date(Date.now() - 31 * 60 * 1000) })
      .where(eq(sessions.key, first.key));

    const second = await store.getOrCreate({
      phoneNumber: "972500000030",
      chatId: "c5",
    });
    const history = await store.getHistory(second.key);

    // Fresh episode: empty live history, new conversationId. The row is the
    // SAME (createdAt preserved → reused, not re-minted), and the old message
    // still exists in the table.
    expect(history).toEqual([]);
    expect(second.status).toBe("active");
    expect(second.conversationId).not.toBe(first.conversationId);
    expect(second.createdAt.getTime()).toBe(first.createdAt.getTime());

    const allMsgs = await db
      .select()
      .from(sessionMessages)
      .where(eq(sessionMessages.sessionKey, first.key));
    expect(allMsgs).toHaveLength(1);
    await store.close?.();
  });

  it("loads only this customer's rows for his conversation", async () => {
    const store = createPostgresSessionStoreFromUrl(DATABASE_URL, {
      idleTtlMinutes: 30,
    });
    const keys: string[] = [];
    for (const phone of ["972500000021", "972500000022"]) {
      // The same chat id for both: the number alone must keep them apart.
      const session = await store.getOrCreate({
        phoneNumber: phone,
        chatId: "chat",
      });
      await store.appendMessage(session.key, {
        role: "user",
        content: `from ${phone}`,
      });
      keys.push(session.key);
    }
    const history = await store.getHistory(keys[0]!);
    expect(history.map((m) => m.content)).toEqual(["from 972500000021"]);
    await store.close?.();
  });
});
