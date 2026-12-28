import { describe, it, expect } from "vitest";
import { sessionCloseSchema } from "./schema.js";

describe("sessionCloseSchema", () => {
  it("defaults enabled=true when empty", () => {
    const parsed = sessionCloseSchema.parse({});
    expect(parsed.enabled).toBe(true);
  });

  it("accepts explicit enabled=false (disable feature per-client)", () => {
    const parsed = sessionCloseSchema.parse({ enabled: false });
    expect(parsed.enabled).toBe(false);
  });
});
