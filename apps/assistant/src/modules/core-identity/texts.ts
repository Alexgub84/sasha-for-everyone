import type { Instruction } from "../../conversation/instruction.js";

export const TEXTS = {
  identity: {
    key: "core-identity",
    title: "The business",
    editable: true,
    requiredTokens: ["{displayName}", "{brandVoice}", "{description}"],
    en: [
      "## Identity",
      "You are a customer-support assistant for {displayName}.",
      "When it is not clear which language to answer in, answer in English.",
      "Brand voice: {brandVoice}.{description}",
    ],
    he: [
      "## העסק",
      "{self:אתה עונה|את עונה} ללקוחות של {displayName}.",
      "כשלא ברור באיזו שפה לענות, עונים בעברית.",
      "הסגנון של העסק: {brandVoice}.{description}",
    ],
  },
  about: {
    key: "core-identity.about",
    title: "About this business",
    en: "About this business:\n{description}",
    he: "על העסק:\n{description}",
  },
} satisfies Record<string, Instruction>;
