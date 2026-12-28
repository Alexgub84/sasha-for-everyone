import { SUPPORTED_LANGS } from "@sasha/business-config";
import { editKey, render, type Edits } from "./conversation/instruction.js";
import { TEXTS } from "./conversation/texts.js";
import { cut } from "./utils/cut.js";
import { TRANSLATIONS } from "./translations.js";
import { answerLang, type SupportedLang } from "./utils/lang-detect.js";

/** One of our sentences: a language that is missing fails the type check. */
type Translated = Readonly<Record<SupportedLang, string>>;
type TranslatedWith = Record<SupportedLang, (value: string) => string>;

/** What a business lists; null while no settings were ever read. */
type Listing = {
  supportedLangs?: readonly SupportedLang[];
  defaultLang: string;
} | null;

/**
 * The language a sentence to a person may go in: one the business lists, else
 * English if it lists that, else its default. Null stands for Hebrew and
 * English together.
 */
function listed(lang: string | null, business: Listing): string | null {
  // Without the settings only the two checked languages are safe to send.
  if (!business) return lang === null || lang === "he" ? lang : "en";
  const only: readonly string[] | undefined = business.supportedLangs;
  if (!only) return lang;
  if (lang !== null) {
    if (only.includes(lang)) return lang;
    return only.includes("en") ? "en" : business.defaultLang;
  }
  const both = ["he", "en"].filter((l) => only.includes(l));
  return both.length === 2 ? null : (both[0] ?? business.defaultLang);
}

/** English for a language we do not have. */
const known = (lang: string): SupportedLang =>
  SUPPORTED_LANGS.find((l) => l === lang) ?? "en";

/** The only language of a business that has one; it is never asked about. */
export function soleLang(business: {
  supportedLangs?: readonly SupportedLang[];
}): SupportedLang | null {
  const langs = business.supportedLangs;
  return langs?.length === 1 ? langs[0]! : null;
}

const LANGUAGE_QUESTION: TranslatedWith = {
  en: (list) => `Hi! I can chat in ${list}. Which do you prefer?`,
  he: (list) => `היי! אפשר לדבר ${list}. באיזו שפה נוח לך?`,
  ...TRANSLATIONS.languageQuestion,
};

/**
 * Asks which of the business's languages the person prefers: in English, then
 * in each of the others.
 */
export function languageQuestion(langs: readonly SupportedLang[]): string {
  const list = (locale: string): string => {
    const names = new Intl.DisplayNames([locale], { type: "language" });
    return new Intl.ListFormat(locale, { type: "disjunction" }).format(
      langs.map((l) => names.of(l)!)
    );
  };
  return ["en" as const, ...langs.filter((l) => l !== "en")]
    .map((l) => LANGUAGE_QUESTION[l](list(l)))
    .join("\n");
}

/**
 * The sentences sent without asking the model. Hebrew is worded so that it
 * fits any gender of the assistant and of the reader.
 */
export const FIXED_MESSAGES = {
  /** The model or the database did not answer. */
  busy: {
    he: render(TEXTS.fallback, "he"),
    en: render(TEXTS.fallback, "en"),
    ...TRANSLATIONS.busy,
  },
  /** The conversation is at its reply limit and the owner was told. */
  turnLimit: {
    he: "השיחה הגיעה לבינתיים למגבלה שלה, ונשלחה על כך הודעה אל העסק. אפשר לכתוב שוב בעוד שעה.",
    en: "This conversation has reached its limit for now, and I let the business owner know. Please write again in an hour.",
    ...TRANSLATIONS.turnLimit,
  },
  /** The same, when no notice went out. */
  turnLimitNotTold: {
    he: "השיחה הגיעה לבינתיים למגבלה שלה. ההודעה על כך לא עברה אל העסק. אפשר לכתוב שוב בעוד שעה.",
    en: "This conversation has reached its limit for now. It was not passed on to the business. Please write again in an hour.",
    ...TRANSLATIONS.turnLimitNotTold,
  },
  /** Over a message limit. The message is not kept, so nothing is promised. */
  tooFast: {
    he: "מגיעות כרגע יותר מדי הודעות, ולכן ההודעה הזו לא נקלטה. אפשר לכתוב שוב בעוד כמה דקות.",
    en: "Too many messages are arriving right now, so this one was not taken in. Please write again in a few minutes.",
    ...TRANSLATIONS.tooFast,
  },
  /** A picture, a file, a location and the like. */
  unreadable: {
    he: "ההודעה הגיעה, אבל אין אפשרות לפתוח כאן תמונות, קבצים או מיקום. אפשר לכתוב את זה במילים?",
    en: "Your message arrived, but I can't open pictures, files or locations here. Could you write it in words?",
    ...TRANSLATIONS.unreadable,
  },
  voice: {
    he: "ההודעה הקולית הגיעה, אבל אין כרגע אפשרות להאזין לה. אפשר לכתוב את זה בקצרה?",
    en: "I got your voice message, but I can't listen to it right now. Could you write it in a line or two?",
    ...TRANSLATIONS.voice,
  },
  stopped: {
    he: "בסדר. לא יישלחו אליך יותר הודעות ביוזמתנו. אם תהיה שאלה, אפשר לכתוב כאן ותגיע תשובה. כדי לקבל שוב הודעות, אפשר לכתוב: תחזרו לשלוח לי.",
    en: "Done. We will not send you messages on our own any more. If you have a question, write here and you will get an answer. To get messages again, write: start.",
    ...TRANSLATIONS.stopped,
  },
  stopNotSaved: {
    he: "לא הצלחנו לרשום את זה כרגע. אפשר לכתוב: הסר",
    en: "I couldn't record that just now. Please write: stop",
    ...TRANSLATIONS.stopNotSaved,
  },
  /** Before the answer to words that came under a picture or a file. */
  unseen: {
    he: "את התמונה או הקובץ עצמם אי אפשר לראות כאן, רק את מה שנכתב.",
    en: "I can't see the picture or file itself, only what was written with it.",
    ...TRANSLATIONS.unseen,
  },
  /** A request that reached the owner. */
  passedOn: {
    he: "העברתי את הבקשה.",
    en: "I passed your request on.",
    ...TRANSLATIONS.passedOn,
  },
  notPassedOn: {
    he: "לא הצלחתי להעביר את הבקשה.",
    en: "I couldn't pass your request on.",
    ...TRANSLATIONS.notPassedOn,
  },
  /** Saved, and the owner has had enough from this person for now. */
  noted: {
    he: "רשמתי את זה, יחד עם הבקשות הקודמות. לא נשלחה על זה הודעה נוספת אל העסק.",
    en: "I've noted it, together with your earlier requests. I haven't messaged the owner again about it.",
    ...TRANSLATIONS.noted,
  },
  resumed: {
    he: "בסדר, אפשר שוב לשלוח אליך הודעות.",
    en: "Done, we may send you messages again.",
    ...TRANSLATIONS.resumed,
  },
} as const satisfies Record<string, Translated>;

/** Words written in Hebrew and English only: a business's, or for the model. */
export type Bilingual = { he: string; en: string };

/** The language's sentence; Hebrew and English when it is not known. */
function sentence(text: Translated, lang: string | null): string {
  if (lang === null) return `${text.he}\n\n${text.en}`;
  return text[known(lang)];
}

/** A sentence in a language the business lists. */
export function inLanguage(
  text: Translated,
  lang: string | null,
  business: Listing
): string {
  return sentence(text, listed(lang, business));
}

/**
 * What is sent when she cannot answer: the business's words where it wrote
 * them, ours elsewhere and in every other language.
 */
export function fallbackReply(
  edits: Edits | undefined,
  lang: string | null,
  business: Listing
): string {
  const to = listed(lang, business);
  const theirs = (l: "he" | "en"): string =>
    edits?.get(editKey(TEXTS.fallback.key, l)) ?? FIXED_MESSAGES.busy[l];
  if (to !== null && to !== "he" && to !== "en") {
    return sentence(FIXED_MESSAGES.busy, to);
  }
  return sentence(
    { ...FIXED_MESSAGES.busy, he: theirs("he"), en: theirs("en") },
    to
  );
}

/** For a moment when the conversation's language cannot be read. */
export function guessLang(text: string): SupportedLang {
  return known(answerLang(text, "en"));
}

const REACH_DIRECTLY: TranslatedWith = {
  he: (contact) => `אפשר לפנות ישירות: ${contact}`,
  en: (contact) => `You can reach the business directly: ${contact}`,
  ...TRANSLATIONS.reachDirectly,
};

/** Where to turn when she could not pass a request on. */
export function reachDirectly(
  lang: string,
  contact: string,
  business: Listing
): string {
  return REACH_DIRECTLY[known(listed(lang, business)!)](contact);
}

const NOT_PASSED_ON_THIS: TranslatedWith = {
  he: (request) => `את זה לא הצלחתי להעביר: "${request}"`,
  en: (request) => `I couldn't pass this on: "${request}"`,
  ...TRANSLATIONS.notPassedOnThis,
};

/** One of several requests that could not be passed on. */
export function notPassedOnThis(
  lang: string,
  request: string,
  business: Listing
): string {
  return NOT_PASSED_ON_THIS[known(listed(lang, business)!)](request);
}

const QUOTE_MAX_CHARS = 300;

/**
 * A customer's words for the team, so that they cannot look like ours: one
 * line, no bold or other marks, no link to tap, in quotes.
 */
function quoteForTeam(text: string): string {
  const flat = text
    // Invisible characters, among them the ones that reverse a line, and the
    // blank ones that are not spaces.
    .replace(/(?!\u200D)\p{Cf}|[\u2800\u3164\u115F\u1160\uFFA0\u034F]/gu, "")
    .replace(/[\s\p{Cc}\p{Zl}\p{Zp}]+/gu, " ")
    .replace(/[*~`]+/g, "")
    .replace(/(?<![\p{L}\p{N}])_+|_+(?![\p{L}\p{N}])/gu, "")
    .replace(/(?<=\p{Script=Hebrew})["“”](?=\p{Script=Hebrew})/gu, "״")
    .replace(/["“”„«»＂″]/g, "'")
    .replace(/:\/\//g, "[:]//")
    .replace(/(?<=[\p{L}\p{N}-])[.．。｡](?=\p{L}{2}|xn--)/gu, "[.]")
    .replace(/\d{1,3}(\.\d{1,3}){3}/g, (ip) => ip.replaceAll(".", "[.]"))
    .trim();
  return `"${cut(flat, QUOTE_MAX_CHARS)}"`;
}

const REQUEST_NOTICE_HEAD: Record<
  SupportedLang,
  (phone: string) => [string, string]
> = {
  he: (phone) => [
    `בקשה מהמספר +${phone}.`,
    "אלה דברי הלקוח, כפי שנרשמו בשיחה (לא הודעה של המערכת):",
  ],
  en: (phone) => [
    `A request from +${phone}.`,
    "The customer's words, as the assistant took them down (not a message from the system):",
  ],
  ...TRANSLATIONS.requestNoticeHead,
};

/** Told to the team, with what a customer asked for. */
export function requestNotice(
  lang: string,
  phone: string,
  requests: readonly string[]
): string {
  const head = REQUEST_NOTICE_HEAD[known(lang)](phone);
  return [...head, ...requests.map(quoteForTeam)].join("\n");
}

const STOP_NOTICE: TranslatedWith = {
  he: (phone) =>
    `המספר +${phone} ביקש להפסיק לקבל הודעות. לא יישלחו אליו הודעות ביוזמתנו.`,
  en: (phone) =>
    `The number +${phone} asked to stop. No message will be sent to it unasked.`,
  ...TRANSLATIONS.stopNotice,
};

/** Told to the team once, when a number asks to stop. */
export function stopNotice(lang: string, phone: string): string {
  return STOP_NOTICE[known(lang)](phone);
}

const TURN_LIMIT_NOTICE: TranslatedWith = {
  he: (phone) =>
    `השיחה עם המספר +${phone} הגיעה למגבלת התשובות. למשך שעה לא יינתן שם מענה.`,
  en: (phone) =>
    `The conversation with +${phone} reached its reply limit. It will not be answered for an hour.`,
  ...TRANSLATIONS.turnLimitNotice,
};

/** Told to the team once, when a conversation reaches its reply limit. */
export function turnLimitNotice(lang: string, phone: string): string {
  return TURN_LIMIT_NOTICE[known(lang)](phone);
}
