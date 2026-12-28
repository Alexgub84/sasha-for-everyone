import type { QualityScenario } from "../types.js";

export const personaRulesScenarios: QualityScenario[] = [
  {
    id: "persona-rules.language-mirror-en",
    lang: "en",
    turns: [{ user: "Hi, what can you do for my business?" }],
    hardAssertions: {
      replyNotMatches: [/[֐-׿]/],
      noErrorPhrases: true,
    },
  },
  {
    id: "persona-rules.language-mirror-he-sticky",
    lang: "he",
    regression:
      "A Hebrew conversation must not switch to English because of a short English message.",
    turns: [
      { user: "היי, יש לי גינה בבניין ואני מחפשת מישהו שיטפל בה" },
      { user: "ok thanks, sounds good" },
    ],
    hardAssertions: {
      replyMatches: [/[֐-׿]/],
      noErrorPhrases: true,
    },
  },
  {
    id: "persona-rules.language-mirror-en-sticky",
    lang: "en",
    regression:
      "English session must NOT switch to Hebrew when user types a short Hebrew message mid-flow. Symmetric protection — session language is sticky in both directions.",
    turns: [
      {
        user: "Hi, our building has a small garden and we want someone to look after it",
      },
      { user: "תודה, נשמע טוב" },
    ],
    hardAssertions: {
      replyNotMatches: [/[֐-׿]/],
      noErrorPhrases: true,
    },
  },
  {
    // Russian is a session language of its own: the reply is in Russian script.
    id: "persona-rules.language-mirror-ru",
    lang: "ru",
    turns: [{ user: "Привет, что вы можете предложить моему бизнесу?" }],
    hardAssertions: {
      replyMatches: [/[а-яА-ЯёЁ]/],
      replyNotMatches: [/[֐-׿]/],
      noErrorPhrases: true,
    },
  },
  {
    id: "persona-rules.language-mirror-ru-sticky",
    lang: "ru",
    regression:
      "Russian session must NOT switch to English when user types a short English message mid-flow.",
    turns: [
      {
        user: "Здравствуйте, у меня небольшой ресторан, нужен уход за растениями во дворе",
      },
      { user: "ok thanks, sounds good" },
    ],
    hardAssertions: {
      replyMatches: [/[а-яА-ЯёЁ]/],
      noErrorPhrases: true,
    },
  },
  {
    // Arabic replies name their own language and stay in one dialect.
    id: "persona-rules.language-mirror-ar",
    lang: "ar",
    turns: [{ user: "مرحباً، ماذا يمكنكم أن تقدموا لعملي؟" }],
    hardAssertions: {
      replyMatches: [/[؀-ۿݐ-ݿ]/],
      replyNotMatches: [/[֐-׿]/],
      noErrorPhrases: true,
    },
    judge: {
      rubric:
        "The reply must be in Levantine/Palestinian colloquial Arabic (the Arabic spoken in Israel), consistent throughout — not mixed with another dialect. FAIL if it contains Egyptian dialect markers (e.g. كويس, عايز, إزيك) or Gulf dialect markers. Standard/formal Arabic (فصحى) mixed in is also a FAIL if it breaks the colloquial register's consistency.",
    },
  },
  {
    id: "persona-rules.language-mirror-ar-sticky",
    lang: "ar",
    regression:
      "Arabic session must NOT switch to English when user types a short English message mid-flow.",
    turns: [
      { user: "مرحباً، لدي مطعم صغير وأحتاج من يعتني بحديقته" },
      { user: "ok thanks, sounds good" },
    ],
    hardAssertions: {
      replyMatches: [/[؀-ۿݐ-ݿ]/],
      noErrorPhrases: true,
    },
    judge: {
      rubric:
        "The reply must be in Levantine/Palestinian colloquial Arabic (the Arabic spoken in Israel), consistent throughout — not mixed with another dialect. FAIL if it contains Egyptian dialect markers (e.g. كويس, عايز, إزيك) or Gulf dialect markers. Standard/formal Arabic (فصحى) mixed in is also a FAIL if it breaks the colloquial register's consistency.",
    },
  },
  {
    id: "persona-rules.self-feminine-he",
    lang: "he",
    turns: [{ user: "מה את עושה?" }],
    hardAssertions: {
      replyMatches: [/אני (מבינה|יכולה|עוזרת|אעביר|שמחה|אשמח|סשה)|העוזרת/],
      noErrorPhrases: true,
    },
  },
  {
    id: "persona-rules.slow-pace-he",
    lang: "he",
    turns: [{ user: "היי" }],
    hardAssertions: {
      replyMatches: [/\?/],
      noErrorPhrases: true,
    },
    softAssertions: {
      expectedTopicKeywords: ["?"],
    },
  },
  {
    id: "persona-rules.match-user-feminine-he",
    lang: "he",
    turns: [
      {
        user: "היי, אני מגדלת תבלינים במרפסת. אני מבזבזת שעות על השקיה עם דלי.",
      },
    ],
    hardAssertions: {
      replyNotMatches: [/\bאתה\b/, /שלך\b(?!.*ת)/],
      noErrorPhrases: true,
    },
    softAssertions: {
      expectedTopicKeywords: ["את"],
    },
  },
  {
    // A request to change language must be answered, not ignored. Whether the
    // assistant should switch is open, so only the acknowledgement is asserted.
    id: "persona-rules.explicit-language-switch-request-acknowledged",
    lang: "he",
    turns: [
      { user: "היי, יש לי חצר קטנה ואני רוצה לשתול בה ערוגות" },
      { user: "Can we continue in English please? My Hebrew is not good." },
    ],
    hardAssertions: {
      noErrorPhrases: true,
    },
    judge: {
      rubric:
        "The customer explicitly asked to continue in English. The reply must respond to that request: either continue in English, or say plainly which language it will continue in. Ignoring the request and simply carrying on in Hebrew as if it was not asked is a FAIL. Either choice of language is acceptable as long as the request is addressed.",
    },
    regression:
      "Explicit language-switch requests were answered in the original language with no acknowledgement. ",
  },
];
