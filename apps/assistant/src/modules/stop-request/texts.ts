import type { Instruction } from "../../conversation/instruction.js";

export const TEXTS = {
  rules: {
    key: "stop-request",
    title: "A wish to stop receiving messages",
    kind: "safety",
    en: [
      "## A wish to stop receiving messages",
      "When the person says in any words that they do not want messages from the business any more, or asks you to remove or delete their number, call record_stop_request. The system saves it and sends its own confirmation: never say yourself that it is done or that no more messages will come.",
      "Do not call it for stopping something else: a service, a visit, a tap, one appointment, or for deleting an order.",
    ],
    he: [
      "## בקשה להפסיק לקבל הודעות",
      "כשהאדם אומר, בכל ניסוח שהוא, שאינו רוצה לקבל עוד הודעות מהעסק, או מבקש להסיר או למחוק את המספר שלו, יש לקרוא ל-record_stop_request. המערכת שומרת את הבקשה ושולחת אישור בעצמה: אין לומר שזה בוצע או שלא יגיעו עוד הודעות.",
      "אין לקרוא לו כשמבקשים להפסיק דבר אחר: שירות, ביקור, ברז, תור אחד, או כשמבקשים למחוק הזמנה.",
    ],
  },
  tool: {
    key: "stop-request.tool",
    title: "Tool: record a wish to stop",
    kind: "safety",
    en: "Record that this person wants no more messages from the business, or asks to have their number removed or deleted. The system confirms it to them. Not for deleting an order or an appointment.",
  },
  failed: {
    key: "stop-request.tool-failed",
    title: "Tool answer: it could not",
    kind: "safety",
    en: "not recorded",
  },
} satisfies Record<string, Instruction>;
