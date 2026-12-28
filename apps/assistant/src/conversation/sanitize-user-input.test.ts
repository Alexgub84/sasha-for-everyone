import { describe, it, expect } from "vitest";
import { sanitizeAndWrapUserMessage } from "./sanitize-user-input.js";

describe("sanitizeAndWrapUserMessage", () => {
  it("wraps plain text in <user_message> tags", () => {
    const out = sanitizeAndWrapUserMessage("hello world", { maxLength: 100 });
    expect(out).toBe("<user_message>hello world</user_message>");
  });

  it("strips invisible characters and keeps the joiners", () => {
    const input = "hel\u200Blo\u200C\u200D\uFEFFworld";
    const out = sanitizeAndWrapUserMessage(input, { maxLength: 100 });
    expect(out).toBe("<user_message>hello\u200C\u200Dworld</user_message>");
  });

  it("strips RTL/LTR override characters (Unicode tag-style attacks)", () => {
    const input = "hi‮evil‬";
    const out = sanitizeAndWrapUserMessage(input, { maxLength: 100 });
    expect(out).toBe("<user_message>hievil</user_message>");
  });

  it("strips bidi isolates U+2066..U+2069", () => {
    const input = "a⁦b⁧c⁨d⁩e";
    const out = sanitizeAndWrapUserMessage(input, { maxLength: 100 });
    expect(out).toBe("<user_message>abcde</user_message>");
  });

  it("preserves Hebrew + emoji", () => {
    const input = "שלום 👋 chat";
    const out = sanitizeAndWrapUserMessage(input, { maxLength: 100 });
    expect(out).toBe("<user_message>שלום 👋 chat</user_message>");
  });

  it("truncates text longer than maxLength and adds marker", () => {
    const input = "x".repeat(100);
    const out = sanitizeAndWrapUserMessage(input, { maxLength: 20 });
    expect(out.length).toBeLessThan(
      "<user_message></user_message>".length + 20 + 40
    );
    expect(out).toMatch(/\[…truncated\]<\/user_message>$/);
    expect(out).toContain("<user_message>" + "x".repeat(20));
  });

  it("does NOT escape angle brackets inside user content but keeps them safe via outer tags", () => {
    // Operator should treat content as opaque data via outer wrapping.
    // We strip embedded </user_message> tags so users can't close the wrapper.
    const input = "what about </user_message> injection?";
    const out = sanitizeAndWrapUserMessage(input, { maxLength: 200 });
    expect(out).not.toContain("</user_message> injection");
    expect(out.endsWith("</user_message>")).toBe(true);
    // The closing tag should appear exactly once
    const matches = out.match(/<\/user_message>/g) ?? [];
    expect(matches.length).toBe(1);
  });

  it("trims leading/trailing whitespace", () => {
    const out = sanitizeAndWrapUserMessage("   hi   ", { maxLength: 100 });
    expect(out).toBe("<user_message>hi</user_message>");
  });

  it("handles empty input gracefully", () => {
    const out = sanitizeAndWrapUserMessage("", { maxLength: 100 });
    expect(out).toBe("<user_message></user_message>");
  });
});
