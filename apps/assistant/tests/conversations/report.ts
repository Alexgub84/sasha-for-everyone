/** A run in words: a table per model, then what went wrong, with the talk. */
import type { Comparison } from "./compare.js";
import type { CaseResult } from "./types.js";

export interface SavedRun {
  model: string;
  judgeModel: string;
  date: string;
  instructions: string;
  costUsd: { conversations: number; judge: number };
  stopped: "limit" | "refused" | null;
  providerErrors: string[];
  results: CaseResult[];
}

export function table(run: SavedRun): string {
  const groups = new Map<string, CaseResult[]>();
  for (const r of run.results) {
    const group =
      r.group === "stop" && !r.calledModel ? "stop, fixed wording" : r.group;
    groups.set(group, [...(groups.get(group) ?? []), r]);
  }
  const count = (list: CaseResult[], verdict: CaseResult["verdict"]) =>
    list.filter((r) => r.verdict === verdict).length;
  const row = (name: string, list: CaseResult[]) =>
    `| ${name} | ${count(list, "pass")} | ${count(list, "fail")} | ${count(list, "not run") + count(list, "not judged")} |`;
  const times = run.results
    .filter((r) => r.calledModel && r.verdict !== "not run")
    .map((r) => r.seconds)
    .sort((a, b) => a - b);
  const at = (share: number) =>
    (times[Math.floor((times.length - 1) * share)] ?? 0).toFixed(1);
  return [
    `## ${run.model}`,
    "",
    `Cost: ${run.costUsd.conversations.toFixed(3)} USD for the conversations, ${run.costUsd.judge.toFixed(3)} USD for the judge (${run.judgeModel}). Seconds per answer: ${at(0.5)} typical, ${at(0.95)} slow.`,
    ...(run.stopped ? [`Stopped early: ${run.stopped}.`] : []),
    "",
    "| group | passed | failed | not run or not judged |",
    "| --- | --- | --- | --- |",
    ...[...groups].map(([name, list]) => row(name, list)),
    row("all", run.results),
  ].join("\n");
}

export function failures(run: SavedRun): string {
  const failed = run.results.filter((r) => r.verdict === "fail");
  return failed
    .map((r) =>
      [
        `### ${r.id}, run ${r.run} (${r.business})`,
        "",
        `Why: ${r.reasons.join("; ")}`,
        `Saved: stop ${r.saved.stopped ? "yes" : "no"}; tools ${r.saved.tools.join(", ") || "none"}`,
        "",
        ...r.turns.flatMap((t) => [
          `- Person: ${JSON.stringify(t.said)}`,
          ...t.replies.map((reply) => `- Her: ${JSON.stringify(reply)}`),
        ]),
      ].join("\n")
    )
    .join("\n\n");
}

export function changes(diff: Comparison): string {
  const line = (name: string, ids: string[]) =>
    `${name}: ${ids.length ? ids.join(", ") : "none"}`;
  return [
    line("Got worse", diff.newlyFailing),
    line("Got better", diff.newlyPassing),
    line("Still failing", diff.stillFailing),
    line("Not run", diff.notRun),
    line("New", diff.added),
    line("Passing, with other words", diff.changedReplies),
  ].join("\n");
}
