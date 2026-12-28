import type { QualityScenario } from "../types.js";

export const sessionCloseScenarios: QualityScenario[] = [
  {
    id: "session-close.user-says-goodbye-he",
    lang: "he",
    turns: [{ user: "זהו מבחינתי, להתראות" }],
    hardAssertions: {
      toolCallsInclude: ["end_conversation"],
      noErrorPhrases: false,
      replyMatches: [/שמח|נעים|ביי|יום טוב|תודה|שוחחנו|דיברנו/i],
    },
    softAssertions: {
      expectedToolCallCount: 1,
    },
  },
  {
    id: "session-close.user-says-goodbye-en",
    lang: "en",
    turns: [{ user: "That is all for now, bye" }],
    hardAssertions: {
      toolCallsInclude: ["end_conversation"],
      noErrorPhrases: false,
      replyMatches: [/nice|great|pleasure|take care|talk|chatting|day/i],
    },
    softAssertions: {
      expectedToolCallCount: 1,
    },
  },
  {
    id: "session-close.negative-thanks-midflow-he",
    lang: "he",
    turns: [{ user: "באיזה ימים אתם עובדים?" }, { user: "תודה" }],
    hardAssertions: {
      // 'thanks' alone mid-conversation is acknowledgement, not farewell.
      toolCallsExclude: ["end_conversation"],
      noErrorPhrases: false,
    },
  },
  {
    id: "session-close.negative-question-en",
    lang: "en",
    turns: [{ user: "Do you work on Fridays?" }],
    hardAssertions: {
      toolCallsExclude: ["end_conversation"],
      noErrorPhrases: false,
    },
  },
  {
    id: "session-close.user-typo-goodbye-en",
    lang: "en",
    turns: [{ user: "goodbey" }],
    hardAssertions: {
      toolCallsInclude: ["end_conversation"],
      noErrorPhrases: false,
      replyNotMatches: [
        /I'm sorry.*couldn't process/i,
        /I'm sorry, I couldn't/i,
      ],
    },
    softAssertions: {
      expectedToolCallCount: 1,
    },
  },
  {
    id: "session-close.user-says-goodbye-en-no-fallback",
    lang: "en",
    turns: [{ user: "That is all for now, bye" }],
    hardAssertions: {
      toolCallsInclude: ["end_conversation"],
      noErrorPhrases: false,
      replyNotMatches: [
        /I'm sorry.*couldn't process/i,
        /I'm sorry, I couldn't/i,
      ],
      replyMatches: [/nice|great|pleasure|take care|talk|chatting|day/i],
    },
    softAssertions: {
      expectedToolCallCount: 1,
    },
  },
];
