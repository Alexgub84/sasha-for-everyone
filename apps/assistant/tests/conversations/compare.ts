/** What changed since the last saved run of the same model. */
import type { CaseResult } from "./types.js";

export interface Comparison {
  newlyFailing: string[];
  newlyPassing: string[];
  stillFailing: string[];
  notRun: string[];
  changedReplies: string[];
  added: string[];
}

/** One line per case: a case run three times is as good as its passes. */
function byId(results: CaseResult[]) {
  const cases = new Map<
    string,
    { id: string; ran: number; passed: number; replies: string }
  >();
  for (const r of results) {
    // A phrase is known by its words: its number moves when the list grows.
    const key = (r.group?.endsWith("stop") && r.turns[0]?.said) || r.id;
    const c = cases.get(key) ?? { id: r.id, ran: 0, passed: 0, replies: "" };
    if (r.verdict === "pass" || r.verdict === "fail") c.ran += 1;
    if (r.verdict === "pass") c.passed += 1;
    c.replies += JSON.stringify(r.turns.map((t) => t.replies));
    cases.set(key, c);
  }
  return cases;
}

export function compare(before: CaseResult[], after: CaseResult[]): Comparison {
  const old = byId(before);
  const out: Comparison = {
    newlyFailing: [],
    newlyPassing: [],
    stillFailing: [],
    notRun: [],
    changedReplies: [],
    added: [],
  };
  for (const [key, now] of byId(after)) {
    const { id } = now;
    const was = old.get(key);
    if (now.ran === 0) {
      out.notRun.push(id);
    } else if (!was || was.ran === 0) {
      out.added.push(id);
    } else {
      const share = now.passed / now.ran;
      const earlier = was.passed / was.ran;
      if (share < earlier) out.newlyFailing.push(id);
      else if (share > earlier && share === 1) out.newlyPassing.push(id);
      else if (share < 1) out.stillFailing.push(id);
      else if (was.replies !== now.replies) out.changedReplies.push(id);
    }
  }
  return out;
}
