/**
 * docs/instructions.md is how a person reads what she is told. It is made from
 * the catalogue, so a changed text without a new page fails here.
 */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { instructionsPage, PAGE } from "../scripts/instructions-page.js";
import { catalogue } from "../src/conversation/catalogue.js";
import { ALL_MODULES } from "../src/modules/index.js";

const rows = catalogue(ALL_MODULES);
const page = instructionsPage(rows);

/** The words a reader sees in each text block. */
const blocks = [...page.matchAll(/<div dir="(ltr|rtl)">\n([^]*?)<\/div>/g)].map(
  ([, dir, html]) => ({
    dir,
    html: html!,
    text: html!
      .replace(/<br>\n/g, "\n")
      .replace(/<\/?span[^>]*>/g, "")
      .replace(/&nbsp;/g, " ")
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&amp;/g, "&"),
  })
);

describe("the instructions page", () => {
  it("is the one in the repository", () => {
    // A Windows checkout may hold CRLF line ends.
    const written = readFileSync(PAGE, "utf8").replace(/\r\n/g, "\n");
    expect(
      written === page,
      "docs/instructions.md differs from the texts in the code. Run: npm run docs:instructions"
    ).toBe(true);
  });

  it("lists every text of the catalogue once", () => {
    const keys = [...new Set(rows.map((r) => r.key))];
    const listed = [...page.matchAll(/^- Key: `(.+)`$/gm)].map((m) => m[1]);
    expect([...listed].sort()).toEqual(keys.sort());
    expect(page.match(/^### /gm)).toHaveLength(keys.length);
  });

  it("shows every word, Hebrew right to left", () => {
    for (const { key, lang, body } of rows) {
      if (/\{(self|op):/.test(body)) continue;
      const dir = lang === "he" ? "rtl" : "ltr";
      expect(
        blocks.some((b) => b.dir === dir && b.text === body),
        `${key} ${lang}`
      ).toBe(true);
    }
    expect(page).not.toMatch(/\{(self|op):/);
  });

  it("keeps a text's markdown and tags from becoming the page's", () => {
    expect(blocks.length).toBeGreaterThan(0);
    for (const { html } of blocks) {
      // A blank line would end the HTML block and start markdown again.
      expect(html).not.toMatch(/^\s*$/m);
      expect(html.replace(/<br>|<\/?span[^>]*>/g, "")).not.toContain("<");
    }
  });
});
