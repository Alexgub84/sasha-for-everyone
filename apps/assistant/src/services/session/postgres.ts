import { and, eq, lt, sql as rawSql, gte } from "drizzle-orm";
import { createId } from "@paralleldrive/cuid2";
import { sessions, sessionMessages } from "@sasha/db/schema";
import { createDbClient, type DbClient } from "@sasha/db/client";
import { guardAll } from "../../utils/database-error.js";
import type { ISessionStore, Session, SessionMessage } from "./types.js";

export interface PostgresSessionStoreOptions {
  db: DbClient;
  idleTtlMinutes: number;
}

export function createPostgresSessionStore(
  opts: PostgresSessionStoreOptions
): ISessionStore {
  const { db, idleTtlMinutes } = opts;
  const idleTtlMs = idleTtlMinutes * 60 * 1000;

  /**
   * Mark idle active sessions completed — never delete. Transcript and
   * ai_calls rows survive (no FK cascade fires) for later analytics.
   */
  async function completeExpiredSessions(): Promise<void> {
    const cutoff = new Date(Date.now() - idleTtlMs);
    await db
      .update(sessions)
      .set({ status: "completed", completedAt: rawSql`NOW()` })
      .where(
        and(eq(sessions.status, "active"), lt(sessions.lastActiveAt, cutoff))
      );
  }

  function toSession(row: typeof sessions.$inferSelect): Session {
    return {
      key: row.key,
      phoneNumber: row.phoneNumber,
      chatId: row.chatId,
      createdAt: row.createdAt,
      lastActiveAt: row.lastActiveAt,
      botPausedAt: row.botPausedAt,
      instanceId: row.instanceId,
      detectedLang: row.detectedLang ?? null,
      status: row.status,
      conversationId: row.conversationId,
      bookedMeeting: row.bookedMeeting ?? null,
    } satisfies Session;
  }

  async function history(key: string, since?: Date): Promise<SessionMessage[]> {
    // Scope to the session's CURRENT episode so a reopened (returning)
    // session starts with empty history while prior-episode rows persist.
    const [s] = await db
      .select({ conversationId: sessions.conversationId })
      .from(sessions)
      .where(eq(sessions.key, key));
    if (!s) return [];

    const rows = await db
      .select()
      .from(sessionMessages)
      .where(
        and(
          eq(sessionMessages.sessionKey, key),
          eq(sessionMessages.conversationId, s.conversationId),
          since ? gte(sessionMessages.createdAt, since) : undefined
        )
      )
      .orderBy(sessionMessages.createdAt);

    return rows.map((r) => ({
      role: r.role as SessionMessage["role"],
      content: r.content,
    }));
  }

  return guardAll<ISessionStore>("sessionStore", {
    async getOrCreate({ phoneNumber, chatId }) {
      await completeExpiredSessions();
      const key = `${phoneNumber}|${chatId}`;
      const now = new Date();

      await db
        .insert(sessions)
        .values({
          key,
          phoneNumber,
          chatId,
          createdAt: now,
          lastActiveAt: now,
          conversationId: createId(),
        })
        .onConflictDoNothing();

      const [row] = await db
        .select()
        .from(sessions)
        .where(eq(sessions.key, key));
      if (!row) throw new Error("Session not found after upsert");

      // Returning visitor whose prior session was completed → reopen as a
      // fresh episode (new conversationId → empty history → turn-1 opener).
      if (row.status === "completed") {
        const [reopened] = await db
          .update(sessions)
          .set({
            status: "active",
            conversationId: createId(),
            completedAt: null,
            botPausedAt: null,
            lastActiveAt: now,
          })
          .where(eq(sessions.key, key))
          .returning();
        return toSession(reopened);
      }

      return toSession(row);
    },

    async find({ phoneNumber, chatId }) {
      const [row] = await db
        .select()
        .from(sessions)
        .where(eq(sessions.key, `${phoneNumber}|${chatId}`));
      return row ? toSession(row) : null;
    },

    async touchSession(key) {
      // Host clock, NOT sql NOW(): every other lastActiveAt write (insert,
      // reopen) and the TTL cutoff comparison use `new Date()` from this
      // process. Mixing in the DB server's clock made lastActiveAt go
      // BACKWARDS by the host↔container skew (~33ms on Docker Desktop),
      // which both flaked the touch test and nudged the idle-TTL window.
      await db
        .update(sessions)
        .set({ lastActiveAt: new Date() })
        .where(eq(sessions.key, key));
    },

    async setInstanceId(key, instanceId) {
      await db
        .update(sessions)
        .set({ instanceId })
        .where(eq(sessions.key, key));
    },

    async completeSession(key) {
      await db
        .update(sessions)
        .set({ status: "completed", completedAt: rawSql`NOW()` })
        .where(eq(sessions.key, key));
    },

    getHistory: (key) => history(key),

    getHistorySince: (key, since) => history(key, since),

    async appendMessage(key, msg) {
      const [s] = await db
        .select({ conversationId: sessions.conversationId })
        .from(sessions)
        .where(eq(sessions.key, key));
      const [row] = await db
        .insert(sessionMessages)
        .values({
          sessionKey: key,
          conversationId: s?.conversationId ?? null,
          role: msg.role,
          content: msg.content,
        })
        .returning({ id: sessionMessages.id });
      return row!.id;
    },

    async markReplyByModel(id) {
      await db
        .update(sessionMessages)
        .set({ byModel: true })
        .where(eq(sessionMessages.id, id));
    },

    async hasModelReply(key) {
      const [row] = await db
        .select({ id: sessionMessages.id })
        .from(sessionMessages)
        .where(
          and(
            eq(sessionMessages.sessionKey, key),
            eq(sessionMessages.byModel, true)
          )
        )
        .limit(1);
      return row !== undefined;
    },

    async markBotPaused(key, at) {
      await db
        .update(sessions)
        .set({ botPausedAt: at })
        .where(eq(sessions.key, key));
    },

    async listActiveCustomerSessions() {
      await completeExpiredSessions();
      const rows = await db
        .select()
        .from(sessions)
        .where(
          and(eq(sessions.status, "active"), eq(sessions.instanceId, "main"))
        );
      return rows.map(toSession);
    },

    async resumeSession(key) {
      await db
        .update(sessions)
        .set({ botPausedAt: null })
        .where(eq(sessions.key, key));
    },

    async setDetectedLang(key, lang) {
      await db
        .update(sessions)
        .set({ detectedLang: lang })
        .where(eq(sessions.key, key));
    },

    async setBookedMeeting(key, meeting) {
      await db
        .update(sessions)
        .set({ bookedMeeting: meeting })
        .where(eq(sessions.key, key));
    },
  });
}

export interface PostgresSessionStoreWithClose extends ISessionStore {
  close(): Promise<void>;
}

/**
 * Test-only helper: builds its own DbClient from a URL and returns a store
 * that owns the connection's lifecycle. Production wiring goes through
 * `createPostgresSessionStore({ db, idleTtlMinutes })` with a shared DbClient
 * created once at boot.
 */
export function createPostgresSessionStoreFromUrl(
  databaseUrl: string,
  opts: { idleTtlMinutes: number }
): PostgresSessionStoreWithClose {
  const { db, sql } = createDbClient(databaseUrl);
  const store = createPostgresSessionStore({
    db,
    idleTtlMinutes: opts.idleTtlMinutes,
  });
  return {
    ...store,
    async close() {
      await sql.end();
    },
  };
}
