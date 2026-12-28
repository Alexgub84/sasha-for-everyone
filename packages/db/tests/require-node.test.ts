import { describe, expect, it } from "vitest";
import { nodeRefusal } from "../src/require-node.js";

const refusal = (running: string): string | null =>
  nodeRefusal(running, "^24.11.0");

describe("the Node a program of ours starts on", () => {
  it("refuses a Node below the floor, saying what to do", () => {
    expect(refusal("22.17.0")).toBe(
      "This needs Node 24.11.0 or a newer Node 24, and Node 22.17.0 is running: run `nvm use` in the project folder, then try again."
    );
    expect(refusal("24.10.0")).toContain("Node 24.10.0 is running");
  });

  it("accepts the floor and a newer Node of the same major", () => {
    for (const running of ["24.11.0", "24.11.1", "24.21.0"])
      expect(refusal(running)).toBeNull();
  });

  // engines says ^24.11.0, which does not include another major.
  it("refuses a newer major", () => {
    expect(refusal("25.0.0")).toContain("Node 25.0.0 is running");
  });

  it("throws on a range it cannot read, and does not let every Node in", () => {
    expect(() => nodeRefusal("22.0.0", ">=24")).toThrow(">=24");
  });
});
