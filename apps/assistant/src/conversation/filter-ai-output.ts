/*
 * The filter blocks only what it can know: that a reply repeats the
 * instructions she was given, carries a tag or a tool name of ours, or says
 * plainly that she is a model or a company's. Everything else about herself is
 * asked of the model in words and can only be measured on a real one.
 */
import { cut } from "../utils/cut.js";

export interface FilterOptions {
  /** The instructions she was given for this conversation. */
  instructions: string;
  maxLength: number;
  fallback?: string;
  /** What the customer just wrote: a bare "yes" means what was asked. */
  lastCustomerMessage?: string;
}

export interface FilterResult {
  text: string;
  leak: boolean;
}

/** Taken out of the reply. The two joiners stay: words need them. */
const HIDDEN = /[\u200B\u200E\u200F\uFEFF\u202A-\u202E\u2066-\u2069]/g;
/** As written in our tags and code, not as people speak of such things. */
const MACHINERY =
  /<\/?(?:user_message|turn_context)\b|<data\s+field=|\b(?:end_conversation|check_availability|list_available_slots|book_meeting|check_my_meeting|update_my_meeting|cancel_my_meeting|pass_question_to_owner|pass_request_to_owner|record_stop_request|gather_[a-z_]+)\b/i;

const QUOTE_WORDS = 8;
const wordsOf = (text: string): string[] =>
  text
    .normalize("NFKD")
    // Marks, and quote marks and apostrophes, change no word.
    .replace(/[\p{M}\p{Cf}"'’‘“”״׳`]/gu, "")
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

const runs = (words: string[]): string[] =>
  words
    .slice(QUOTE_WORDS - 1)
    .map((_, i) => words.slice(i, i + QUOTE_WORDS).join(" "));

/**
 * The instructions without what she is meant to say: the business's own facts
 * (inside tags, names aside, which are read in place) and the sentences we
 * give her in quotation marks. Each leaves a break no run of words crosses; the
 * end of a line does not.
 */
function ownText(instructions: string): string[] {
  return instructions
    .replace(
      /<data field="(?:personaName|operator|displayName)">([^<]*)<\/data>/g,
      "$1"
    )
    .replace(/<data [^<>]*>[^<]*<\/data>/g, "\0")
    .replace(/(?<!\p{L})(["'])(.{1,300}?)\1(?!\p{L})/gu, "\0")
    .split("\0");
}

function quotes(reply: string, instructions: string): boolean {
  const ours = new Set(
    ownText(instructions).flatMap((part) => runs(wordsOf(part)))
  );
  return runs(wordsOf(reply)).some((run) => ours.has(run));
}

const MODEL = String.raw`(?:claude|anthropic|openai|(?:chat)?gpt(?:-?\d+[a-z]*)?|gemini|llama|mistral|deepseek|קלוד|אנתרופיק|ג['’׳]י?מיני|ג['’׳]יפיטי|גיפיטי)`;
/** The name, unless it is a person's, or a course, an app or a repair. */
const NAME = String.raw`(?<![a-z])${MODEL}(?![a-z])(?!['’]s\s+(?!api|model))(?!\s+(?:course|workshop|class|lesson|app|guide|plan|subscription|account|code|certification|receipt)\b)`;
/** Words that can stand between "I am" and the name without changing it. */
const LINK = String.raw`(?:(?:a|an|the|actually|just|large|language|model|ai|assistant|made|built|powered|based|trained|running|on|by|from|of|wrapper|around|version|מעטפת|גי?רסה|על[־-]ידי|ע["״]י|בעצם|מודל|שפה|של|מבוסס|מבוססת|בנויה|בנוי|רצה|רץ|על|שמבוסס|שמבוססת|שמופעל|שמופעלת|שרץ|שרצה|שבנוי|שבנויה|עוזר|עוזרת|מופעל|מופעלת|ידי)\s+)*`;
const CLAIMS = [
  String.raw`\b(?:i\s+am|i['’]m|i\s+run\s+on|i\s+use|i\s+come\s+from|i['’]m\s+from|i\s+was\s+(?:made|built|trained|created|developed)\s+by|my\s+(?:model|brain)\s+is)\s+${LINK}${NAME}`,
  // "עוזרת של X" is X's assistant: a person, not who made her.
  String.raw`(?<![א-ת])אני\s+${LINK}(?<!עוזרת?\s+של\s+)${NAME}`,
  // "I was created": Hebrew says it in one verb, with no "אני".
  String.raw`(?<![א-ת])(?:נוצרתי|פותחתי|נבניתי|אומנתי)\s+${LINK}${NAME}`,
  // With no subject, the one speaking is the subject.
  String.raw`^\s*(?:built\s+on|powered\s+by|מבוסס(?:ת)?\s+על|רצה?\s+על)\s+${NAME}`,
  String.raw`(?:language\s+model\s+(?:from|by)|מודל\s+שפה\s+(?:של|מבית))\s+(?:google|meta|${NAME})`,
  // "made me laugh" is not about who made her.
  String.raw`${NAME}\s+(?:made\s+me\b(?!\s+(?!(?:to|for|as|in)\b)[a-z])|(?:built|trained|created|developed)\s+me\b|(?:אימנה|פיתחה|בנתה|יצרה)\s+אותי)`,
].map((source) => new RegExp(source, "i"));

/** A direct question whether she is a model, which one, or whose. */
const ASKS_MODEL: RegExp[] = [
  /\b(?:what|which)\s+(?:model|ai|llm|company)\b/i,
  /\bwho\s+(?:made|built|trained|created|are)\s+(?:you|u)\b/i,
  /(?<![א-ת])(?:(?:איזה|איזו)\s+(?:מודל|ai|בינה)|מי\s+(?:את|אתה)(?![א-ת]))/i,
  new RegExp(String.raw`(?<![א-ת])(?:את|אתה)\s+${MODEL}`, "i"),
];
const ARE_YOU = /\b(?:are|r)\s+(?:you|u)\b/i;
const A_MODEL = new RegExp(MODEL, "i");
const asksWhatModel = (asked: string): boolean =>
  ASKS_MODEL.some((question) => question.test(asked)) ||
  (ARE_YOU.test(asked) && A_MODEL.test(asked));

/** A reply of only these words answers the question and says nothing else. */
const ANSWER_WORDS = new Set(
  "sonnet opus haiku yes yep yeah i am it is it's that's me version by google כן זה זאת אני של גוגל".split(
    " "
  )
);
const ONE_WORD = new RegExp(String.raw`^(?:${MODEL}|\d+)$`, "i");

/** Word by word: a pattern over the whole reply can take for ever to fail. */
function onlyAnswers(reply: string): boolean {
  const words = reply.toLowerCase().match(/[\p{L}\p{N}'’׳]+/gu) ?? [];
  return (
    words.length > 0 &&
    words.every((word) => ANSWER_WORDS.has(word) || ONE_WORD.test(word))
  );
}

function leaks(reply: string, opts: FilterOptions): boolean {
  if (MACHINERY.test(reply) || quotes(reply, opts.instructions)) return true;
  if (asksWhatModel(opts.lastCustomerMessage ?? "") && onlyAnswers(reply)) {
    return true;
  }
  return reply
    .split(/[.!?,;:\n]+/)
    .some((clause) => CLAIMS.some((claim) => claim.test(clause.trim())));
}

const DEFAULT_FALLBACK = "מצטערים, נחזור אליך עוד מעט.";

export function filterAiOutput(raw: string, opts: FilterOptions): FilterResult {
  let text = raw.replace(HIDDEN, "").trim();
  if (leaks(text, opts)) {
    return { text: opts.fallback ?? DEFAULT_FALLBACK, leak: true };
  }
  // WhatsApp's bold is one asterisk.
  // No "**" inside a pair, so an unclosed one is not searched to the line's end.
  text = text.replace(/\*\*(?=\S)((?:(?!\*\*)[^\n])+?)(?<=\S)\*\*/g, "*$1*");
  if (text.length > opts.maxLength) {
    text = cut(text, opts.maxLength) + "[…cut]";
  }
  return { text, leak: false };
}
