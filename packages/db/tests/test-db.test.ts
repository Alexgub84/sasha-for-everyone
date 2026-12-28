import { describe, it, expect, afterEach, vi } from "vitest";
import setup from "./test-db.js";

describe("the test database helper", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("says why it cannot connect without naming the user", async () => {
    const url = new URL(process.env["TEST_DATABASE_URL"]!);
    url.username = "zq7user";
    url.password = "wrong";
    vi.stubEnv("TEST_DATABASE_URL", url.toString());
    const err = await setup().then(
      () => new Error("accepted"),
      (e: Error) => e
    );
    expect(err.message).toContain("TEST_DATABASE_URL");
    expect(err.message).toContain("28P01");
    expect(err.message).not.toContain("zq7user");
  });
});
