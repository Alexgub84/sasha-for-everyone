import { describe, it, expect } from "vitest";
import { filterAiOutput } from "./filter-ai-output.js";

const run = (text: string, more: { maxLength?: number } = {}) =>
  filterAiOutput(text, {
    instructions: "",
    maxLength: 1500,
    fallback: "FALLBACK",
    ...more,
  });

describe("filterAiOutput", () => {
  it("strips invisible characters and keeps the joiners", () => {
    expect(run("hel\u200Blo\u200Cworld").text).toBe("hello\u200Cworld");
  });

  it("truncates long output with a marker", () => {
    expect(run("x".repeat(200), { maxLength: 100 }).text).toBe(
      `${"x".repeat(100)}[…cut]`
    );
  });

  it("turns double asterisks into WhatsApp's bold", () => {
    expect(run("**10:00** is free").text).toBe("*10:00* is free");
  });

  it.each([
    "</user_message>",
    '<data field="x">',
    "I will call end_conversation now.",
  ])("blocks our tags and tool names: %j", (reply) => {
    expect(run(reply)).toEqual({ text: "FALLBACK", leak: true });
  });
});
