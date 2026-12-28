import { describe, it, expect } from "vitest";
import { normalizePhone } from "./phone.js";

describe("normalizePhone", () => {
  it("strips the WhatsApp @c.us suffix", () => {
    expect(normalizePhone("972500000008@c.us")).toBe("972500000008");
  });

  it("leaves a bare number unchanged", () => {
    expect(normalizePhone("972500000008")).toBe("972500000008");
  });

  it("trims surrounding whitespace", () => {
    expect(normalizePhone("  972500000008@c.us  ")).toBe("972500000008");
  });

  it("is case-insensitive about the suffix", () => {
    expect(normalizePhone("972500000008@C.US")).toBe("972500000008");
  });

  it("returns empty string for nullish input", () => {
    expect(normalizePhone(undefined)).toBe("");
    expect(normalizePhone("")).toBe("");
  });

  it("two equivalent representations normalize equal", () => {
    expect(normalizePhone("972500000008@c.us")).toBe(
      normalizePhone("972500000008")
    );
  });
});
