/**
 * Verifies the no-restricted-imports rule actually fires
 * when bot production code tries to import the raw postgres driver or the
 * drizzle-orm/postgres-js bindings. Without this test the rule could be
 * misconfigured (wrong glob, wrong package name) and silently inactive —
 * defeating the whole point of having it.
 *
 * The one connection pool lives in packages/db. The assistant uses it through
 * @sasha/db/client; the only exception is services/budget/postgres-seed.ts,
 * which imports the `postgres` type alone.
 */
import { describe, it, expect } from "vitest";
import { ESLint } from "eslint";
import path from "path";
import { fileURLToPath } from "url";

const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  ".."
);
const ESLINT_CONFIG = path.resolve(REPO_ROOT, "../../eslint.config.js");

async function lintAs(
  filePath: string,
  code: string
): Promise<ESLint.LintResult> {
  const eslint = new ESLint({
    cwd: path.dirname(ESLINT_CONFIG),
    overrideConfigFile: ESLINT_CONFIG,
  });
  const results = await eslint.lintText(code, { filePath });
  return results[0]!;
}

describe("no-restricted-imports rule", () => {
  it('flags `import postgres from "postgres"` from a production file outside packages/db', async () => {
    const result = await lintAs(
      path.join(REPO_ROOT, "src/handlers/__fixture-violation.ts"),
      `import postgres from "postgres";\nconst sql = postgres("");\n`
    );

    const restrictedErrors = result.messages.filter(
      (m) => m.ruleId === "no-restricted-imports"
    );
    expect(restrictedErrors.length).toBeGreaterThan(0);
    expect(restrictedErrors[0]!.message).toMatch(/shared DbClient/i);
  });

  it('flags `import { drizzle } from "drizzle-orm/postgres-js"` from a production file outside packages/db', async () => {
    const result = await lintAs(
      path.join(REPO_ROOT, "src/handlers/__fixture-violation.ts"),
      `import { drizzle } from "drizzle-orm/postgres-js";\n`
    );

    const restrictedErrors = result.messages.filter(
      (m) => m.ruleId === "no-restricted-imports"
    );
    expect(restrictedErrors.length).toBeGreaterThan(0);
    expect(restrictedErrors[0]!.message).toMatch(
      /drizzle.*only.*packages\/db/i
    );
  });

  it("ALLOWS `import postgres` inside src/services/budget/postgres-seed.ts (the type-only carve-out)", async () => {
    const result = await lintAs(
      path.join(REPO_ROOT, "src/services/budget/postgres-seed.ts"),
      `import type postgres from "postgres";\ntype S = ReturnType<typeof postgres>;\nexport type { S };\n`
    );

    const restrictedErrors = result.messages.filter(
      (m) => m.ruleId === "no-restricted-imports"
    );
    expect(restrictedErrors).toHaveLength(0);
  });

  it("ALLOWS the same import inside test files (tests/**/*.test.ts) — tests legitimately spin up isolated pools via *FromUrl shims", async () => {
    const result = await lintAs(
      path.join(REPO_ROOT, "tests/integration/__fixture.test.ts"),
      `import postgres from "postgres";\nvoid postgres;\n`
    );

    const restrictedErrors = result.messages.filter(
      (m) => m.ruleId === "no-restricted-imports"
    );
    expect(restrictedErrors).toHaveLength(0);
  });
});
