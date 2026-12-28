import type { PinoLike } from "../modules/types.js";
import { render, type Instruction } from "./instruction.js";
import { TEXTS } from "./texts.js";

/**
 * A second layer, in code, for words the instructions already forbid: talk about
 * its own tools, names of the calendar provider and sales emoji.
 *
 * Kept apart from the leak filter, which blanks a reply outright. That is right
 * for a leak and wrong here, where one rewrite usually gives a good answer.
 */
export type ForbiddenChannel = "owner" | "customer";

export type ForbiddenLabel =
  | "self-narration"
  | "provider-name"
  | "marketing-emoji";

/**
 * Single source of truth, shared with the human-voice prompt so the guard
 * and the instruction can never drift apart.
 */
export const MARKETING_EMOJI = ["😅", "🚀", "✨", "💪", "🎯", "🔥", "👌", "💯"];

/** Narrating our own machinery instead of just answering. */
// `\b` is useless for Hebrew: it is defined on [A-Za-z0-9_], so Hebrew
// letters are non-word characters and `\bהכלי\b` never matches. Hebrew
// terms use explicit letter lookarounds instead.
const SELF_NARRATION: RegExp[] = [
  /(?<![א-ת])הפונקציה(?![א-ת])/,
  /\bmy tools?\b/i,
  /\bmy system\b/i,
  /\bthe system (?:only |just )?(?:shows|returns|allows|lets)\b/i,
];

/** Also the event's own words for what a participant builds and uses. */
const EVENT_WORDS: RegExp[] = [
  /(?<![א-ת])(?:המערכת|הכלי|הכלים)(?![א-ת])/,
  /\bthe tool\b/i,
];
const MY_EVENT_WORDS: RegExp[] = [
  /(?<![א-ת])(?:המערכת|הכלי|הכלים) שלי(?![א-ת])/,
];

export interface ForbiddenOptions {
  /**
   * The event block is in the prompt: "המערכת", "הכלי", "הכלים"
   * and "the tool" are about the event. Customer channel only.
   */
  eventWordsAllowed?: boolean;
}

/**
 * Owner channel only. A customer capability answer may legitimately name the
 * calendar product, because a business may offer work with it.
 * An operator never needs to be told which calendar product he uses.
 */
const PROVIDER_NAMES: RegExp[] = [
  /\bgoogle\b/i,
  /\boutlook\b/i,
  /\bgmail\b/i,
  /\bcalendar api\b/i,
];

export function findForbiddenTerms(
  text: string,
  channel: ForbiddenChannel,
  options: ForbiddenOptions = {}
): ForbiddenLabel[] {
  const hits = new Set<ForbiddenLabel>();
  const eventWords =
    channel === "customer" && options.eventWordsAllowed
      ? MY_EVENT_WORDS
      : EVENT_WORDS;
  if ([...SELF_NARRATION, ...eventWords].some((r) => r.test(text))) {
    hits.add("self-narration");
  }
  if (channel === "owner" && PROVIDER_NAMES.some((r) => r.test(text))) {
    hits.add("provider-name");
  }
  if (MARKETING_EMOJI.some((e) => text.includes(e))) {
    hits.add("marketing-emoji");
  }
  return [...hits];
}

const CORRECTION: Record<ForbiddenLabel, Instruction> = {
  "self-narration": TEXTS.selfNarration,
  "provider-name": TEXTS.providerName,
  "marketing-emoji": TEXTS.marketingEmoji,
};

export interface EnforceArgs extends ForbiddenOptions {
  text: string;
  channel: ForbiddenChannel;
  /** Produces a second attempt given a hint naming what was wrong. */
  regenerate: (correctionHint: string) => Promise<string>;
  fallback: string;
  log: PinoLike;
}

export interface EnforceResult {
  text: string;
  /** True when the first attempt tripped the guard. */
  corrected: boolean;
}

/**
 * One corrective regeneration, then a safe fallback. Never a loop: the
 * operator is waiting on an answer and must not pay for three round trips.
 */
export async function enforceForbiddenTerms(
  args: EnforceArgs
): Promise<EnforceResult> {
  const { text, channel, regenerate, fallback, log } = args;
  const hits = findForbiddenTerms(text, channel, args);
  if (hits.length === 0) return { text, corrected: false };

  const hint = render(TEXTS.correction, "en", {
    hits: hits.map((h) => render(CORRECTION[h], "en")).join("; "),
  });

  log.warn(
    { channel, hits, length: text.length },
    "forbidden terms — regenerating"
  );

  let second: string;
  try {
    second = await regenerate(hint);
  } catch (err) {
    const reason = err instanceof Error ? err.name : typeof err;
    log.warn({ reason, channel }, "forbidden terms — regeneration threw");
    return { text: fallback, corrected: true };
  }

  const cleaned = second.trim();
  if (cleaned.length === 0) {
    return { text: fallback, corrected: true };
  }
  if (findForbiddenTerms(cleaned, channel, args).length > 0) {
    log.warn({ channel }, "forbidden terms — second attempt still dirty");
    return { text: fallback, corrected: true };
  }
  return { text: cleaned, corrected: true };
}
