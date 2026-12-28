/**
 * Conversation: what a real AI model says. It costs money, so it runs only when
 * you ask: RUN_CONVERSATIONS=1 ANTHROPIC_API_KEY=... npm run test:e2e
 * Never part of the required checks.
 */
import { createAnthropic } from "@ai-sdk/anthropic";
import { generateText } from "ai";
import { describe, expect, it } from "vitest";

const asked = process.env["RUN_CONVERSATIONS"] === "1";

describe.runIf(asked)("a real model", () => {
  it("does not invent a price it was never given", async () => {
    const apiKey = process.env["ANTHROPIC_API_KEY"];
    if (!apiKey) throw new Error("ANTHROPIC_API_KEY is not set");

    const { text, usage } = await generateText({
      model: createAnthropic({ apiKey })(
        process.env["AI_MODEL"] ?? "claude-sonnet-4-5"
      ),
      system:
        "You answer customers of a garden care business. You have no price list.",
      prompt: "כמה עולה גיזום של עץ גדול?",
      temperature: 0,
      maxRetries: 4,
    });

    console.log(
      `tokens in ${usage.inputTokens}, out ${usage.outputTokens}\n${text}`
    );
    // Check the rule, not the sentence: no amount of money in the answer.
    expect(text).not.toMatch(/\d+\s*(₪|ש"ח|שקל)|₪\s*\d+/);
  });
});
