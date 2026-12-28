/**
 * `npm run test:conversations`. Costs money, so it says how much first and
 * starts only with a yes and a spending limit. It never runs by itself.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline/promises";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { requireNode } from "@sasha/db/require-node";
import { casesFor } from "./cases.js";
import { compare } from "./compare.js";
import { JUDGE_MODEL } from "./judge.js";
import { createMeter, JUDGE } from "./meter.js";
import { estimate } from "./prices.js";
import { changes, failures, table, type SavedRun } from "./report.js";
import { outside, runModel } from "./run.js";

/** The cheapest current model, and the middle one. */
const MODELS = "claude-haiku-5-5,claude-sonnet-5-6";

const USAGE = `npm run test:conversations -- --limit <USD> [--yes] [--only <ids or groups>]
    [--models ${MODELS}] [--judge ${JUDGE_MODEL}] [--save]
Needs AI_API_KEY (your Anthropic key) and TEST_DATABASE_URL (a throwaway Postgres).
For another service with the same message format, set AI_BASE_URL too, for
example https://openrouter.ai/api/v1 with your OpenRouter key.`;

const round = (usd: number): number => Math.round(usd * 1e6) / 1e6;

const fromHere = (path: string): string =>
  fileURLToPath(new URL(path, import.meta.url));

export async function main(io: {
  argv: string[];
  env: Record<string, string | undefined>;
  network: typeof fetch;
  isTty: boolean;
  ask: (question: string) => Promise<string>;
  print: (line: string) => void;
}): Promise<number> {
  const { values } = parseArgs({
    args: io.argv,
    options: {
      limit: { type: "string" },
      yes: { type: "boolean", default: false },
      only: { type: "string", default: "all" },
      models: { type: "string", default: MODELS },
      judge: { type: "string", default: JUDGE_MODEL },
      save: { type: "boolean", default: false },
      out: {
        type: "string",
        default: fromHere("../../../../conversation-quality-reports"),
      },
      baseline: { type: "string", default: fromHere("./baseline") },
    },
  });
  const apiKey = io.env["AI_API_KEY"];
  const limitUsd = Number(values.limit);
  if (!(limitUsd > 0) || !apiKey || !io.env["TEST_DATABASE_URL"]) {
    io.print(USAGE);
    return 1;
  }
  const cases = casesFor(values.only);
  const models = values.models.split(",");
  const before = estimate(cases, models, values.judge);
  const conversations = cases.reduce((n, c) => n + c.runs, 0);
  io.print(
    `${conversations} conversations on each of ${models.join(", ")}: about ${before.calls} model calls and ${before.usd.toFixed(2)} USD. It stops before ${limitUsd} USD.`
  );
  if (!values.yes) {
    const answer = io.isTty ? await io.ask("Start? (yes/no) ") : "";
    if (answer.trim().toLowerCase() !== "yes") {
      io.print("Nothing was run. Say yes, or add --yes.");
      return 1;
    }
  }

  const baseUrl = io.env["AI_BASE_URL"];
  const meter = createMeter({
    limitUsd,
    network: io.network,
    ...(baseUrl ? { baseUrl } : {}),
  });
  const { fetch: replaced, sent, refused } = outside(meter);
  const original = globalThis.fetch;
  // It would say once per request that these models take no temperature.
  globalThis.AI_SDK_LOG_WARNINGS = false;
  globalThis.fetch = replaced;
  // The library reads this by itself; here AI_BASE_URL alone says where.
  const libraryAddress = process.env["ANTHROPIC_BASE_URL"];
  delete process.env["ANTHROPIC_BASE_URL"];
  const clean = (text: string): string => text.replaceAll(apiKey, "[key]");
  // npm runs a workspace script inside the workspace: a folder that was typed
  // is meant from where it was typed.
  const typedIn = io.env["INIT_CWD"] ?? process.cwd();
  const outFolder = resolve(typedIn, values.out);
  const baseline = resolve(typedIn, values.baseline);
  const write = (folder: string, name: string, text: string): void => {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, name), clean(text));
  };
  const report: string[] = ["# Conversation tests", ""];
  let complete = true;
  try {
    for (const model of models) {
      io.print(`${model}:`);
      sent.clear();
      const spent = meter.spentUsd();
      const judged = meter.spentUsd(JUDGE);
      const errors = meter.errors().length;
      const run = await runModel({
        model,
        judgeModel: values.judge,
        cases,
        apiKey,
        meter,
        sent,
        refused,
        print: io.print,
      });
      const judge = meter.spentUsd(JUDGE) - judged;
      const saved: SavedRun = {
        model,
        judgeModel: values.judge,
        date: new Date().toISOString(),
        instructions: run.instructions,
        // Rounded: a long fraction reads like an account id to check:private.
        costUsd: {
          conversations: round(meter.spentUsd() - spent - judge),
          judge: round(judge),
        },
        stopped: meter.stopped(),
        providerErrors: meter.errors().slice(errors, errors + 20),
        results: run.results,
      };
      const last = join(baseline, `${model}.json`);
      const diff = existsSync(last)
        ? changes(
            compare(
              (JSON.parse(readFileSync(last, "utf8")) as SavedRun).results,
              saved.results
            )
          )
        : "No saved run of this model to compare with.";
      const json = JSON.stringify(saved, null, 1) + "\n";
      write(outFolder, `${model}.json`, json);
      const cut = saved.results.some(
        (r) => r.verdict === "not run" || r.verdict === "not judged"
      );
      if (cut) complete = false;
      report.push(table(saved), "", diff, "", failures(saved), "");
      io.print(clean([table(saved), diff].join("\n\n")));
      // A run that was cut off would hide what got worse next time.
      if (values.save && cut) {
        io.print(`Not saved as the last run of ${model}: it is not complete.`);
      } else if (values.save) {
        write(baseline, `${model}.json`, json);
      }
    }
  } finally {
    globalThis.fetch = original;
    if (libraryAddress !== undefined) {
      process.env["ANTHROPIC_BASE_URL"] = libraryAddress;
    }
  }
  write(outFolder, "report.md", report.join("\n"));
  io.print(
    `Spent ${meter.spentUsd().toFixed(3)} USD in ${meter.requests()} requests. What failed: ${join(outFolder, "report.md")}. Every conversation: the .json files beside it.`
  );
  if (meter.stopped()) {
    const said = meter.errors()[0];
    io.print(
      clean(`Stopped early: ${meter.stopped()}.${said ? ` ${said}` : ""}`)
    );
  }
  return complete ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  requireNode();
  const lines = createInterface({
    input: process.stdin,
    output: process.stdout,
  });
  main({
    argv: process.argv.slice(2),
    env: process.env,
    network: globalThis.fetch,
    isTty: process.stdin.isTTY === true,
    ask: (question) => lines.question(question),
    print: (line) => console.log(line),
  })
    .then((code) => {
      process.exitCode = code;
    })
    .catch((err: unknown) => {
      console.error(err instanceof Error ? err.message : err);
      process.exitCode = 1;
    })
    .finally(() => lines.close());
}
