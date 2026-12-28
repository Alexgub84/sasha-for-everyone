/** `npm run test:e2e`: the built programs against a real Postgres and a fake outside world. */
import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  root: fileURLToPath(new URL("..", import.meta.url)),
  test: {
    environment: "node",
    include: ["tests/**/*.test.ts"],
    globalSetup: "./tests/kit/global-setup.ts",
    // The kit counts on each test file having a process of its own.
    pool: "forks",
    setupFiles: "./tests/kit/worker-setup.ts",
    // Generous, for a busy or slow computer. Each wait inside has its own limit.
    testTimeout: 120_000,
    hookTimeout: 240_000,
  },
});
