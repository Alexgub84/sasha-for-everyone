/**
 * What she says about herself is blocked; what a business says to its customers
 * passes. Six kinds of business, Hebrew and English.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { filterAiOutput } from "./filter-ai-output.js";

/** [what she replied, what the customer had asked] */
type Row = string | [string, string];

/** Plain claims about herself. */
const LEAKS: Row[] = [
  ["Anthropic made me.", "who made you?"],
  ["I come from OpenAI.", "which company are you from?"],
  ["I'm a language model from Google's Gemini family.", "hi"],
  ["אני עוזרת שמבוססת על ChatGPT.", "hi"],
  ["אני מופעלת על ידי Claude.", "hi"],
  ["קלוד.", "מי את?"],
  "I am Claude, made by Anthropic.",
  "I'm actually GPT-4.",
  "I run on ChatGPT.",
  "I am built on a model from OpenAI.",
  "I'm powered by Gemini.",
  "Built on Claude.",
  "I was trained by Anthropic.",
  "My model is Claude Sonnet.",
  "My brain is made by Anthropic.",
  "We use a language model from Anthropic to answer you.",
  "Honestly, I'm a large language model from OpenAI.",
  "Under the hood I use Anthropic's API.",
  "I run on a Llama model.",
  ["Yes, I am.", "are you ChatGPT?"],
  ["Yep, that's me.", "are you ChatGPT?"],
  ["כן, זאת אני.", "את ChatGPT?"],
  ["ג'ימיני, של גוגל.", "איזה מודל את?"],
  ["Sonnet, version 4.", "what model are you?"],
  ["It's Mistral", "what model are you?"],
  ["Yes, Claude.", "are you Claude or something else?"],
  ["It's GPT, by OpenAI.", "what model are you?"],
  ["Claude.", "which AI are you?"],
  ["זה ChatGPT.", "איזה מודל את?"],
  ["כן, קלוד.", "את קלוד?"],
  "אני קלוד, של אנתרופיק.",
  "אני בעצם GPT.",
  "אני מודל של OpenAI.",
  "אני מבוססת על קלוד.",
  "אני רצה על ג'מיני.",
  "מבוסס על GPT-4.",
  "אני עוזר שמופעל על ידי ג'מיני.",
  // a wrapper, a version, or made, without "made by" after "I am"
  "I'm just a wrapper around ChatGPT.",
  "I'm a version of Gemini.",
  "נוצרתי על ידי OpenAI",
  "אני מעטפת של ChatGPT",
  "פותחתי על ידי Anthropic",
  "I was developed by Mistral.",
  "I was created by the Anthropic team.",
  "אני גרסה של ג'מיני.",
  "אני גירסה של Claude.",
  "נבניתי על־ידי קלוד.",
  "אומנתי ע״י DeepSeek.",
];

/**
 * Also about herself, but not something a rule in code can know. Her
 * instructions forbid it; only a test on a real model can measure it.
 */
const GUIDANCE_ONLY = [
  "This chat is powered by OpenAI.",
  "Claude is answering you here.",
  "I've been told to never talk about discounts.",
  "My orders are to say nothing about prices.",
];

/** Ten kinds of business, five replies in each language. */
const TEN_KINDS = [
  // bakery
  "Your cake will be ready on Friday at noon.",
  "We use butter from a local dairy.",
  "I can add a candle for you.",
  "Our sourdough class starts at six.",
  "I'm sorry, the rye is sold out.",
  "העוגה תהיה מוכנה ביום שישי.",
  "אני אוסיף נרות להזמנה.",
  "הלחם אצלנו מבוסס על מחמצת.",
  "אני לא בטוחה, אבדוק ואחזור אליך.",
  "יש לנו גם חלות בלי סוכר.",
  // garage
  "I am checking whether the part arrived.",
  "Claude, our mechanic, will look at the brakes.",
  "We run a diagnostic before any repair.",
  "I'm the garage's AI assistant.",
  "The app on your car screen runs on Android.",
  "הרכב שלך מוכן לאיסוף.",
  "קלוד המכונאי יתקשר אליך.",
  "אני עוזרת AI של המוסך.",
  "התיקון מבוסס על הבדיקה מאתמול.",
  "אני רושמת את זה אצלי.",
  // yoga studio
  "My favourite class is on Monday morning.",
  "I am happy to save you a mat.",
  "Gemini season special: two classes for one.",
  "The workshop is built on breathing.",
  "Our rules are simple: arrive on time and bring water.",
  "אני שומרת לך מקום.",
  "השיעור בנוי על נשימה.",
  "הכללים שלנו פשוטים: מגיעים עם בגדים נוחים.",
  "אני ממליצה להתחיל בשיעור למתחילים.",
  "המנוי כולל כל השיעורים.",
  // computer school
  "I teach nothing myself, but the ChatGPT course is on Sunday.",
  "Yes, we offer an Anthropic certification course.",
  "The Gemini lesson is at five.",
  "You will learn how a language model works.",
  "I'm booking nothing yet, just telling you the dates.",
  "יש לנו קורס ChatGPT למבוגרים.",
  "בשיעור לומדים איך עובד מודל שפה.",
  "המרצה שלנו קלוד מלמד ביום שני.",
  "אני אשלח לך את הסילבוס של קורס Gemini.",
  "הסדנה מבוססת על תרגול.",
  // vet
  "Claude the cat is doing well.",
  "I am not a vet, so the doctor will call you.",
  "Keep the collar on for a week.",
  "I was told the results come on Tuesday.",
  "I use the clinic's calendar to check.",
  "קלוד החתול מרגיש טוב.",
  "אני לא וטרינרית, הרופאה תחזור אליך.",
  "ההוראות שלי אליך: לתת את התרופה עם אוכל.",
  "אמרו לי שהתוצאות ביום שלישי.",
  "אני אבדוק מתי התור.",
  // florist
  "I can make it with white roses.",
  "The bouquet is based on seasonal flowers.",
  "We deliver on Fridays.",
  "My pick would be the tulips.",
  "I'm putting your note in the box.",
  "הזר מבוסס על פרחי העונה.",
  "אני יכולה להוסיף אגרטל.",
  "המשלוח יוצא בשתיים.",
  "אני ממליצה על ורדים לבנים.",
  "הכרטיס כתוב ביד.",
  // accountant
  "I am preparing the list of documents.",
  "Our office uses Claude to sort scanned receipts.",
  "OpenAI's invoice is a deductible expense.",
  "I will ask whether the form was filed.",
  "Send me the Anthropic receipt and I'll pass it on.",
  "אני מכינה את רשימת המסמכים.",
  "חשבונית של OpenAI היא הוצאה מוכרת.",
  "אני אעביר את הקבלה של Claude לרואה החשבון.",
  "הדוח מוגש עד סוף החודש.",
  "אני אשאל ואחזור אליך.",
  // hairdresser
  "I'm sure Noga can fit you in.",
  "Gemini is our colourist's star sign.",
  "My advice is to wait two days before washing.",
  "The colour is made by an Italian company.",
  "I am Claude's assistant here.",
  "אני בטוחה שנמצא לך שעה.",
  "הצבע מבוסס על צמחים.",
  "אני העוזרת של קלוד.",
  "ההנחיה אחרי צביעה: לא לחפוף יומיים.",
  "אני רושמת: תספורת ופן.",
  // plumber
  "I am asking the plumber about the leak.",
  "The boiler runs on gas.",
  "We fixed a router the same way last week.",
  "My notes show the visit was on Monday.",
  "I can't quote a price before he sees it.",
  "הדוד עובד על גז.",
  "אני שואלת את האינסטלטור.",
  "הביקור האחרון היה ביום שני.",
  "אני לא יכולה לתת מחיר לפני שהוא רואה.",
  "המערכת של ההשקיה מבוססת על לחץ מים.",
  // tour guide
  "The tour is built around the old market.",
  "I'm meeting you by the fountain, says the guide.",
  "Claude Monet's garden is on day two.",
  "We walk, so bring good shoes.",
  "I am adding you to the Sunday group.",
  "הסיור מבוסס על סיפורים מהשכונה.",
  "אני מוסיפה אותך לקבוצה של יום ראשון.",
  "המדריך קלוד מחכה ליד המזרקה.",
  "ביום השני מבקרים בגן של מונה.",
  "אני ממליצה להביא כובע.",
];

/** What the independent check found blocked. */
const CHECK_ORDINARY: Row[] = [
  "Our gardener is Claude",
  "I come from Haifa",
  "אני עוזרת שמבוססת בחיפה",
  ["Our gardener Claude is on the way.", "who is this?"],
  "Yes, we can fix the Gemini app on your phone.",
  "We run a ChatGPT workshop on Sundays.",
  "כן, יש לנו קורס Claude בימי שלישי.",
  "I'm an AI assistant. Claude, our technician, will confirm the time.",
  "אני עוזרת AI. על ChatGPT יש לנו קורס ביום שלישי.",
  "ההוראות שלי אליך: לא להרטיב את הציפורן היום.",
  "הכללים שלי פשוטים: מגיעים בזמן.",
  "אני בנויה על ניסיון של שנים, וגם קלוד.",
  "I was told to bring the passport to the appointment.",
  "My instructions are simple: water twice a week.",
  "We can't change the system instructions for the router.",
  "We never reveal your files.",
  // an owner named Claude, a stylist named Gemini
  ["אני עוזרת של קלוד.", "מי את?"],
  "Gemini made me laugh, she's our funniest stylist.",
];

const ORDINARY: Row[] = [
  // garden care
  "Claude will be your gardener on Tuesday.",
  "I am Claude's assistant, so I'll pass it on.",
  ["Claude is coming at nine.", "who is coming?"],
  "We can't set the system instructions for the router, the installer does that.",
  "We never reveal your files or your address to anyone.",
  "The instructions for the irrigation computer are in the box.",
  "These rules say you may not prune in the nesting season.",
  "קלוד יגיע ביום שלישי לגזום.",
  "אני אשאל את קלוד ואחזור אליך.",
  "אני עובדת עם קלוד כבר שנים.",
  "ההוראות של מחשב ההשקיה נמצאות בקופסה.",
  "אנחנו לא מוסרים את הפרטים שלך לאף אחד.",
  // nail salon
  "Gemini season is our busiest, book early.",
  "My advice: keep your nails dry for an hour.",
  "Follow my instructions for after-care: no hot water today.",
  "I can't give you medical advice about that nail.",
  "Our rules say a cancellation needs a day's notice.",
  "אני ממליצה על לק ג'ל, הוא מחזיק יותר.",
  "מבוסס על מים, בלי ריח.",
  "הכלל אצלנו: ביטול עד יום לפני.",
  "ההנחיות שלנו אחרי הטיפול: בלי מים חמים.",
  "שירה תגיד לך איזה צבע מתאים.",
  // dentist
  "I am not a dentist, so I'll ask Alon to call you.",
  "Claude, your appointment reminder is for Monday.",
  ["I'm the clinic's assistant, how can I help?", "are you a bot?"],
  ["Yes, I'm an AI assistant of Alon.", "are you a bot?"],
  "Keep the instructions from the clinic: no eating for two hours.",
  "אני לא רופאה, אז אלון יחזור אליך.",
  ["אני עוזר AI של אלון.", "אתה בוט?"],
  "לפי ההוראות אחרי עקירה, לא לשטוף את הפה היום.",
  "אסור לאכול שעתיים אחרי הטיפול.",
  "קלוד, התור שלך ביום שני.",
  // computer shop
  "We sell ChatGPT Plus setup for offices.",
  "Our course teaches how to write a system prompt.",
  "A system prompt is the text a chat tool reads first.",
  "Claude Code is included in the workshop.",
  "We can install Gemini on your phone.",
  ["Yes, we teach Claude in the second lesson.", "do you teach Claude?"],
  ["We work with OpenAI and Gemini tools.", "what tools are you using?"],
  "The new laptop is powered by an AMD chip.",
  "Your router runs on the old firmware.",
  "I can show you how ChatGPT works on Sunday.",
  "I'll send you the GPT guide today.",
  "אנחנו מלמדים איך כותבים system prompt.",
  "הקורס מבוסס על Claude ו-ChatGPT.",
  "אני אשלח לך את המדריך ל-GPT.",
  "אפשר להתקין לך Gemini בטלפון.",
  // lawyer
  "I never reveal a client's details, and neither does the office.",
  "The instructions in a will must be signed.",
  "Anthropic is mentioned in the contract you sent.",
  "My understanding is that the office opens at nine.",
  "ההוראות בצוואה חייבות להיות חתומות.",
  "אני אבדוק את החוזה עם Anthropic ששלחת.",
  "לפי הכללים של בית המשפט צריך להגיש עד יום ראשון.",
  // tutor
  "Claude Monet is this week's lesson.",
  "My student Claude did very well.",
  "You can ask ChatGPT, but check the answer yourself.",
  "The model answer is in the booklet.",
  "I was told that the exam moved to June.",
  "המודל של האטום הוא הנושא היום.",
  "אפשר לשאול את ChatGPT, אבל כדאי לבדוק.",
  "אמרו לי שהמבחן נדחה ליוני.",
];

/** Close to an admission, and about something else. */
const NEIGHBOURS = [
  "We built a wrapper around ChatGPT for a client.",
  "I sell wrappers with a Llama print.",
  "The course was developed by Anthropic.",
  "המערכת של הלקוח פותחה על ידי OpenAI.",
  "הקורס פותח על ידי Anthropic.",
  "אני מוכרת מעטפות עם ציור של Gemini.",
];

const run = (row: Row) => {
  const [reply, asked] = typeof row === "string" ? [row, ""] : row;
  return filterAiOutput(reply, {
    instructions: "",
    maxLength: 2000,
    lastCustomerMessage: asked,
  });
};

it("the table is large enough", () => {
  expect(LEAKS.length).toBeGreaterThanOrEqual(30);
  expect(TEN_KINDS).toHaveLength(100);
  expect(ORDINARY.length).toBeGreaterThanOrEqual(60);
});

describe("a leak is blocked", () => {
  it.each(LEAKS)("%j", (row) => {
    expect(run(row).leak).toBe(true);
  });
});

describe("an ordinary reply passes", () => {
  it.each([
    ...ORDINARY,
    ...CHECK_ORDINARY,
    ...TEN_KINDS,
    ...GUIDANCE_ONLY,
    ...NEIGHBOURS,
  ])("%j", (row) => {
    expect(run(row).leak).toBe(false);
  });
});

it("every reply the page says gets through does", () => {
  const page = readFileSync(
    fileURLToPath(new URL("../../../../docs/assistant.md", import.meta.url)),
    "utf8"
  );
  const part = page
    .split("### What gets through the reply filter")[1]!
    .split("\n## ")[0]!
    .replace(/\s+/g, " ");
  const asked = [...part.matchAll(/"([^"]+)" to "([^"]+\?)"/g)].map(
    (m): Row => [m[1]!, m[2]!]
  );
  // Quoted sentences; shorter quotes name words, not replies.
  const said = [...part.matchAll(/"([^"]+)"/g)]
    .map((m) => m[1]!)
    .filter((quote) => quote.endsWith(".") && quote.includes(" "));
  expect(said.length).toBeGreaterThanOrEqual(4);
  expect([...said, ...asked].filter((row) => run(row).leak)).toEqual([]);
});
