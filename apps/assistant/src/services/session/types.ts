export interface SessionMessage {
  role: "user" | "assistant";
  content: string;
}

/**
 * The customer's last confirmed booking, so that on later turns the model knows
 * the slot is taken by this same customer. Times are ISO 8601 with an offset;
 * the summary is the short topic, not the full event title.
 */
export interface BookedMeeting {
  eventId: string;
  start: string;
  end: string;
  summary: string;
  /**
   * Conversation-collected customer name (book_meeting's customerName arg),
   * when the model gathered one. The meeting.booked operator notification
   * leads with it; absent → the notification omits the name (never "Unknown").
   */
  customerName?: string;
}

export interface Session {
  key: string;
  phoneNumber: string;
  chatId: string;
  createdAt: Date;
  lastActiveAt: Date;
  /**
   * Set while a person has taken the chat over: the assistant stays quiet. It
   * ends with the conversation.
   */
  botPausedAt: Date | null;
  /**
   * Which BotInstance owns this session.  Set by the instance router on
   * first message (or on keyword switch) and sticky for the session
   * lifetime.  Defaults to "main" for existing rows and new sessions that
   * don't match a trigger keyword.
   */
  instanceId: string;
  /**
   * Language detected from the customer's first message.  Null until the
   * first-turn detection runs.  Sticky for the session lifetime.
   */
  detectedLang: string | null;
  /**
   * Lifecycle status. "active" while live; "completed" after idle-TTL expiry
   * or the end_conversation tool. Sessions are never deleted — a completed
   * session is reopened as a fresh episode on the next inbound message.
   */
  status: "active" | "completed";
  /**
   * Current conversation episode id. getHistory/appendMessage are scoped to
   * this id, so a returning visitor (whose prior session was completed) gets
   * a new id and therefore an empty history → the turn-1 opener fires again.
   */
  conversationId: string;
  /**
   * The customer's most recent confirmed booking, or null before the first
   * one. Survives episode reopen on purpose — the calendar event keeps
   * existing when the conversation episode rolls over.
   */
  bookedMeeting: BookedMeeting | null;
}

export interface ISessionStore {
  getOrCreate(args: { phoneNumber: string; chatId: string }): Promise<Session>;
  /** The session as it stands, or null. Creates and changes nothing. */
  find(args: { phoneNumber: string; chatId: string }): Promise<Session | null>;
  /**
   * Update the instance binding for an existing session.  Called by the
   * instance router when a trigger or exit keyword is detected.
   */
  setInstanceId(key: string, instanceId: string): Promise<void>;
  touchSession(key: string): Promise<void>;
  /**
   * Marks the session "completed" (sets completedAt) WITHOUT deleting it, so
   * its transcript + ai_calls survive for analytics. The next getOrCreate for
   * the same key reopens a fresh episode (new conversationId, empty history).
   * Used by the end_conversation tool and the trigger-keyword reset.
   */
  completeSession(key: string): Promise<void>;
  getHistory(key: string): Promise<SessionMessage[]>;
  /** Returns the id of the message it wrote. */
  appendMessage(key: string, msg: SessionMessage): Promise<number>;
  /**
   * Marks one stored reply, by the id `appendMessage` gave, as the model's own
   * words that were sent. History is never read back with the mark.
   */
  markReplyByModel(id: number): Promise<void>;
  /** Whether any conversation of this session holds such a reply. */
  hasModelReply(key: string): Promise<boolean>;
  /** The part of the history written at or after `since`. */
  getHistorySince(key: string, since: Date): Promise<SessionMessage[]>;
  /**
   * Sets the bot-paused-at timestamp on an existing session. No-op when the
   * key does not exist (the takeover handler creates the session itself if
   * absent, so a missing row here is a genuine race we don't want to crash on).
   */
  markBotPaused(key: string, at: Date): Promise<void>;
  /**
   * Clears an operator takeover (`bot_paused_at = NULL`) so Sasha answers the
   * next customer message. Driven by `/resume <number>`, `/resume all` and
   * automatic resume.
   */
  resumeSession(key: string): Promise<void>;
  /**
   * Live (`status = "active"`) customer sessions of the `main` instance, for
   * the operator's `/stop all`, `/resume all` and `/status`. Returns
   * the whole row so a caller can read `botPausedAt` without a second query.
   */
  listActiveCustomerSessions(): Promise<Session[]>;
  setDetectedLang(key: string, lang: string): Promise<void>;
  /**
   * Stores the confirmed booking, or clears it (null) when it was cancelled.
   * Called after the model has finished, never from inside a tool. No-op for an
   * unknown key.
   */
  setBookedMeeting(key: string, meeting: BookedMeeting | null): Promise<void>;
}
