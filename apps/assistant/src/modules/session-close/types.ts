/**
 * Mutable per-turn signal the `end_conversation` tool flips when the AI
 * detects an explicit user farewell. The handler reads `shouldClose()` after
 * the assistant reply has been persisted and sent, then calls
 * `sessionStore.completeSession(key)` instead of `touchSession(key)`.
 *
 * Reason for the indirection (vs. mutating inline): the assistant's farewell
 * text must be appended to history BEFORE the session is marked completed, so
 * the lead-capture summary (emitted on session.ended) sees the full transcript.
 * completeSession only flips status (the row + messages are retained), and the
 * next inbound message reopens a fresh episode. Closer-flag pattern keeps the
 * farewell reply persisted in the conversation log.
 */
export interface SessionCloser {
  markClose(): void;
  shouldClose(): boolean;
}

export function createSessionCloser(): SessionCloser {
  let closed = false;
  return {
    markClose() {
      closed = true;
    },
    shouldClose() {
      return closed;
    },
  };
}
