import { describe, it, expect, vi } from "vitest";
import { createInMemorySessionStore } from "./in-memory.js";

describe("inMemorySessionStore", () => {
  it("creates session and retrieves it", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const session = await store.getOrCreate({
      phoneNumber: "972501",
      chatId: "972501@c.us",
    });
    expect(session.key).toBe("972501|972501@c.us");
    expect(session.phoneNumber).toBe("972501");
  });

  it("same key returns same session", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const s1 = await store.getOrCreate({ phoneNumber: "111", chatId: "chat1" });
    const s2 = await store.getOrCreate({ phoneNumber: "111", chatId: "chat1" });
    expect(s1.key).toBe(s2.key);
  });

  it("appends and retrieves messages", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const session = await store.getOrCreate({
      phoneNumber: "222",
      chatId: "c2",
    });
    await store.appendMessage(session.key, { role: "user", content: "Hello" });
    await store.appendMessage(session.key, {
      role: "assistant",
      content: "Hi!",
    });
    const history = await store.getHistory(session.key);
    expect(history).toHaveLength(2);
    expect(history[0].content).toBe("Hello");
  });

  it("touchSession updates lastActiveAt", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const session = await store.getOrCreate({
      phoneNumber: "333",
      chatId: "c3",
    });
    const before = session.lastActiveAt;
    await new Promise((r) => setTimeout(r, 10));
    await store.touchSession(session.key);
    const updated = await store.getOrCreate({
      phoneNumber: "333",
      chatId: "c3",
    });
    expect(updated.lastActiveAt.getTime()).toBeGreaterThan(before.getTime());
  });

  it("expires session after idleTtlMinutes of inactivity and starts fresh history", async () => {
    vi.useFakeTimers();
    try {
      const start = new Date("2026-05-15T10:00:00Z");
      vi.setSystemTime(start);

      const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
      const first = await store.getOrCreate({
        phoneNumber: "555",
        chatId: "c5",
      });
      await store.appendMessage(first.key, { role: "user", content: "hi" });
      await store.touchSession(first.key);

      vi.setSystemTime(new Date(start.getTime() + 31 * 60 * 1000));

      const second = await store.getOrCreate({
        phoneNumber: "555",
        chatId: "c5",
      });
      const history = await store.getHistory(second.key);

      // Fresh episode: history empty, status active again. The row is NOT
      // re-minted — createdAt is preserved (session retained, not deleted).
      expect(history).toEqual([]);
      expect(second.status).toBe("active");
      expect(second.createdAt.getTime()).toBe(start.getTime());
    } finally {
      vi.useRealTimers();
    }
  });

  it("getOrCreate keeps a stable conversationId + active status within one episode", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const s1 = await store.getOrCreate({ phoneNumber: "ep1", chatId: "c" });
    const s2 = await store.getOrCreate({ phoneNumber: "ep1", chatId: "c" });
    expect(s1.status).toBe("active");
    expect(s1.conversationId).toBeTruthy();
    expect(s2.conversationId).toBe(s1.conversationId);
  });

  it("completeSession marks completed without deleting; next getOrCreate reopens a fresh episode", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const first = await store.getOrCreate({ phoneNumber: "ep2", chatId: "c" });
    await store.appendMessage(first.key, { role: "user", content: "hi" });
    await store.appendMessage(first.key, { role: "assistant", content: "yo" });

    await store.completeSession(first.key);

    // Reopened: fresh episode → empty live history, status active again, a NEW
    // conversationId, but the SAME row (createdAt preserved → not deleted).
    const reopened = await store.getOrCreate({
      phoneNumber: "ep2",
      chatId: "c",
    });
    expect(reopened.status).toBe("active");
    expect(reopened.createdAt.getTime()).toBe(first.createdAt.getTime());
    expect(reopened.conversationId).not.toBe(first.conversationId);
    expect(await store.getHistory(reopened.key)).toEqual([]);
  });

  it("completeSession on an active session does not lose the in-episode transcript before reopen", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const s = await store.getOrCreate({ phoneNumber: "ep3", chatId: "c" });
    await store.appendMessage(s.key, { role: "user", content: "keep me" });
    await store.completeSession(s.key);
    // Same episode id is still current until the next getOrCreate rolls it,
    // so the just-completed transcript is still retrievable (not wiped).
    expect(await store.getHistory(s.key)).toHaveLength(1);
  });

  it("markBotPaused sets botPausedAt; getOrCreate reads it back", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const session = await store.getOrCreate({
      phoneNumber: "777",
      chatId: "c7",
    });
    expect(session.botPausedAt).toBeNull();

    const at = new Date("2026-05-20T12:34:56Z");
    await store.markBotPaused(session.key, at);

    const after = await store.getOrCreate({
      phoneNumber: "777",
      chatId: "c7",
    });
    expect(after.botPausedAt).toBeInstanceOf(Date);
    expect(after.botPausedAt?.getTime()).toBe(at.getTime());
  });

  it("idle TTL expiry wipes botPausedAt by minting a fresh session", async () => {
    vi.useFakeTimers();
    try {
      const start = new Date("2026-05-20T10:00:00Z");
      vi.setSystemTime(start);

      const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
      const first = await store.getOrCreate({
        phoneNumber: "888",
        chatId: "c8",
      });
      await store.markBotPaused(first.key, start);

      const paused = await store.getOrCreate({
        phoneNumber: "888",
        chatId: "c8",
      });
      expect(paused.botPausedAt).not.toBeNull();

      vi.setSystemTime(new Date(start.getTime() + 31 * 60 * 1000));

      const fresh = await store.getOrCreate({
        phoneNumber: "888",
        chatId: "c8",
      });
      expect(fresh.botPausedAt).toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("markBotPaused on unknown key is a no-op", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    await expect(
      store.markBotPaused("nonexistent|key", new Date())
    ).resolves.toBeUndefined();
  });

  // Deterministic memory of the customer's confirmed booking (without it
  // the model has no cross-turn record that book_meeting succeeded, so it
  // re-checks the slot and reports its own event as taken). The handler
  // persists the fact here after book_meeting succeeds and injects it into the
  // system prompt on every later turn.
  describe("booked-meeting fact", () => {
    const MEETING = {
      eventId: "evt-123",
      start: "2026-06-16T09:30:00+03:00",
      end: "2026-06-16T10:00:00+03:00",
      summary: "business consultation",
    };

    it("bookedMeeting is null on a fresh session", async () => {
      const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
      const s = await store.getOrCreate({ phoneNumber: "bm1", chatId: "c" });
      expect(s.bookedMeeting).toBeNull();
    });

    it("setBookedMeeting persists the fact; getOrCreate returns it", async () => {
      const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
      const s = await store.getOrCreate({ phoneNumber: "bm2", chatId: "c" });
      await store.setBookedMeeting(s.key, MEETING);
      const after = await store.getOrCreate({
        phoneNumber: "bm2",
        chatId: "c",
      });
      expect(after.bookedMeeting).toEqual(MEETING);
    });

    it("the fact survives an episode reopen — the calendar event still exists", async () => {
      const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
      const s = await store.getOrCreate({ phoneNumber: "bm3", chatId: "c" });
      await store.setBookedMeeting(s.key, MEETING);
      await store.completeSession(s.key);
      const reopened = await store.getOrCreate({
        phoneNumber: "bm3",
        chatId: "c",
      });
      expect(reopened.conversationId).not.toBe(s.conversationId);
      expect(reopened.bookedMeeting).toEqual(MEETING);
    });

    it("setBookedMeeting(null) clears the fact (meeting cancelled)", async () => {
      const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
      const s = await store.getOrCreate({ phoneNumber: "bm5", chatId: "c" });
      await store.setBookedMeeting(s.key, MEETING);
      await store.setBookedMeeting(s.key, null);
      const after = await store.getOrCreate({
        phoneNumber: "bm5",
        chatId: "c",
      });
      expect(after.bookedMeeting).toBeNull();
    });

    it("setBookedMeeting on unknown key is a no-op", async () => {
      const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
      await expect(
        store.setBookedMeeting("nonexistent|key", MEETING)
      ).resolves.toBeUndefined();
    });
  });

  it("keeps session alive when next message arrives before TTL", async () => {
    vi.useFakeTimers();
    try {
      const start = new Date("2026-05-15T10:00:00Z");
      vi.setSystemTime(start);

      const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
      const first = await store.getOrCreate({
        phoneNumber: "666",
        chatId: "c6",
      });
      await store.appendMessage(first.key, { role: "user", content: "hi" });
      await store.touchSession(first.key);

      vi.setSystemTime(new Date(start.getTime() + 29 * 60 * 1000));

      const second = await store.getOrCreate({
        phoneNumber: "666",
        chatId: "c6",
      });
      const history = await store.getHistory(second.key);

      expect(history).toHaveLength(1);
      expect(second.createdAt.getTime()).toBe(start.getTime());
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("inMemorySessionStore, the mark of a reply the model wrote", () => {
  it("marks exactly the row it is given, and finds it later", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const who = { phoneNumber: "444", chatId: "c4" };
    const { key } = await store.getOrCreate(who);
    const reply = await store.appendMessage(key, {
      role: "assistant",
      content: "from the model",
    });
    const fixed = await store.appendMessage(key, {
      role: "assistant",
      content: "a fixed one",
    });
    expect(fixed).not.toBe(reply);
    expect(await store.hasModelReply(key)).toBe(false);
    await store.markReplyByModel(reply);
    await store.completeSession(key);
    await store.getOrCreate(who);
    expect(await store.hasModelReply(key)).toBe(true);
    expect(await store.getHistory(key)).toEqual([]);
  });

  it("marks nothing for an id it never gave", async () => {
    const store = createInMemorySessionStore({ idleTtlMinutes: 30 });
    const { key } = await store.getOrCreate({
      phoneNumber: "555",
      chatId: "c5",
    });
    await store.appendMessage(key, { role: "assistant", content: "one" });
    await store.markReplyByModel(999);
    expect(await store.hasModelReply(key)).toBe(false);
  });
});
