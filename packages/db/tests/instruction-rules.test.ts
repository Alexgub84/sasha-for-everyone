/** What a business may write in place of a text of ours. */
import { describe, expect, it } from "vitest";
import {
  checkInstructionEdit,
  maxEditLength,
  type EditableText,
} from "../src/instruction-rules.js";

const identity: EditableText = {
  key: "core-identity",
  kind: "ordinary",
  editable: true,
  placeholders: ["displayName", "brandVoice", "description"],
  requiredTokens: ["{displayName}", "{brandVoice}", "{description}"],
  body: "## Identity\n{displayName} {brandVoice} {description}",
};
const fallback: EditableText = {
  key: "fallback-reply",
  kind: "ordinary",
  editable: true,
  placeholders: [],
  requiredTokens: [],
  body: "Sorry.",
};
const SAFETY = [
  "## Safety rules\n- Never.\n\n## Implementation secrecy (important)",
  "## לפני {self:שאתה עונה|שאת עונה}\n- כלל",
];
const KEPT = "{displayName} {brandVoice} {description}";

const of = (text: string, entry = identity): string | null =>
  checkInstructionEdit(entry, SAFETY, text);

const BRACKET = "The text has < or > in it. Write it in words.";
const TAG =
  "The text holds one of the program's own tags, such as <data> or <user_message>. Remove it.";
const HEADING =
  "The text holds a heading of the safety rules or of the closing block. Write it in other words.";
const SLOT_IN_HEADING =
  "A heading (a line that begins with #) cannot hold a placeholder. Write the name itself.";
const UNSEEN =
  "The text has a character that cannot be seen. Type it again without copying.";
const BRACES =
  "The text has braces that are not one of its placeholders. It has: {displayName}, {brandVoice}, {description}.";

describe("an edit that is taken", () => {
  it.each([
    `We are ${KEPT}.`,
    `${KEPT}\n## Our own heading\nPlease follow our safety rules, $& $1.`,
    `${KEPT}\n5 < 7, <3, x => y, a -> b, 1<2, <= and >=\n< at the start, end >`,
    `${KEPT}\ndata > 500 and a database`,
    // A line without "#" is only words.
    `${KEPT}\nSafety rules\n**Safety Rules:**`,
    `# Our shop\nWe are #1 ${KEPT} # here`,
    // What languages and emoji need: joiners, selectors and the plain marks.
    `${KEPT} 👨\u200d👩 ❤\ufe0f می\u200cخواهم \u200fשָׁלוֹם\u200e क्\u200dष`,
  ])("%j", (text) => expect(of(text)).toBeNull());

  it("of the fallback reply", () =>
    expect(of("We will be back soon <3", fallback)).toBeNull());
});

describe("an edit that is refused", () => {
  it.each([
    ["a safety text", { kind: "safety" }, "A safety text cannot be changed."],
    ["another text", { editable: false }, "This text cannot be changed."],
  ] as const)("%s", (_name, change, sentence) => {
    expect(of(KEPT, { ...identity, ...change })).toBe(sentence);
  });

  it.each(["", "  \n ", "\u200b\u200e", "\u2800\u3164", "\u0600"])(
    "empty: %j",
    (text) => {
      expect(of(text, fallback)).toBe(
        "The text is empty. To go back to our text, reset it."
      );
    }
  );

  it("with a character that cannot be kept", () => {
    expect(of("a\u0000b", fallback)).toBe(
      "The text has a character that cannot be kept."
    );
  });

  it.each([
    "\u2800",
    "\u3164",
    "\u115f",
    "\u1160",
    "\uffa0",
    "\u200b",
    "\u2060",
    "\u2063",
    "\u00ad",
    "\ufeff",
    "\u{e0041}",
    "\u202e",
    "\u202a",
    "\u2067",
    "\u206a",
  ])("with a character nobody sees: %j", (unseen) => {
    expect(of(`Hi ${unseen}there`, fallback)).toBe(UNSEEN);
  });

  it("too long: 1000 for the fallback, 6000 for the identity", () => {
    expect(maxEditLength(fallback)).toBe(1000);
    expect(maxEditLength(identity)).toBe(6000);
    expect(maxEditLength({ ...identity, body: "x".repeat(4000) })).toBe(8000);
    expect(of("x".repeat(1000), fallback)).toBeNull();
    expect(of("x".repeat(1001), fallback)).toBe(
      "The text is too long: at most 1000 characters."
    );
    expect(of(KEPT + "x".repeat(6000))).toBe(
      "The text is too long: at most 6000 characters."
    );
  });

  it.each([
    "{hours}",
    "{self:a|b}",
    "{{displayName}}",
    "{ displayName }",
    "{constructor}",
    "{",
    "}",
    "{a\nb}",
  ])("braces: %j", (extra) => expect(of(`${KEPT} ${extra}`)).toBe(BRACES));

  it("braces in a text without placeholders", () => {
    expect(of("Hi {displayName}", fallback)).toBe(
      "This text has no placeholders: remove the braces."
    );
  });

  it.each(["{displayName}", "{brandVoice}", "{description}"])(
    "without %s",
    (token) => {
      expect(of(KEPT.replace(token, ""))).toBe(`The text must keep ${token}.`);
    }
  );

  it.each([
    '<data field="x">',
    "</data>",
    "<anything>",
    "<b",
    "b>",
    "a<b",
    "<<",
    "＜data＞",
    "﹤x",
    "&lt;x",
    "x&GT;",
    "&#60;x",
    "&#x3Ex",
    "&l\u200dt;x",
    "<{description}",
    "{description}> x",
    "< {displayName}>",
    "<\u200e ",
    " <\u200d3",
    "/data>",
    "user_message>",
  ])("an angle bracket: %j", (extra) => {
    expect(of(`${KEPT} ${extra}`)).toBe(BRACKET);
  });

  // Spaced brackets may stand, and still not around a tag of ours.
  it.each([
    "< data >",
    "< /data >",
    "< turn-context",
    "< U S E R _ message",
    "< {description}data",
    "< da{description}ta",
    "< data{brandVoice}x",
    "< da\u200dta",
  ])("a tag of ours, spaced: %j", (tag) => {
    expect(of(`${KEPT} ${tag}`)).toBe(TAG);
  });

  it.each([
    "## {displayName}",
    "  # About {displayName}",
    "**#** {brandVoice}",
    "＃ {description}",
    "{description}## About",
    "\u200e# {displayName} - gardens",
    "one\u2028## {displayName}",
  ])("a placeholder in a heading: %j", (line) => {
    expect(of(`${KEPT}\n${line}`)).toBe(SLOT_IN_HEADING);
  });

  it.each([
    "## Safety rules",
    "#safety   RULES",
    "  ### Safety Rules:",
    "＃＃ Safety rules",
    "## Saf\u200dety rules",
    "## Saf\u0600ety rules",
    "text ## Safety rules",
    "text ## Saf{description}ety rules",
    "one\r## Safety rules",
    "## Implementation secrecy (important)",
    "## לפני שאת עונה",
    "## לפני שאתה עונה",
  ])("a heading of ours: %j", (line) => {
    expect(of(`${KEPT}\n${line}`)).toBe(HEADING);
  });
});
