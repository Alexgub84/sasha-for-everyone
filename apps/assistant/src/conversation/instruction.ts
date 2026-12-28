/**
 * One text she is given, written once. The prompt is built from it and the
 * catalogue copies it into the database, so both read the same words.
 *
 * In a text, `{name}` is filled by the code, `{self:masculine|feminine}`
 * follows the assistant's gender and `{op:masculine|feminine}` the operator's.
 * Conditions stay in the code: each branch is its own entry.
 *
 * The business's own words for an editable entry are read as written: only the
 * entry's `{name}` slots are filled, and nothing else in them is run.
 */
import type { Lang } from "../modules/types.js";
import { narrowLang } from "../utils/lang.js";

export interface Instruction {
  key: string;
  title: string;
  /** Unset is "ordinary". A safety text is always the program's own. */
  kind?: "safety" | "ordinary";
  /** The business may one day write its own instead. */
  editable?: boolean;
  /** Words the business's own text must still hold. */
  requiredTokens?: readonly string[];
  /**
   * Lines of an array are joined by a line break. A text in one language only
   * is what she is given in both.
   */
  en?: string | readonly string[];
  he?: string | readonly string[];
}

/** The business's own texts in force, by `editKey`. */
export type Edits = ReadonlyMap<string, string>;

export const editKey = (key: string, lang: string): string => `${key}:${lang}`;

export interface Genders {
  self?: "feminine" | "masculine";
  op?: "feminine" | "masculine";
}

export function templateOf(entry: Instruction, lang: "en" | "he"): string {
  const text =
    lang === "he" ? (entry.he ?? entry.en ?? "") : (entry.en ?? entry.he ?? "");
  return typeof text === "string" ? text : text.join("\n");
}

const SLOT = /\{(self|op):([^|{}]*)\|([^{}]*)\}|\{(\w+)\}/g;

/** One pass, so nothing inside a value is ever filled. */
export function render(
  entry: Instruction,
  lang: Lang,
  values: Record<string, string> = {},
  gender: Genders = {},
  edits?: Edits
): string {
  const l = narrowLang(lang);
  const theirs =
    entry.editable && entry.kind !== "safety"
      ? edits?.get(editKey(entry.key, l))
      : undefined;
  if (theirs !== undefined) {
    return theirs.replace(/\{(\w+)\}/g, (slot, name: string) =>
      Object.hasOwn(values, name) ? values[name]! : slot
    );
  }
  // Unset, she speaks of herself as a woman and of the operator as a man.
  // (A caller may pass the key with no value.)
  const genders = {
    self: gender.self ?? "feminine",
    op: gender.op ?? "masculine",
  };
  return templateOf(entry, l).replace(
    SLOT,
    (_, who: "self" | "op", masculine, feminine, name: string) => {
      if (who) return genders[who] === "feminine" ? feminine : masculine;
      const value = values[name];
      if (value === undefined) {
        throw new Error(`Instruction ${entry.key} has no value for {${name}}`);
      }
      return value;
    }
  );
}
