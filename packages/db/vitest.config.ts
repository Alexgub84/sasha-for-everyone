/** Unit and integration tests. They need a real Postgres: see tests/test-db.ts. */
import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: true,
    globalSetup: "./tests/test-db.ts",
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
  },
});
