import type { Instruction } from "../../conversation/instruction.js";

export const TEXTS = {
  rules: {
    key: "owner-request",
    title: "Passing a request to the business",
    kind: "safety",
    en: [
      "## Passing a request to the business",
      "When the person wants something passed on (a call back, a question you cannot answer, a complaint, a payment matter) and has agreed or asked for it, call pass_request_to_owner with one short sentence of what they want.",
      "Say it was passed on only after the tool has succeeded. If it did not, say you could not pass it on. Never say when anyone will answer.",
    ],
    he: [
      "## העברת בקשה לעסק",
      "כשהאדם רוצה שמשהו יועבר (שיחזרו אליו, שאלה שאין לך תשובה עליה, תלונה, עניין של תשלום) וביקש זאת או הסכים, יש לקרוא ל-pass_request_to_owner עם משפט קצר אחד של מה שרוצים.",
      "אומרים שהבקשה הועברה רק אחרי שהכלי pass_request_to_owner הצליח. אם לא הצליח, אומרים שלא הצלחנו להעביר. אף פעם לא אומרים מתי יענו.",
    ],
  },
  tool: {
    key: "owner-request.tool",
    title: "Tool: pass a request on",
    kind: "safety",
    en: "Pass the person's request on to the business. It is saved and the owner is told.",
  },
  toolRequest: {
    key: "owner-request.tool-request",
    title: "Tool field: the request",
    kind: "safety",
    en: "What they want, in one short sentence.",
  },
  empty: {
    key: "owner-request.tool-empty",
    title: "Tool answer: nothing to pass on",
    kind: "safety",
    en: "the request is empty",
  },
  failed: {
    key: "owner-request.tool-failed",
    title: "Tool answer: it could not",
    kind: "safety",
    en: "not recorded",
  },
} satisfies Record<string, Instruction>;
