import type { CallContext, ICountedAiClient } from "../services/ai-call-log.js";
import { SUPPORTED_LANGS, type SupportedLang } from "@sasha/business-config";
import { render } from "../conversation/instruction.js";
import { TEXTS } from "../conversation/texts.js";

export { SUPPORTED_LANGS };
export type { SupportedLang };

const SUPPORTED_LANG_SET = new Set<string>(SUPPORTED_LANGS);

/** Letters that tell a language by their script. */
const SCRIPTS: [SupportedLang, RegExp][] = [
  ["he", /\p{Script=Hebrew}/u],
  ["ar", /\p{Script=Arabic}/u],
  ["ru", /\p{Script=Cyrillic}/u],
  ["zh", /\p{Script=Han}/u],
  // Amharic and Tigrinya share it.
  ["am", /\p{Script=Ethiopic}/u],
  ["th", /\p{Script=Thai}/u],
];
const LATIN_LANGS: readonly string[] = ["en", "ro", "tl"];

/**
 * The script most of the letters are in: a language, "latin" or "other". Null
 * when there are no letters, or two scripts have as many.
 */
function mainScript(text: string): SupportedLang | "latin" | "other" | null {
  const count = new Map<SupportedLang | "latin" | "other", number>();
  for (const [letter] of text.matchAll(/\p{L}/gu)) {
    const script = /\p{Script=Latin}/u.test(letter)
      ? "latin"
      : (SCRIPTS.find(([, re]) => re.test(letter))?.[0] ?? "other");
    count.set(script, (count.get(script) ?? 0) + 1);
  }
  const [first, second] = [...count].sort((a, b) => b[1] - a[1]);
  if (!first || first[1] === second?.[1]) return null;
  return first[0];
}

/**
 * The language to answer a later message in. A tie, no letters or a script we
 * do not know keeps the conversation's.
 */
export function answerLang(text: string, current: string): string {
  const script = mainScript(text);
  if (script === null || script === "other") return current;
  if (script === "latin") return LATIN_LANGS.includes(current) ? current : "en";
  return script === "am" && current === "ti" ? current : script;
}

/** True when the message has nothing to tell a language by. */
export function tellsNoLanguage(text: string): boolean {
  return mainScript(text) === null;
}

export function isQuestion(text: string): boolean {
  return /[?\uFF1F\u061F\u1367]/.test(text);
}

// A whole message that asks for a language, and nothing else: "I teach
// English" is no wish.
const WISHES = [
  /^(?:(?:can|could) (?:we|you) )?(?:please )?(?:(?:continue|talk|speak|chat|write|answer|reply) )?(?:in )?(english|hebrew)(?: please)?$/,
  /^(?:בבקשה )?(?:אפשר )?(?:(?:לדבר|להמשיך|לכתוב) )?ב?(אנגלית|עברית)(?: בבקשה)?$/,
];
const WISHED: Record<string, SupportedLang> = {
  english: "en",
  אנגלית: "en",
  hebrew: "he",
  עברית: "he",
};

/** The language a line of the message explicitly asks for, the last one. */
export function wishedLang(text: string): SupportedLang | null {
  let wished: SupportedLang | null = null;
  for (const line of text.split("\n")) {
    if (line.length > 80) continue;
    const said = line
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, " ")
      .trim();
    for (const wish of WISHES) {
      const name = wish.exec(said)?.[1];
      if (name) wished = WISHED[name]!;
    }
  }
  return wished;
}

/** The newest wish among these messages for a language the business has. */
export function lastWish(
  messages: readonly string[],
  only: readonly SupportedLang[] | undefined
): SupportedLang | null {
  return (
    messages
      .map(wishedLang)
      .filter((l) => l !== null && (!only || only.includes(l)))
      .at(-1) ?? null
  );
}

const WORDS = new Intl.Segmenter(undefined, { granularity: "word" });
/** Said in either language, whatever the conversation is in. */
const ACKNOWLEDGEMENTS = new Set([
  ...["ok", "okay", "thanks", "yes", "no", "great", "bye"],
  ...["תודה", "כן", "לא", "סבבה", "אוקיי", "מעולה", "ביי"],
]);

/**
 * True for a message made only of short acknowledgements, numbers and emoji:
 * it does not move a conversation to another language.
 */
export function keepsLang(text: string): boolean {
  const plain = text
    .toLowerCase()
    .replaceAll("thank you", "thanks")
    .replaceAll("thanks very much", "thanks")
    .replaceAll("thanks so much", "thanks")
    .replaceAll("thanks a lot", "thanks")
    .replaceAll("תודה רבה", "תודה");
  return [...WORDS.segment(plain)]
    .filter((w) => w.isWordLike)
    .every(
      (w) => ACKNOWLEDGEMENTS.has(w.segment) || /^[\d.,]+$/.test(w.segment)
    );
}

/**
 * Undefined for a language we do not have. "failed" when the model could not
 * say, or may not be asked (null): that is no reason to think the language is
 * one we do not speak.
 */
export async function detectLang(
  text: string,
  aiClient: ICountedAiClient | null,
  call: CallContext
): Promise<SupportedLang | "failed" | undefined> {
  const script = mainScript(text);
  if (script && script !== "latin" && script !== "other") return script;
  if (!aiClient) return "failed";

  try {
    const response = await aiClient.chat({
      messages: [{ role: "user", content: text }],
      systemPrompt: render(TEXTS.detectLanguage, "en"),
      maxRetries: 4,
      call,
    });
    const code = response.text
      .trim()
      .toLowerCase()
      .replace(/[."'`]/g, "");
    if (!/^[a-z]{2,3}(-[a-z]+)?$/.test(code)) return "failed";
    const base = code.split("-")[0]!;
    if (SUPPORTED_LANG_SET.has(base)) return base as SupportedLang;
    return undefined;
  } catch {
    return "failed";
  }
}
