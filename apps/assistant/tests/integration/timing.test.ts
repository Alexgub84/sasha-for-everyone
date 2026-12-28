/**
 * No expression that reads a customer's text, a reply or a settings value may
 * stall the process on hostile input.
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { parseBusinessConfig, shortNameSchema } from "@sasha/business-config";
import { filterAiOutput } from "../../src/conversation/filter-ai-output.js";
import { sanitizeAndWrapUserMessage } from "../../src/conversation/sanitize-user-input.js";
import { findForbiddenTerms } from "../../src/conversation/forbidden-terms.js";
import { quoted } from "../../src/utils/escape.js";
import { detectLang } from "../../src/utils/lang-detect.js";
import type { ICountedAiClient } from "../../src/services/ai-call-log.js";
import { createFakeAiClient } from "../../src/services/ai/fake.js";
import * as phone from "../../src/utils/phone.js";

const SEEDS = [
  "9",
  "a",
  " ",
  ".",
  "!",
  "<",
  "</",
  "< ",
  ">",
  '"',
  "'",
  '"a ',
  "*",
  "**a",
  "**a ",
  "[",
  "(",
  "&lt;",
  "א",
  "אני ",
  "אני של ",
  "על ",
  "i am ",
  "i am a ",
  "yes ",
  "are you ",
  "את ",
  "user",
  "user ",
  "<data ",
  "<data a>",
  '<data field="operator">',
  "d ",
  "a1 .א<*",
  "#",
  "- ",
  "language model from ",
  "claude ",
  "\n",
  "\u00ad",
];
const HOSTILE = SEEDS.map(
  (s) => s.repeat(Math.ceil(20_000 / s.length)).slice(0, 20_000) + "\u0001x"
);
const yaml = readFileSync(
  fileURLToPath(
    new URL("../../../../examples/garden-care.yaml", import.meta.url)
  ),
  "utf8"
);
const reply = (text: string, asked: string): unknown =>
  filterAiOutput(text, {
    instructions: "",
    maxLength: 4000,
    lastCustomerMessage: asked,
  });

const READERS: [string, (text: string) => unknown][] = [
  ["a reply", (t) => reply(t, "hi")],
  ["a reply to a question", (t) => reply(t, "what model are you?")],
  ["the question", (t) => reply("Claude", t)],
  [
    "instructions",
    (t) => filterAiOutput("hi", { instructions: t, maxLength: 9 }),
  ],
  [
    "a customer's message",
    (t) => sanitizeAndWrapUserMessage(t, { maxLength: 4000 }),
  ],
  ["forbidden words", (t) => findForbiddenTerms(t, "owner")],
  ["a quoted value", (t) => quoted(t)],
  [
    "the language",
    (t) =>
      detectLang(t, createFakeAiClient() as unknown as ICountedAiClient, {
        sessionKey: "s",
        conversationId: "c",
        chatId: "c1",
      }),
  ],
  ["a name", (t) => shortNameSchema.safeParse(t)],
  [
    "a phone in the settings",
    (t) => {
      try {
        parseBusinessConfig(
          yaml.replace('"972500000001"', JSON.stringify(t)),
          "x"
        );
      } catch {
        // refused, as it should be
      }
    },
  ],
  ...Object.entries(phone)
    .filter(([, f]) => typeof f === "function")
    .map(([name, f]): [string, (t: string) => unknown] => [
      name,
      f as (t: string) => unknown,
    ]),
];

/**
 * The fastest of several runs: a busy machine slows one run, a slow expression
 * slows every one. Stops at the first run inside the limit.
 */
function best(run: () => unknown, limit: number): number {
  let fastest = Infinity;
  for (let i = 0; i < 5 && fastest > limit; i += 1) {
    const started = performance.now();
    run();
    fastest = Math.min(fastest, performance.now() - started);
  }
  return fastest;
}

it("the bare-yes freeze is gone", () => {
  const run = () => reply("9".repeat(24) + " x", "what model are you?");
  expect(best(run, 50)).toBeLessThan(50);
}, 200_000);

it("bold that never closes does not stall", () => {
  const text = "**a ".repeat(30_000);
  expect(best(() => reply(text, "hi"), 200)).toBeLessThan(200);
}, 200_000);

it.each(READERS)(
  "reads hostile %s quickly",
  (_name, read) => {
    const slow: string[] = [];
    for (const [i, text] of HOSTILE.entries()) {
      // A settings file is parsed whole, which is not one expression's time.
      const limit = _name === "a phone in the settings" ? 500 : 50;
      const input =
        _name === "a reply to a question" && i === 0
          ? "9".repeat(24) + " x"
          : text;
      if (best(() => read(input), limit) > limit) slow.push(SEEDS[i]!);
    }
    expect(slow).toEqual([]);
  },
  200_000
);
