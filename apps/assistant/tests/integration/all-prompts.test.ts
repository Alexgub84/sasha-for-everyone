/**
 * The instructions she gets, built the way a start builds them, for every
 * example business and every language it serves. No model is called.
 */
import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBusinessConfig } from "@sasha/business-config";
import { buildSystemPrompt } from "../../src/conversation/system-prompt.js";
import { resolveBusinessForRuntime } from "../../src/business-config/resolve.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import { buildIntroduction } from "../../src/modules/persona-identity/prompt.js";

const EXAMPLES = fileURLToPath(
  new URL("../../../../examples/", import.meta.url)
);
const FILES = readdirSync(EXAMPLES).filter((f) => f.endsWith(".yaml"));
const CONFIGS = FILES.map((file) => ({
  file,
  config: loadBusinessConfig({ path: EXAMPLES + file }),
}));

/** Words that belong to one business and to no other. */
function ownWords(file: string): string[] {
  const { config } = CONFIGS.find((c) => c.file === file)!;
  return [
    config.displayName.en,
    config.displayName.he,
    ...[
      ...readFileSync(EXAMPLES + file, "utf8").matchAll(
        /\b(en|he): "([^"]{3,})"/g
      ),
    ].map((m) => m[2]!),
  ];
}

/** As whole words: a short name also sits inside ordinary ones. */
function wholeWords(words: string): RegExp {
  const literal = words.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(?<![\\p{L}])${literal}(?![\\p{L}])`, "u");
}

it("finds the four example businesses", () => {
  expect(FILES.sort()).toEqual([
    "dentist.yaml",
    "garden-care.yaml",
    "nail-salon.yaml",
    "required-only.yaml",
  ]);
});

describe.each(CONFIGS)("the instructions of $file", ({ file, config }) => {
  const business = resolveBusinessForRuntime(config);

  it.each(["he", "en"] as const)("in %s", (lang) => {
    const out = buildSystemPrompt({
      business,
      team: config.team,
      lang,
      channel: { type: "whatsapp_dm" },
      modules: ALL_MODULES,
    });

    expect(out).toContain(config.displayName[lang]);
    expect(out).not.toMatch(
      /undefined|\bnull\b|NaN|\[object|\$\{|=>|\bs\(["']/
    );
    const mine = ownWords(file);
    for (const other of FILES.filter((f) => f !== file)) {
      for (const word of ownWords(other)) {
        if (mine.some((w) => w.includes(word))) continue;
        expect(out).not.toMatch(wholeWords(word));
      }
    }
  });
});

/** What a new customer's first message also carries, for all to read. */
it("asks each business to introduce her, in both languages", async () => {
  const blocks = CONFIGS.flatMap(({ file, config }) =>
    (["he", "en"] as const).map(
      (lang) =>
        `# ${file} ${lang}\n${buildIntroduction(resolveBusinessForRuntime(config), lang)}`
    )
  );
  await expect(`${blocks.join("\n\n")}\n`).toMatchFileSnapshot(
    "./instructions/introductions.txt"
  );
});
