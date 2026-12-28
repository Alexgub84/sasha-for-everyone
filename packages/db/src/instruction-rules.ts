/**
 * What a business may write in place of a text of ours. A save asks this, and
 * so does the program before it uses a stored edit, however it got there.
 */
import { escapeUntrusted, SPACE, UNSEEN } from "./our-tags.js";

export interface EditableText {
  key: string;
  kind: string;
  editable: boolean;
  /** The names that may stand in braces. */
  placeholders: readonly string[];
  /** Words an edit must still hold. */
  requiredTokens: readonly string[];
  /** Our own text. */
  body: string;
}

const FALLBACK_MAX = 1_000;
const MAX = 6_000;

export function maxEditLength({ key, body }: EditableText): number {
  return key === "fallback-reply"
    ? FALLBACK_MAX
    : Math.max(MAX, 2 * body.length);
}

const SLOT = /\{(\w+)\}/g;
const MARKS = new RegExp("[\\p{M}" + SPACE + "_*~`:]", "gu");

/** A line as it reads: any case, spacing and width, nothing unseen. */
const read = (line: string): string =>
  line.normalize("NFKC").toLowerCase().replace(UNSEEN, "").replace(MARKS, "");

const LINE_END = /[\n\v\f\r\u0085\u2028\u2029]/;

function headingsOf(safety: readonly string[]): string[] {
  return (
    safety
      // What follows the gender of the assistant reads either way.
      .flatMap((body) =>
        [0, 1].map((side) =>
          body.replace(
            /\{(?:self|op):([^|{}]*)\|([^{}]*)\}/g,
            (_, ...forms: string[]) => forms[side]!
          )
        )
      )
      .flatMap((body) => body.split(LINE_END))
      .filter((line) => line.startsWith("#"))
      .map((line) => read(line).replace(/^#+/, ""))
  );
}

/** A line that begins with "#", once its slots are empty, and had one. */
const slotInHeading = (line: string): boolean => {
  const bare = line.replace(SLOT, "");
  return bare !== line && read(bare).startsWith("#");
};

/** A heading of ours written out after a mark, the slots filled or empty. */
function holdsHeading(lines: string[], safety: readonly string[]): boolean {
  const headings = headingsOf(safety);
  return lines
    .flatMap((line) => [read(line), read(line.replace(SLOT, ""))])
    .some((said) => headings.some((h) => said.includes(`#${h}`)));
}

/** The HTML codes of the two brackets, with or without their semicolon. */
const BRACKET_CODE = /&(?:[lg]t|#0*6[02](?![0-9])|#x0*3[ce](?![0-9a-f]));?/gi;
/** What may stand on either side of a bracket: then it opens no tag. */
const BESIDE = /^[\p{Zs}\t\n\v\f\r\u0085\u2028\u2029\p{Nd}=-]?$/u;

/** Also asked without the unseen, which can stand inside a code. */
const holdsBracket = (text: string): boolean =>
  [text, text.replace(UNSEEN, "")].some(bareBracket);

function bareBracket(text: string): boolean {
  const chars = [...text.normalize("NFKC").replace(BRACKET_CODE, "<")];
  return chars.some(
    (char, i) =>
      (char === "<" || char === ">") &&
      !(BESIDE.test(chars[i - 1] ?? "") && BESIDE.test(chars[i + 1] ?? ""))
  );
}

/**
 * A tag of ours between brackets that may stand. A slot reads as something
 * unseen: it may part two words, or leave them joined.
 */
function holdsTag(text: string): boolean {
  const form = text.replace(SLOT, "\u2800");
  return escapeUntrusted(form) !== form;
}

/** Characters no language needs. Joiners, selectors and plain marks may stay. */
const NEEDLESS =
  /[\u00ad\u115f\u1160\u200b\u202a-\u202e\u2060-\u2064\u2066-\u206f\u2800\u3164\ufeff\uffa0\u{e0000}-\u{e007f}]/u;
/** Something a person can see. */
const visible = (text: string): boolean =>
  /[^\s\p{Cc}]/u.test(text.replace(UNSEEN, ""));
/** All but the line breaks and tabs. */
const CONTROL = /[^\P{Cc}\n\r\t]/u;

/**
 * The first thing wrong with an edit, in words for the person who wrote it, or
 * null. `safety` holds our safety texts, whose headings it may not carry.
 */
export function checkInstructionEdit(
  entry: EditableText,
  safety: readonly string[],
  text: string
): string | null {
  if (entry.kind === "safety") return "A safety text cannot be changed.";
  if (!entry.editable) return "This text cannot be changed.";
  if (!visible(text)) {
    return "The text is empty. To go back to our text, reset it.";
  }
  if (CONTROL.test(text)) {
    return "The text has a character that cannot be kept.";
  }
  if (NEEDLESS.test(text)) {
    return "The text has a character that cannot be seen. Type it again without copying.";
  }
  const max = maxEditLength(entry);
  if (text.length > max) {
    return `The text is too long: at most ${max} characters.`;
  }
  const rest = text.replace(/\{(\w+)\}/g, (slot, name: string) =>
    entry.placeholders.includes(name) ? "" : slot
  );
  if (/[{}]/.test(rest)) {
    if (entry.placeholders.length === 0) {
      return "This text has no placeholders: remove the braces.";
    }
    const allowed = entry.placeholders.map((name) => `{${name}}`).join(", ");
    return `The text has braces that are not one of its placeholders. It has: ${allowed}.`;
  }
  const lost = entry.requiredTokens.find((token) => !text.includes(token));
  if (lost) return `The text must keep ${lost}.`;
  if (holdsBracket(text))
    return "The text has < or > in it. Write it in words.";
  if (holdsTag(text)) {
    return "The text holds one of the program's own tags, such as <data> or <user_message>. Remove it.";
  }
  const lines = text.split(LINE_END);
  if (lines.some(slotInHeading)) {
    return "A heading (a line that begins with #) cannot hold a placeholder. Write the name itself.";
  }
  if (holdsHeading(lines, safety)) {
    return "The text holds a heading of the safety rules or of the closing block. Write it in other words.";
  }
  return null;
}
