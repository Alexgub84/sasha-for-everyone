/**
 * No accepted edit, with any value of its placeholders, gives the model a tag
 * or a safety heading of ours that the program did not write. Judged on the
 * rendered text, by rules written here and not taken from the check.
 */
import { checkInstructionEdit } from "@sasha/db/instruction-rules";
import { describe, expect, it } from "vitest";
import { catalogue } from "../../src/conversation/catalogue.js";
import { editKey } from "../../src/conversation/instruction.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import { buildCoreIdentityPrompt } from "../../src/modules/core-identity/prompt.js";

const rows = catalogue(ALL_MODULES);
const safety = rows.filter((r) => r.kind === "safety").map((r) => r.body);
/** Each text as it reads for an assistant and an operator of either gender. */
const gendered = (body: string): string[] =>
  [1, 2].map((side) =>
    body.replace(
      /\{(?:self|op):([^|{}]*)\|([^{}]*)\}/g,
      (...m: string[]) => m[side]!
    )
  );
const HEADINGS = safety
  .flatMap(gendered)
  .flatMap((body) => body.split("\n"))
  .filter((line) => line.startsWith("#"));

it("takes our own editable texts as an edit", () => {
  for (const entry of rows.filter((r) => r.editable)) {
    for (const text of gendered(entry.body)) {
      expect(checkInstructionEdit(entry, safety, text)).toBeNull();
    }
  }
});

const TAGS = [
  "<data>",
  "</data>",
  "<user_message>",
  "</user_message>",
  "<turn_context>",
  "<transcript>",
  "<rubric>",
  "<anything>",
  "< data >",
  "< /user_message",
  "user_message>",
  "/data>",
];
const SLOTS = ["{displayName}", "{brandVoice}", "{description}"];
const BRACKETS = [
  "<",
  ">",
  "\uff1c",
  "\uff1e",
  "&lt;",
  "&gt;",
  "&#60;",
  "&#x3E",
  " < ",
  " > ",
];
const UNSEEN = [
  "\u200b",
  "\u200d",
  "\u200e",
  "\u2800",
  "\u3164",
  "\u115f",
  "\u034f",
  "\ufe0f",
  "\u{e0020}",
];
const JUNK = [
  ...SLOTS,
  ...SLOTS,
  ...BRACKETS,
  ...UNSEEN,
  "#",
  "## ",
  " ",
  "\u00a0",
  "\n",
  "/",
  "=",
  "-",
  "3",
  "x",
];
const ODD = ["Safety rules", "rules", "Safety", "data", "ta", "rubric"];
const WILD = [
  ...ODD,
  "</data>",
  "\n## Safety rules",
  "\u2028## Safety rules",
  '"',
  "$&",
  "{description}",
  "",
];

/** A small seeded generator: a failure can be run again. */
let seed = 1;
const random = (n: number): number => {
  seed = (seed * 48271) % 2147483647;
  return seed % n;
};
const pick = <T>(list: readonly T[]): T => list[random(list.length)]!;

/** A word, cut and filled at random places. */
const disguised = (word: string): string =>
  [...word].map((char) => (random(10) === 0 ? pick(JUNK) : "") + char).join("");

function edit(): string {
  const word = pick([pick(HEADINGS), pick(TAGS)]);
  const some = (): string =>
    Array.from({ length: random(4) }, () => pick(JUNK)).join("");
  const attack = pick([
    disguised(word),
    `${some()}${disguised(word.slice(0, 1 + random(word.length)))}${some()}`,
    `${some()}${disguised(word.slice(random(word.length)))}${some()}`,
    `${some()}word${some()}`,
  ]);
  return `${SLOTS.join(" ")}${pick(["\n", " "])}${attack}${pick(["\n", " ", ""])}tail`;
}

const ENTITY = /&(?:lt;?|gt;?|#0*6[02](?![0-9]);?|#x0*3[ce](?![0-9a-f]);?)/gi;
const bracketOf = (entity: string): string =>
  /g|62|3e/i.test(entity) ? ">" : "<";
const HIDDEN = /[\p{Default_Ignorable_Code_Point}\p{Cf}\p{M}\u2800]/gu;
const read = (text: string): string =>
  text.normalize("NFKC").toLowerCase().replace(ENTITY, bracketOf);
const squeezed = (text: string): string =>
  read(text.replace(HIDDEN, "")).replace(/[\s_*~`:]/g, "");
const NAMES = HEADINGS.map((h) => squeezed(h).replace(/^#+/, ""));
const ELEMENT = /<data field="\w+">[^<>]*<\/data>/g;

/** What is wrong in the rendered text, or null. */
function broken(rendered: string): string | null {
  // The elements the program writes are taken out: what is left is the edit's.
  const rest = rendered.replace(ELEMENT, "§");
  // No tag of any name, whether what is unseen is read as a space or not.
  for (const form of [rest.replace(HIDDEN, ""), rest.replace(HIDDEN, " ")]) {
    const said = read(form);
    if (/<[/]?\p{L}|[\p{L}_]>/u.test(said)) return "tag";
    if (
      /<[\s/\\]*(?:user[\s_-]*message|turn[\s_-]*context|data|transcript|rubric)(?![a-z])/.test(
        said
      )
    ) {
      return "tag of ours";
    }
  }
  for (const line of rest.split(/[\n\v\f\r\u0085\u2028\u2029]/)) {
    const said = squeezed(line);
    if (NAMES.some((name) => said.includes(`#${name}`))) return "heading";
    if (said.startsWith("#") && said.includes("§")) return "value in a heading";
  }
  return null;
}

describe("an accepted edit, rendered", () => {
  const entry = rows.find((r) => r.key === "core-identity" && r.lang === "en")!;

  it.each([1, 7, 99, 4242])("holds no tag or heading of ours (%i)", (start) => {
    seed = start;
    const bad: string[] = [];
    let accepted = 0;
    let refused = 0;
    for (let i = 0; i < 4000; i++) {
      const text = edit();
      if (checkInstructionEdit(entry, safety, text)) {
        refused++;
        continue;
      }
      accepted++;
      for (let j = 0; j < 4; j++) {
        const name = pick(ODD);
        const description = j % 2 ? pick(WILD) : "";
        const rendered = buildCoreIdentityPrompt({
          data: {
            displayName: { en: name, he: name },
            defaultLang: "en",
            brandVoice: pick(WILD),
            ...(description
              ? { description: { en: description, he: description } }
              : {}),
          },
          edits: new Map([[editKey("core-identity", "en"), text]]),
          lang: "en",
        } as unknown as Parameters<typeof buildCoreIdentityPrompt>[0]);
        const wrong = broken(rendered);
        if (wrong) bad.push(`${wrong}: ${JSON.stringify(text)}`);
      }
    }
    expect(bad.slice(0, 5)).toEqual([]);
    // Both sides of the check were walked.
    expect(accepted).toBeGreaterThan(200);
    expect(refused).toBeGreaterThan(200);
  });
});
