import { describe, it, expect } from "vitest";
import { createInboundDeduper } from "./inbound-dedupe.js";

const WAMID =
  "wamid.HBgMOTcyNTAxMjM0NTY3FQIAEhggQUJDREVGMTIzNDU2Nzg5MEFCQ0RFRjEyMzQ1Njc4OTAA";

describe("createInboundDeduper", () => {
  it("first sight returns true, repeat returns false", () => {
    const d = createInboundDeduper({ max: 100 });
    expect(d.markSeen(WAMID)).toBe(true);
    expect(d.markSeen(WAMID)).toBe(false);
    expect(d.markSeen(WAMID)).toBe(false);
  });

  it("different ids are independent", () => {
    const d = createInboundDeduper({ max: 100 });
    expect(d.markSeen(`${WAMID}1`)).toBe(true);
    expect(d.markSeen(`${WAMID}2`)).toBe(true);
  });

  it("evicts the OLDEST id once over capacity so memory stays bounded", () => {
    const d = createInboundDeduper({ max: 3 });
    d.markSeen("a");
    d.markSeen("b");
    d.markSeen("c");
    d.markSeen("d"); // evicts "a"
    expect(d.size()).toBe(3);
    expect(d.markSeen("a")).toBe(true); // forgotten → treated as new
    expect(d.markSeen("d")).toBe(false); // still remembered
  });
});
