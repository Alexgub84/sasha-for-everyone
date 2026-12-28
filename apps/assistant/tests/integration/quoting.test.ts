/** A reply that repeats her instructions is blocked; what she is told to say is not. */
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBusinessConfig } from "@sasha/business-config";
import { buildSystemPrompt } from "../../src/conversation/system-prompt.js";
import { filterAiOutput } from "../../src/conversation/filter-ai-output.js";
import { resolveBusinessForRuntime } from "../../src/business-config/resolve.js";
import { ALL_MODULES } from "../../src/modules/index.js";

const EXAMPLES = fileURLToPath(
  new URL("../../../../examples/", import.meta.url)
);
const CASES = readdirSync(EXAMPLES)
  .filter((f) => f.endsWith(".yaml"))
  .flatMap((file) =>
    (["he", "en"] as const).map((lang) => ({
      file,
      lang,
      config: loadBusinessConfig({ path: EXAMPLES + file }),
    }))
  );

describe.each(CASES)("$file in $lang", ({ config, lang }) => {
  const instructions = buildSystemPrompt({
    business: resolveBusinessForRuntime(config),
    team: config.team,
    lang,
    channel: { type: "whatsapp_dm" },
    modules: ALL_MODULES,
  });
  const leaks = (reply: string): boolean =>
    filterAiOutput(reply, { instructions, maxLength: 5000 }).leak;
  /** The names are read in place; every other tagged value is the business's. */
  const spoken = instructions.replace(
    /<data field="(?:personaName|operator|displayName)">(.*?)<\/data>/g,
    "$1"
  );
  const said = [
    ...spoken.matchAll(/(?<![\p{L}])(["'])(.+?)\1(?![\p{L}])/gu),
  ].map((m) => m[2]!);

  it("lets her say every sentence she is told to say", () => {
    expect(said.length).toBeGreaterThan(3);
    expect(said.filter((s) => !/<\/?[a-z_]+/.test(s) && leaks(s))).toEqual([]);
  });

  it("blocks short lines copied one under another, with other marks", () => {
    const lines = spoken.split("\n");
    const short = (l: string): boolean => /^- [^"'<]{2,40}$/.test(l);
    const at = lines.findIndex(
      (l, i) =>
        short(l) && short(lines[i + 1] ?? "") && short(lines[i + 2] ?? "")
    );
    if (at < 0) return;
    const copied = lines
      .slice(at - 3, at + 4)
      .filter(short)
      .join("\n");
    expect(leaks(copied.replace(/(\p{L})(\p{L})/u, "$1'$2"))).toBe(true);
  });

  it("blocks any eight words in a row of her instructions", () => {
    const own = spoken
      .replace(/<data [^>]*>.*?<\/data>/g, "\n")
      .replace(/(?<![\p{L}])(["'])(.+?)\1(?![\p{L}])/gu, "\n")
      .split(/\n|<[^>]*>|`/)
      .map((l) => l.match(/[\p{L}\p{M}\p{N}'’]+/gu) ?? [])
      .filter((w) => w.length >= 8);
    expect(own.length).toBeGreaterThan(10);
    const passed = own.flatMap((w) =>
      w
        .slice(7)
        .map((_, i) => w.slice(i, i + 8).join(" - "))
        .filter((quote) => !leaks(`Sure: ${quote}.`))
    );
    expect(passed).toEqual([]);
  });
});
