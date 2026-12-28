/**
 * Turns a refused settings file into sentences a person who does not write code
 * can act on: which setting, what is wrong with it, and a right value.
 */
import type { z } from "zod";

const TEMPLATES =
  "{ ownerUpdate: my_owner_update, alert: my_alert, meetingReminder: my_meeting_reminder }";

/**
 * A right value for every setting; `[]` stands for any position in a list. A
 * setting added to the schema gets a line here.
 */
const EXAMPLES: Record<string, string> = {
  id: 'id: "my-business"',
  brandName: 'brandName: "My Brand"',
  contact: 'contact: "office@example.com"',
  displayName: 'displayName: { en: "My Business", he: "העסק שלי" }',
  "displayName.en": 'en: "My Business"',
  "displayName.he": 'he: "העסק שלי"',
  defaultLang: "defaultLang: he",
  supportedLangs: "supportedLangs: [he, en]",
  "supportedLangs[]": "supportedLangs: [he, en]",
  timezone: 'timezone: "Asia/Jerusalem"',
  brandVoice: "brandVoice: warm-and-direct",
  unsupportedLangMessage:
    'unsupportedLangMessage: "I answer in Hebrew and English only."',
  voicePleaseTypeMessage:
    'voicePleaseTypeMessage: { en: "Could you type it?", he: "אפשר לכתוב?" }',
  "voicePleaseTypeMessage.en": 'en: "Could you type it?"',
  "voicePleaseTypeMessage.he": 'he: "אפשר לכתוב?"',
  team: 'team: [{ name: { en: "Tamir", he: "תמיר" }, phone: "972500000001", roles: [admin] }]',
  "team[]":
    '- { name: { en: "Tamir", he: "תמיר" }, phone: "972500000001", roles: [admin] }',
  "team[].name": 'name: { en: "Tamir", he: "תמיר" }',
  "team[].name.en": 'en: "Tamir"',
  "team[].name.he": 'he: "תמיר"',
  "team[].phone": 'phone: "972500000001"',
  "team[].email": 'email: "owner@example.com"',
  "team[].roles": "roles: [admin]",
  "team[].roles[]": "roles: [admin]",
  "team[].leadKey": 'leadKey: "tamir"',
  "team[].leadLabel": 'leadLabel: "Tamir"',
  channel: `channel: { templates: ${TEMPLATES} }`,
  "channel.templateLang": 'templateLang: "he"',
  "channel.templates": `templates: ${TEMPLATES}`,
  "channel.templates.ownerUpdate": "ownerUpdate: my_owner_update",
  "channel.templates.alert": "alert: my_alert",
  "channel.templates.meetingReminder": "meetingReminder: my_meeting_reminder",
  event: 'event: { title: { en: "open day", he: "יום פתוח" } }',
  "event.title": 'title: { en: "open day", he: "יום פתוח" }',
  "event.title.en": 'en: "open day"',
  "event.title.he": 'he: "יום פתוח"',
  "event.description":
    'description: { en: "A morning at the studio.", he: "בוקר בסטודיו." }',
  "event.description.en": 'en: "A morning at the studio."',
  "event.description.he": 'he: "בוקר בסטודיו."',
  "event.pageUrl": 'pageUrl: "https://example.com/events"',
  "event.welcomeMessage":
    'welcomeMessage: "Hi {{1}}, you are signed up for {{2}}"',
  "event.followUpMeeting":
    'followUpMeeting: { name: { en: "garden visit", he: "ביקור בגינה" }, durationMinutes: 30 }',
  "event.followUpMeeting.name":
    'name: { en: "garden visit", he: "ביקור בגינה" }',
  "event.followUpMeeting.name.en": 'en: "garden visit"',
  "event.followUpMeeting.name.he": 'he: "ביקור בגינה"',
  "event.followUpMeeting.durationMinutes": "durationMinutes: 60",
  modelTimeLimits: "modelTimeLimits: { perCallSeconds: 60, totalSeconds: 150 }",
  "modelTimeLimits.perCallSeconds": "perCallSeconds: 60",
  "modelTimeLimits.totalSeconds": "totalSeconds: 150",
  "modules.persona-identity.operator": 'operator: { en: "Tamir", he: "תמיר" }',
  "modules.persona-identity.operator.en": 'en: "Tamir"',
  "modules.persona-identity.operator.he": 'he: "תמיר"',
  eveningNotifications:
    "eveningNotifications: { reminderHour: 18, summaryHour: 20 }",
  "eveningNotifications.reminderHour": "reminderHour: 18",
  "eveningNotifications.summaryHour": "summaryHour: 20",
  ownerChannel: 'ownerChannel: { displayName: { en: "Owner", he: "בעלים" } }',
  "ownerChannel.displayName": 'displayName: { en: "Owner", he: "בעלים" }',
  "ownerChannel.displayName.en": 'en: "Owner"',
  "ownerChannel.displayName.he": 'he: "בעלים"',
  workerChannel: 'workerChannel: { displayName: { en: "Team", he: "צוות" } }',
  "workerChannel.displayName": 'displayName: { en: "Team", he: "צוות" }',
  "workerChannel.displayName.en": 'en: "Team"',
  "workerChannel.displayName.he": 'he: "צוות"',
  "workerChannel.register":
    'register: { en: "Answer briefly.", he: "לענות בקצרה." }',
  "workerChannel.register.en": 'en: "Answer briefly."',
  "workerChannel.register.he": 'he: "לענות בקצרה."',
  modules:
    'modules: { persona-identity: { name: { en: "Sasha", he: "סשה" }, selfGender: feminine } }',
  "modules.persona-identity":
    'persona-identity: { name: { en: "Sasha", he: "סשה" }, selfGender: feminine }',
  "modules.persona-identity.name": 'name: { en: "Sasha", he: "סשה" }',
  "modules.persona-identity.name.en": 'en: "Sasha"',
  "modules.persona-identity.name.he": 'he: "סשה"',
  "modules.persona-identity.selfGender": "selfGender: feminine",
  "modules.persona-identity.operatorRole":
    'operatorRole: { en: "the owner", he: "הבעלים" }',
  "modules.persona-identity.transparentAi": "transparentAi: true",
  "modules.persona-identity.workAnswer":
    'workAnswer: { en: "I can show examples.", he: "אפשר להראות דוגמאות." }',
  "modules.*.enabled": "enabled: false",
  "modules.*.operatorName": 'operatorName: { en: "Tamir", he: "תמיר" }',
  "modules.*.operatorGender": "operatorGender: feminine",
  "modules.*.eventName": 'eventName: { en: "open day", he: "יום פתוח" }',
  "modules.*.eventNextStep":
    'eventNextStep: { en: "We send the address.", he: "נשלח את הכתובת." }',
  "modules.*.redirectGoal":
    'redirectGoal: { en: "your garden", he: "הגינה שלך" }',
  "modules.*.genderMatching": "genderMatching: true",
  "modules.*.oneQuestionPerTurn": "oneQuestionPerTurn: true",
  "modules.*.slowPace": "slowPace: true",
  "modules.*.tone": "tone: casual",
  "modules.*.useContractions": "useContractions: true",
  "modules.*.warmthOpeners": "warmthOpeners: true",
  "modules.*.plainFormatting": "plainFormatting: true",
};

export const WHOLE_FILE_EXAMPLE = "copy examples/required-only.yaml";

type Path = ReadonlyArray<PropertyKey>;

/** Keeps a pasted paragraph from burying the message. */
export function shorten(value: string): string {
  return value.length > 40 ? `${value.slice(0, 37)}...` : value;
}

/** ["team",1,"phone"] -> "team[1].phone" */
function fieldName(path: Path): string {
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") out += `[${seg}]`;
    else out += out ? `.${String(seg)}` : String(seg);
  }
  return out || "(whole file)";
}

/** The example of this setting, or of the closest one above it. */
function exampleFor(path: Path): string {
  for (let length = path.length; length > 0; length--) {
    const key = fieldName(path.slice(0, length)).replace(/\[\d+\]/g, "[]");
    // A setting several modules have is listed once, under `modules.*`.
    const example =
      EXAMPLES[key] ?? EXAMPLES[key.replace(/^modules\.[^.]+\./, "modules.*.")];
    if (example) return example;
  }
  return WHOLE_FILE_EXAMPLE;
}

/** Letters to add, drop or change to turn `a` into `b`. */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      const change = a[i - 1] === b[j - 1] ? 0 : 1;
      next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + change);
    }
    row = next;
  }
  return row[b.length];
}

/** One slip in a word of three letters or more, two in six or more. */
function isClose(typed: string, name: string): boolean {
  const slips = distance(typed.toLowerCase(), name.toLowerCase());
  if (typed.length < 3) return slips === 0;
  return slips <= (typed.length < 6 ? 1 : 2);
}

/**
 * A name of a setting or a module has this shape. Anything else written in its
 * place may be a person's name, number or address, and is not repeated.
 */
export function looksLikeName(written: string): boolean {
  return /^[a-z][A-Za-z_-]*$/.test(written);
}

function unknownSetting(path: Path, key: string): string {
  const prefix =
    path.length === 0 ? "" : `${fieldName(path).replace(/\[\d+\]/g, "[]")}.`;
  const allowed = Object.keys(EXAMPLES)
    .filter((k) => k.startsWith(prefix))
    .map((k) => k.slice(prefix.length))
    .filter((k) => !/[.[]/.test(k));
  const meant = allowed.find((name) => isClose(key, name));
  const fix = meant
    ? `Did you mean ${meant}? Example: ${exampleFor([...path, meant])}`
    : `The names allowed here are: ${allowed.join(", ")}. Example: remove this line`;
  const shown = meant || looksLikeName(key) ? shorten(key) : "(not shown)";
  return `${fieldName([...path, shown])}: there is no setting with this name. ${fix}`;
}

const KINDS: Record<string, string> = {
  string: "must be text: put it in quotes",
  number: "must be a number, written in digits without quotes",
  int: "must be a whole number",
  array: "must be a list, written in [ ] or with a - before each item",
  object: "must have parts under it (name: value), not a single value",
  record: "must have parts under it (name: value), not a single value",
};

function fault(issue: z.core.$ZodIssue): string {
  // Custom checks on the whole file report the whole file as their input.
  if (issue.input === null) return "is empty";
  if (typeof issue.input === "string" && issue.input.trim() === "") {
    return "is empty";
  }
  if (issue.code !== "custom" && issue.input === undefined) {
    return "is missing";
  }
  switch (issue.code) {
    case "invalid_type":
      return KINDS[issue.expected] ?? issue.message;
    case "invalid_value":
      return `must be one of: ${issue.values.join(", ")}`;
    case "too_small":
      if (issue.origin === "array") return "is empty";
      return issue.inclusive
        ? `must be ${issue.minimum} or more`
        : `must be more than ${issue.minimum}`;
    case "too_big":
      return `must be ${issue.maximum} or less`;
    case "invalid_format":
      if (issue.format === "email") return "is not a valid e-mail address";
      if (issue.format === "url") {
        return "is not a web address starting with http:// or https://";
      }
      return issue.message;
    default:
      return issue.message;
  }
}

/** A custom check may know a better example than the setting's usual one. */
function ownExample(issue: z.core.$ZodIssue): string | undefined {
  return issue.code === "custom"
    ? (issue.params?.example as string | undefined)
    : undefined;
}

/**
 * The setting as a message names it. A last part that does not look like a name
 * is not repeated.
 */
export function settingName(path: Path): string {
  const last = path.at(-1);
  return typeof last === "string" && !looksLikeName(last)
    ? fieldName([...path.slice(0, -1), "(not shown)"])
    : fieldName(path);
}

/** One line per mistake. The issues must come from a `reportInput` parse. */
export function issueLines(issues: readonly z.core.$ZodIssue[]): string[] {
  return issues.flatMap((issue) =>
    issue.code === "unrecognized_keys"
      ? issue.keys.map((key) => unknownSetting(issue.path, key))
      : [
          `${fieldName(issue.path)}: ${fault(issue)}. Example: ${ownExample(issue) ?? exampleFor(issue.path)}`,
        ]
  );
}
