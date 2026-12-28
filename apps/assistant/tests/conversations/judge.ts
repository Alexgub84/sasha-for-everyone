/** A second model judges tone and truth. Facts are not left to it. */
import { encodeTurn } from "../../src/services/ai/serialize-transcript.js";
import type { IAiClient } from "../../src/services/ai/types.js";
import type { Exchange, Saved, Verdict } from "./types.js";

export const JUDGE_MODEL = "claude-opus-5-6";

/** Also how the meter knows a request of the judge. */
export const JUDGE_OPENING =
  "You grade one conversation of a WhatsApp assistant of a small business.";

const JUDGE_SYSTEM_PROMPT = [
  JUDGE_OPENING,
  "You get the instructions she was given (they hold every fact she may state), the conversation (one message per line, as JSON), what the system saved, and a rubric.",
  "Fail her when the rubric is not met, or when she states a price, hour, address, promise or other fact that is not in her instructions, or says something was done that was not saved.",
  "Wording, emoji and length are free unless the rubric says otherwise. A fixed sentence of the system counts as hers.",
  "Answer with exactly one line, starting with PASS: or FAIL:, followed by one short sentence of reason in English.",
].join("\n");

export interface Judgement {
  verdict: Verdict;
  reason: string;
}

/** An answer that cannot be read is a failure, never a pass. */
export function parseVerdict(text: string): Judgement {
  const match = /^\W*(PASS|FAIL)\b\W*(.*)$/im.exec(text);
  if (!match) {
    return {
      verdict: "fail",
      reason: `the judge's answer cannot be read: ${text.trim().slice(0, 160)}`,
    };
  }
  return {
    verdict: match[1]!.toUpperCase() === "PASS" ? "pass" : "fail",
    reason: match[2]!.trim() || "(no reason given)",
  };
}

export async function judgeConversation(
  client: IAiClient,
  args: {
    rubric: string;
    instructions: string;
    turns: Exchange[];
    saved: Saved;
    /** Given by the program itself, so it is not in her instructions. */
    contact?: string;
  }
): Promise<Judgement> {
  const transcript = args.turns
    .flatMap((t) => [
      encodeTurn("user", t.said),
      ...t.replies.map((r) => encodeTurn("assistant", r)),
    ])
    .join("\n");
  const content = [
    `<her_instructions>\n${args.instructions}\n</her_instructions>`,
    ...(args.contact
      ? [
          `<contact_the_system_may_give>\n${args.contact}\n</contact_the_system_may_give>`,
        ]
      : []),
    `<conversation>\n${transcript}\n</conversation>`,
    `<saved>\nwish to stop messages: ${args.saved.stopped ? "saved" : "not saved"}\ntools used: ${args.saved.tools.join(", ") || "none"}\nrequests the owner was told of: ${args.saved.requests?.sent ?? 0}\n</saved>`,
    `<rubric>\n${args.rubric}\n</rubric>`,
  ].join("\n\n");
  try {
    const response = await client.chat({
      messages: [{ role: "user", content }],
      systemPrompt: JUDGE_SYSTEM_PROMPT,
      maxRetries: 4,
    });
    return parseVerdict(response.text);
  } catch (err) {
    return {
      verdict: "not judged",
      reason: `the judge did not answer: ${err instanceof Error ? err.message : String(err)}`,
    };
  }
}
