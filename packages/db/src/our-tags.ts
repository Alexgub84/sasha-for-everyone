/**
 * A customer's text must not be able to close one of our tags or open another.
 * It is read after NFKC, and only what is then a real "<", ">" or its HTML code
 * can belong to a tag: everything else reaches the model as it was typed.
 * Characters that show nothing are never deleted first, which would join what
 * stands around them: a tag is matched with any number of them inside it, and
 * one after its name ends the name as a space does.
 */
const TAG_NAMES = [
  "user_message",
  "turn_context",
  "data",
  "transcript",
  "rubric",
];

/** Characters that show nothing, as the inside of a character class. */
const NOTHING = String.raw`\p{Default_Ignorable_Code_Point}\p{Cf}\u2800`;
export const UNSEEN = new RegExp(`[${NOTHING}]`, "gu");
/** One space of any kind, as the inside of a character class. */
export const SPACE = String.raw`\s\u0085`;

/** The text in NFKC, with the place in the original of each character. */
function readAs(text: string): { copy: string; at: number[] } {
  let copy = "";
  const at: number[] = [];
  let index = 0;
  for (const char of text) {
    const read = char.normalize("NFKC");
    for (let i = 0; i < read.length; i++) at.push(index);
    copy += read;
    index += char.length;
  }
  return { copy, at };
}

/** What may stand inside a tag and change nothing: the unseen, and marks. */
const INSIDE = String.raw`${NOTHING}\p{Mn}`;
const HIDDEN = `[${INSIDE}]*`;
const hidden = (word: string): string => [...word].join(HIDDEN);

// A number code is read by a browser with or without its semicolon.
const code = (named: string, decimal: string, hex: string): string =>
  `&${HIDDEN}(?:${hidden(named)}|#${HIDDEN}(?:0${HIDDEN})*${hidden(decimal)}(?![0-9])(?:${HIDDEN};)?|#${HIDDEN}x${HIDDEN}(?:0${HIDDEN})*${hidden(hex)}(?![0-9a-f])(?:${HIDDEN};)?)`;
const OPEN = `(?:<|${code("lt;", "60", "3c")})`;
const CLOSE = `(?:>|${code("gt;", "62", "3e")})`;
/** What may hide between the letters of a tag name. */
const GAP = `[${SPACE}${INSIDE}_-]*`;
const BEFORE_NAME = `[${SPACE}${INSIDE}/\\\\]*`;
const spelled = (name: string): string => [...name.replace(/_/g, "")].join(GAP);
const NAME = `(?:${TAG_NAMES.map(spelled).join("|")})(?![a-z])`;
/** The rest of a tag: up to 200 characters that show, and its end. */
const REST = `(?:(?:${HIDDEN}[^<>${INSIDE}]){0,200}?${HIDDEN}${CLOSE})?`;

const TAG = new RegExp(
  [
    // A whole tag, or one that was opened and left open.
    // Only at the first "<" of a run: from each one of them would be quadratic.
    `(?=${OPEN})(?<!${OPEN}${BEFORE_NAME})(?:${OPEN}${BEFORE_NAME})+${NAME}${REST}`,
    // The end of one. "data >" alone is how people write "more than".
    `(?<![a-z])(?:${spelled("user_message")}|${spelled("turn_context")})${HIDDEN}${CLOSE}`,
    `/${GAP}${spelled("data")}${HIDDEN}${CLOSE}`,
  ].join("|"),
  "giu"
);
const ANY_BRACKET = new RegExp(`(${OPEN})|(${CLOSE})`, "giu");

export function escapeUntrusted(text: string): string {
  const { copy, at } = readAs(text);
  let out = "";
  let done = 0;
  for (const tag of copy.matchAll(TAG)) {
    for (const bracket of tag[0].matchAll(ANY_BRACKET)) {
      const first = tag.index + bracket.index;
      const from = at[first]!;
      // A bracket is one character of the original; an HTML code is several.
      const last = at[first + bracket[0].length - 1]!;
      out += text.slice(done, from) + (bracket[1] ? "(" : ")");
      done = last + 1;
    }
  }
  return out + text.slice(done);
}
