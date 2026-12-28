/**
 * Writes docs/instructions.md from the catalogue: every text, for a person who
 * does not read code. Run: npm run docs:instructions
 */
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { requireNode } from "@sasha/db/require-node";
import type { InstructionDefault } from "@sasha/db/instruction-defaults";
import { catalogue } from "../src/conversation/catalogue.js";
import { render, type Genders } from "../src/conversation/instruction.js";
import { ALL_MODULES } from "../src/modules/index.js";

export const PAGE = fileURLToPath(
  new URL("../../../docs/instructions.md", import.meta.url)
);

/** A new module needs its line here, or the page is not written. */
const MODULES: Record<string, [title: string, purpose: string]> = {
  "safety-rails": [
    "Safety rules",
    "What she must never do, read before everything else.",
  ],
  "core-identity": [
    "The business",
    "Which business she answers for and how it sounds.",
  ],
  "persona-identity": [
    "Who she is",
    "Her name, who she works for and what she says when asked who she is.",
  ],
  "persona-rules": [
    "How she writes",
    "The language, tone, length and style of her messages.",
  ],
  "customer-memory": [
    "Returning customers",
    "What she is told about a person who has written before or signed up to an event.",
  ],
  "owner-request": [
    "Passing a request to the business",
    "How she passes a customer's request on, and what she may say about it.",
  ],
  "stop-request": [
    "Asking to stop messages",
    "How she records that a person no longer wants messages.",
  ],
  "session-close": [
    "Ending a conversation",
    "When and how she treats a conversation as over.",
  ],
  base: [
    "Texts that belong to no module",
    "Headings, short lines added to a message and the reply sent when she cannot answer.",
  ],
};

/**
 * What each `{name}` stands for. A `key:name` line is for the one text where the
 * name means something else.
 */
const PLACEHOLDERS: Record<string, string> = {
  brandVoice: "how the business likes to sound, from its settings",
  customerEmail: "the customer's saved e-mail address",
  customerName: "the customer's saved name",
  date: "the date of the event",
  description:
    "the business's description of itself, or nothing when there is none",
  "core-identity.about:description": "the business's description of itself",
  displayName: "the name of the business",
  goal: "what the business wants the conversation brought back to",
  hits: "the rules the previous reply broke",
  langName: "the name of the conversation's language",
  language: "the name of the language to answer in",
  name: "the assistant's name",
  "customer-memory.event:name": "the name of the event",
  names: "the names of the values meant",
  next: "what happens next, as the business wrote it",
  operator: "the name of the person she works for",
  place: "the name of the business",
  role: "what the person she works for does",
  who: "the sentence that says who she is (one of the two introductions below)",
  work: "where that person's work can be seen, as the business wrote it",
};

function known<T>(table: Record<string, T>, name: string): T {
  const found = table[name];
  if (found === undefined) {
    throw new Error(`scripts/instructions-page.ts has no line for "${name}"`);
  }
  return found;
}

/** The words for each gender, only where they differ. */
function forms(row: InstructionDefault): [label: string, words: string][] {
  const self = /\{self:/.test(row.body);
  const op = /\{op:/.test(row.body);
  const slots = Object.fromEntries(
    row.placeholders.map((n) => [n, `{${n}}`] as const)
  );
  const as = (gender: Genders): string =>
    render(
      { key: row.key, title: row.title, [row.lang]: row.body },
      row.lang as "en" | "he",
      slots,
      gender
    );
  // The first is what she is given when nothing is set.
  const first = as({ self: "feminine", op: "masculine" });
  const second = as({ self: "masculine", op: "feminine" });
  if (first === second) return [["", first]];
  const labels =
    self && op
      ? [
          "the assistant a woman, the person she works for a man",
          "the assistant a man, the person she works for a woman",
        ]
      : self
        ? ["the assistant a woman", "the assistant a man"]
        : [
            "the person she works for a man",
            "the person she works for a woman",
          ];
  return [
    [labels[0]!, first],
    [labels[1]!, second],
  ];
}

/**
 * Inside an HTML block markdown is not read, so a text's own "##" and lists
 * stay words. Tags and placeholders are kept left to right, also in Hebrew.
 * No `<p>`: GitHub gives one a direction of its own.
 */
function block(dir: "ltr" | "rtl", words: string): string {
  const html = words
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(
      /&lt;\/?\w.*?&gt;(?:\.\.\.&lt;\/\w+&gt;)?|\{\w+\}/g,
      '<span dir="ltr">$&</span>'
    )
    .split("\n")
    .map((line) => line.replace(/^ +/, (s) => "&nbsp;".repeat(s.length)))
    // An empty line is left as "<br>": a blank one would end the block.
    .join("<br>\n");
  return `<div dir="${dir}">\n${html}</div>`;
}

function text(rows: InstructionDefault[]): string[] {
  const { key, title, kind, editable } = rows[0]!;
  const names = [...new Set(rows.flatMap((r) => r.placeholders))];
  const out = [
    `### ${title}`,
    "",
    `- Key: \`${key}\``,
    `- ${kind === "safety" ? "Safety text" : "Ordinary text"}`,
    `- A business may use its own version: ${editable && kind !== "safety" ? "yes" : "no"}`,
    ...names.map(
      (n) =>
        `- \`{${n}}\`: ${PLACEHOLDERS[`${key}:${n}`] ?? known(PLACEHOLDERS, n)}`
    ),
    "",
  ];
  for (const lang of ["en", "he"] as const) {
    const row = rows.find((r) => r.lang === lang);
    if (!row) continue;
    const name = lang === "en" ? "English" : "Hebrew";
    for (const [label, words] of forms(row)) {
      out.push(
        `**${name}${label && `, ${label}`}**`,
        "",
        block(lang === "en" ? "ltr" : "rtl", words),
        ""
      );
    }
  }
  if (rows.length === 1) {
    const [has, missing] =
      rows[0]!.lang === "en" ? ["English", "Hebrew"] : ["Hebrew", "English"];
    out.push(
      `There is no ${missing} version: the ${has} one is used for ${missing} conversations too.`,
      ""
    );
  }
  return out;
}

function head(rows: InstructionDefault[]): string[] {
  const own = new Set(
    rows.filter((r) => r.editable && r.kind !== "safety").map((r) => r.key)
  );
  const pkg = JSON.parse(
    readFileSync(new URL("../../../package.json", import.meta.url), "utf8")
  ) as { repository: { url: string } };
  const repository = pkg.repository.url.replace(/^git\+|\.git$/g, "");
  return [
    "<!-- Made by `npm run docs:instructions`. Do not edit by hand. -->",
    "",
    "# What the assistant is told",
    "",
    "This page holds what the program tells the AI model, and the reply it sends by itself when it cannot answer (`fallback-reply`). The other fixed messages it sends, such as the answer to a picture or to a wish to stop, are not on this page yet: they are in [messages.ts](../apps/assistant/src/messages.ts).",
    "",
    `These are the program's own texts, and the code is their source. A running copy may use its own version of ${own.size} of them (${[...own].map((k) => `\`${k}\``).join(", ")}), kept in its own database. A business switches some abilities on or off, so not every text is used by every business.`,
    "",
    "The model can fail to follow these words. Some rules are also enforced by code and do not depend on them: see [What the assistant is told, and what the code checks](assistant.md).",
    "",
    `**Can you say it better?** [Suggest a better instruction](${repository}/issues/new?template=instruction.yml). No code is needed.`,
    "",
    "A word in braces, like `{operator}`, is filled in by the program.",
    "",
  ];
}

export function instructionsPage(all: InstructionDefault[]): string {
  const rows = [...all].sort((a, b) => a.position - b.position);
  const out = head(rows);
  for (const module of new Set(rows.map((r) => r.module))) {
    const [title, purpose] = known(MODULES, module);
    out.push(`## ${title}`, "", purpose, "");
    const mine = rows.filter((r) => r.module === module);
    for (const key of new Set(mine.map((r) => r.key))) {
      out.push(...text(mine.filter((r) => r.key === key)));
    }
  }
  return out.join("\n");
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  requireNode();
  writeFileSync(PAGE, instructionsPage(catalogue(ALL_MODULES)));
}
