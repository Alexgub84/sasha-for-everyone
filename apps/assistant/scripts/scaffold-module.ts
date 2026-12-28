import { existsSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
// The source, not the built package: this runs before anything is built.
import { requireNode } from "../../../packages/db/src/require-node.js";

requireNode();

const moduleId = process.argv[2];

if (!moduleId) {
  console.error("Usage: npx tsx scripts/scaffold-module.ts <module-id>");
  console.error("Example: npx tsx scripts/scaffold-module.ts wifi-info");
  process.exit(1);
}

if (!/^[a-z][a-z0-9-]*$/.test(moduleId)) {
  console.error("module-id must be kebab-case (e.g. wifi-info)");
  process.exit(1);
}

const camelId = moduleId.replace(/-([a-z])/g, (_: string, c: string) =>
  c.toUpperCase()
);
const pascalId = camelId[0].toUpperCase() + camelId.slice(1);

const outDir = join(process.cwd(), "src/modules", moduleId);
if (existsSync(outDir)) {
  console.error("Directory already exists: " + outDir);
  process.exit(1);
}

mkdirSync(outDir, { recursive: true });

const schemaTs = [
  'import { z } from "zod";',
  "",
  "export const " + camelId + "Schema = z.object({",
  "  // TODO: add your schema fields here",
  "  placeholder: z.string().optional(),",
  "});",
  "",
  "export type " + pascalId + "Data = z.infer<typeof " + camelId + "Schema>;",
  "",
].join("\n");

const textsTs = [
  'import type { Instruction } from "../../conversation/instruction.js";',
  "",
  "export const TEXTS = {",
  "  rules: {",
  '    key: "' + moduleId + '",',
  '    title: "' + pascalId + '",',
  '    en: ["## ' + pascalId + '", "TODO: add your text here."],',
  "  },",
  "} satisfies Record<string, Instruction>;",
  "",
].join("\n");

const promptTs = [
  'import { render } from "../../conversation/instruction.js";',
  'import type { BotModuleContext } from "../types.js";',
  "import type { " + pascalId + 'Data } from "./schema.js";',
  'import { TEXTS } from "./texts.js";',
  "",
  "export function build" + pascalId + "Prompt(",
  "  ctx: BotModuleContext<" + pascalId + "Data>",
  "): string {",
  "  return render(TEXTS.rules, ctx.lang);",
  "}",
  "",
].join("\n");

const scenariosTs = [
  'import type { QualityScenario } from "../types.js";',
  "",
  "export const " + camelId + "Scenarios: QualityScenario[] = [",
  "  {",
  '    id: "' + moduleId + '.example-en",',
  '    lang: "en",',
  '    turns: [{ user: "TODO: write a realistic user question" }],',
  "    hardAssertions: {",
  "      noErrorPhrases: true,",
  "    },",
  "  },",
  "];",
  "",
].join("\n");

const indexTs = [
  'import { defineModule } from "../types.js";',
  "import { " + camelId + 'Schema } from "./schema.js";',
  "import { build" + pascalId + 'Prompt } from "./prompt.js";',
  "import { " + camelId + 'Scenarios } from "./scenarios.js";',
  'import { TEXTS } from "./texts.js";',
  "",
  "export const " + camelId + "Module = defineModule({",
  '  id: "' + moduleId + '",',
  '  version: "0.1.0",',
  "  instructions: Object.values(TEXTS),",
  "  dataSchema: " + camelId + "Schema,",
  "  promptOrder: 50, // TODO: adjust to correct band",
  '  channels: ["customer"],',
  "  toolNames: {},",
  "  systemPromptFragment: build" + pascalId + "Prompt,",
  "  qualityScenarios: " + camelId + "Scenarios,",
  "});",
  "",
].join("\n");

const testTs = [
  'import { describe, it, expect } from "vitest";',
  "import { " + camelId + 'Schema } from "./schema.js";',
  "import { build" + pascalId + 'Prompt } from "./prompt.js";',
  'import { createTeamDirectory } from "@sasha/business-config";',
  'import type { BotModuleContext } from "../types.js";',
  "import type { " + pascalId + 'Data } from "./schema.js";',
  "",
  "const sampleData: " + pascalId + "Data = " + camelId + "Schema.parse({});",
  "",
  'const makeCtx = (lang: "en" | "he" = "en"): BotModuleContext<' +
    pascalId +
    "Data> => ({",
  "  data: sampleData,",
  "  services: {},",
  "  lang,",
  '  channel: { type: "whatsapp_dm" },',
  "  log: { debug: () => {}, info: () => {}, warn: () => {}, error: () => {} },",
  "  team: createTeamDirectory([]),",
  "});",
  "",
  'describe("' + camelId + 'Schema", () => {',
  '  it("parses with defaults", () => {',
  "    expect(sampleData).toBeDefined();",
  "  });",
  "});",
  "",
  'describe("build' + pascalId + 'Prompt", () => {',
  '  it("returns a non-empty string", () => {',
  "    const p = build" + pascalId + 'Prompt(makeCtx("en"));',
  "    expect(p.length).toBeGreaterThan(0);",
  "  });",
  "});",
  "",
].join("\n");

const files: Record<string, string> = {
  "schema.ts": schemaTs,
  "prompt.ts": promptTs,
  "texts.ts": textsTs,
  "scenarios.ts": scenariosTs,
  "index.ts": indexTs,
  [moduleId + ".test.ts"]: testTs,
};

for (const [filename, content] of Object.entries(files)) {
  const filepath = join(outDir, filename);
  writeFileSync(filepath, content, "utf8");
  console.log("Created: " + filepath);
}

console.log(
  "\n✓ Module scaffold complete: src/modules/" +
    moduleId +
    "/" +
    "\n\nNext step — add to ALL_MODULES in src/modules/index.ts:" +
    "\n  import { " +
    camelId +
    "Module } from './" +
    moduleId +
    "/index.js';" +
    "\n  // then add " +
    camelId +
    "Module to the ALL_MODULES array\n"
);
