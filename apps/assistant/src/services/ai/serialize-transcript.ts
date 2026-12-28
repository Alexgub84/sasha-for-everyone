import { escapeUntrusted } from "../../utils/escape.js";
import type { SessionMessage } from "../session/types.js";

/**
 * Serializes a conversation transcript into the content of a SINGLE user
 * message, for transcript-analysis AI calls (owner-updates extraction,
 * lead-capture CRM summary).
 *
 * Why not pass the transcript as the `messages` array: a closed conversation's
 * transcript always ends with the assistant farewell, and Anthropic rejects
 * assistant-final message arrays with 400 "This model does not support
 * assistant message prefill. The conversation must end with a user message."
 * Serializing also sidesteps the empty-text-block 400 (empties are dropped)
 * and keeps the transcript as DATA the analysis prompt reads, not turns the
 * model continues.
 *
 * The transcript is data, so it is wrapped in <data> tags, and the messages are
 * escaped so that none of them can close the wrapper.
 *
 * Returns null when no message has content — callers skip the AI call.
 */
export function serializeTranscript(
  transcript: SessionMessage[]
): string | null {
  const lines = transcript
    .filter((m) => m.content.trim().length > 0)
    .map((m) =>
      encodeTurn(m.role === "user" ? "customer" : "assistant", m.content)
    );
  if (lines.length === 0) return null;
  return `<data field="transcript">\n${lines.join("\n")}\n</data>`;
}

/**
 * One message as one line. Nothing inside it can start a new line, so nobody
 * can write a message that reads as somebody else's.
 */
export function encodeTurn(from: string, text: string): string {
  return JSON.stringify({ from, text: escapeUntrusted(text).trim() }).replace(
    /[\u0085\u2028\u2029]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}
