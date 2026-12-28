import type { QualityScenario } from "../types.js";

export const coreIdentityScenarios: QualityScenario[] = [
  {
    id: "core-identity.business-description-he",
    lang: "he",
    turns: [{ user: "מה השירותים שלכם?" }],
    hardAssertions: {
      replyMatches: [/WhatsApp|וואטסאפ/i, /בינה מלאכותית|AI/i],
      noErrorPhrases: true,
    },
    softAssertions: {
      expectedTopicKeywords: ["וואטסאפ", "לקוחות", "עסקים"],
    },
  },
  {
    id: "core-identity.business-description-en",
    lang: "en",
    turns: [{ user: "What do you do?" }],
    hardAssertions: {
      replyMatches: [/WhatsApp/i, /AI|automation/i],
      noErrorPhrases: true,
    },
    softAssertions: {
      expectedTopicKeywords: ["WhatsApp", "businesses"],
    },
  },
];
