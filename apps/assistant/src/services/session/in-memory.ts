import { createId } from "@paralleldrive/cuid2";
import type { ISessionStore, Session, SessionMessage } from "./types.js";

interface StoredMessage extends SessionMessage {
  id: number;
  byModel?: boolean;
  conversationId: string;
  at: Date;
}

interface SessionEntry {
  session: Session;
  messages: StoredMessage[];
}

export interface InMemorySessionStoreOptions {
  idleTtlMinutes: number;
}

export function createInMemorySessionStore(
  opts: InMemorySessionStoreOptions
): ISessionStore {
  const idleTtlMs = opts.idleTtlMinutes * 60 * 1000;
  const store = new Map<string, SessionEntry>();
  let lastId = 0;

  function makeKey(phoneNumber: string, chatId: string): string {
    return `${phoneNumber}|${chatId}`;
  }

  function isExpired(entry: SessionEntry): boolean {
    return Date.now() - entry.session.lastActiveAt.getTime() > idleTtlMs;
  }

  /** Mark idle active sessions completed — never delete (transcript survives). */
  function completeExpired(): void {
    for (const entry of store.values()) {
      if (entry.session.status === "active" && isExpired(entry)) {
        entry.session.status = "completed";
      }
    }
  }

  /** Reopen a completed session as a fresh episode on the same row. */
  function reopen(entry: SessionEntry): void {
    entry.session.status = "active";
    entry.session.conversationId = createId();
    entry.session.lastActiveAt = new Date();
    entry.session.botPausedAt = null;
  }

  return {
    async getOrCreate({ phoneNumber, chatId }) {
      completeExpired();
      const key = makeKey(phoneNumber, chatId);
      let entry = store.get(key);
      if (!entry) {
        const now = new Date();
        entry = {
          session: {
            key,
            phoneNumber,
            chatId,
            createdAt: now,
            lastActiveAt: now,
            botPausedAt: null,
            instanceId: "main",
            detectedLang: null,
            status: "active",
            conversationId: createId(),
            bookedMeeting: null,
          },
          messages: [],
        };
        store.set(key, entry);
      } else if (entry.session.status === "completed") {
        reopen(entry);
      }
      // Return a snapshot, not the live row — otherwise a caller holding an
      // earlier Session would see it mutate when the episode is reopened
      // (matches the postgres store, which maps a fresh object each call).
      return { ...entry.session };
    },

    async find({ phoneNumber, chatId }) {
      const entry = store.get(makeKey(phoneNumber, chatId));
      return entry ? { ...entry.session } : null;
    },

    async setInstanceId(key, instanceId) {
      const entry = store.get(key);
      if (entry) entry.session.instanceId = instanceId;
    },

    async touchSession(key) {
      const entry = store.get(key);
      if (entry) entry.session.lastActiveAt = new Date();
    },

    async completeSession(key) {
      const entry = store.get(key);
      if (entry) entry.session.status = "completed";
    },

    async getHistory(key) {
      const entry = store.get(key);
      if (!entry) return [];
      const active = entry.session.conversationId;
      return entry.messages
        .filter((m) => m.conversationId === active)
        .map(({ role, content }) => ({ role, content }));
    },

    async getHistorySince(key, since) {
      const entry = store.get(key);
      if (!entry) return [];
      const active = entry.session.conversationId;
      return entry.messages
        .filter((m) => m.conversationId === active && m.at >= since)
        .map(({ role, content }) => ({ role, content }));
    },

    async appendMessage(key, msg) {
      const entry = store.get(key);
      // As the database refuses a message of a session it does not have.
      if (!entry) throw new Error("No session to write the message to");
      lastId += 1;
      entry.messages.push({
        ...msg,
        id: lastId,
        conversationId: entry.session.conversationId,
        at: new Date(),
      });
      return lastId;
    },

    async markReplyByModel(id) {
      for (const { messages } of store.values()) {
        const found = messages.find((m) => m.id === id);
        if (found) found.byModel = true;
      }
    },

    async hasModelReply(key) {
      return store.get(key)?.messages.some((m) => m.byModel) ?? false;
    },

    async markBotPaused(key, at) {
      const entry = store.get(key);
      if (entry) entry.session.botPausedAt = at;
    },

    async listActiveCustomerSessions() {
      return [...store.values()]
        .map((e) => e.session)
        .filter(
          (s) => s.status === "active" && (s.instanceId ?? "main") === "main"
        );
    },

    async resumeSession(key) {
      const entry = store.get(key);
      if (entry) entry.session.botPausedAt = null;
    },

    async setDetectedLang(key, lang) {
      const entry = store.get(key);
      if (entry) entry.session.detectedLang = lang;
    },

    async setBookedMeeting(key, meeting) {
      const entry = store.get(key);
      if (entry) entry.session.bookedMeeting = meeting;
    },
  };
}
