/**
 * Unit and integration tests. They call no model. The database tests need a
 * real Postgres: see packages/db/tests/test-db.ts.
 */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

const fromRoot = (path: string): string =>
  fileURLToPath(new URL(`../../${path}`, import.meta.url));

export default defineConfig({
  // The other workspaces are read from source, so a test run needs no build.
  resolve: {
    alias: {
      "@sasha/db": fromRoot("packages/db/src"),
      "@sasha/business-config": fromRoot(
        "packages/business-config/src/index.ts"
      ),
    },
  },
  test: {
    environment: "node",
    globals: true,
    globalSetup: fromRoot("packages/db/tests/test-db.ts"),
    include: ["src/**/*.test.ts", "tests/**/*.test.ts"],
  },
});
