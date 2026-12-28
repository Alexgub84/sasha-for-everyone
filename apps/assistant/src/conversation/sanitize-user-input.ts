import { cut } from "../utils/cut.js";
import { escapeUntrusted } from "../utils/escape.js";

export interface SanitizeOptions {
  maxLength: number;
}

/**
 * Invisible characters that can hide or reorder text. The two joiners stay:
 * emoji, Persian and Arabic are written with them.
 */
const HIDDEN = /[\u200B\u200E\u200F\uFEFF\u202A-\u202E\u2066-\u2069]/g;

export function sanitizeAndWrapUserMessage(
  text: string,
  opts: SanitizeOptions
): string {
  let cleaned = text.replace(HIDDEN, "");
  // So the sender cannot close the wrapper or write a tag of ours.
  cleaned = escapeUntrusted(cleaned).trim();

  if (cleaned.length > opts.maxLength) {
    cleaned = cut(cleaned, opts.maxLength) + "[…truncated]";
  }

  return `<user_message>${cleaned}</user_message>`;
}
