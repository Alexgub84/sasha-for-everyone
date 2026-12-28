import { isQuestion } from "../utils/lang-detect.js";

/**
 * A person asking not to be written to, or to be written to again. Only a whole
 * message that says just that counts, so "can you stop by tomorrow?" does not.
 */
export type OptOutCommand = "stop" | "resume";

// Fixed words between single spaces, so no input can make these slow.
const STOP = [
  /^(please )?(stop|unsubscribe)( (writing|texting|messaging)( to)?( me)?| sending( me)?( messages)?)?( please)?$/,
  /^(please )?(remove me|(do not|don't) (write|text|message)( to)? me( again| anymore)?)( please)?$/,
  /^(please )?((delete|remove) my (phone )?number|delete me)( from (your|the) (list|system))?( please)?$/,
  /^(please )?remove me from (your|the) list( please)?$/,
  /^(בבקשה )?(תמחק|תמחקי|תמחקו|מחק|מחקו|למחוק|תסיר|תסירי|תסירו|הסר|הסירו|להסיר) (את )?(המספר( טלפון)? שלי|אותי)( מהרשימה)?( בבקשה)?$/,
  /^(please )?delete me from (your|the) list( please)?$/,
  /^(בבקשה )?(הסר|הסרה|להסיר|תסירו אותי|הסירו אותי|די לשלוח)( בבקשה)?$/,
  /^(בבקשה )?(תפסיק|תפסיקי|תפסיקו|להפסיק) (לשלוח|לכתוב)( לי| אליי| אלי)?( הודעות)?( בבקשה)?$/,
];
const RESUME = [
  /^(start|resume|subscribe|send me (messages|updates) again)( please)?$/,
  /^(תחזרו|תחזור|תחזרי) (לשלוח|לכתוב)( לי)?( שוב)?( הודעות)?( בבקשה)?$/,
  /^אפשר (לשלוח|לכתוב) (לי )?שוב( לי)?( הודעות)?( בבקשה)?$/,
];

export function optOutCommand(text: string): OptOutCommand | null {
  if (text.length > 80) return null;
  const said = text
    .toLowerCase()
    .replace(/[\u2019]/g, "'")
    .replace(/[^\p{L}\p{N}' ]+/gu, " ")
    .replace(/ +/g, " ")
    .trim();
  // "stop?" asks something; the model reads it.
  if (STOP.some((re) => re.test(said))) return isQuestion(text) ? null : "stop";
  if (RESUME.some((re) => re.test(said))) return "resume";
  return null;
}
