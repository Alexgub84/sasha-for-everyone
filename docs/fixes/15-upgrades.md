# The test runner was far behind, with critical security findings

- Issue: #15
- What was wrong: the test runner (`vitest` 2.1.9) and what it brings with it
  accounted for all three critical findings of `npm audit` (`vitest`, `vite`,
  `tinypool`). Nothing refused a loose or an old version.
- What changes for a customer or the owner: nothing. These are development tools.
- The rule that now holds: every dependency in every `package.json` is one exact
  version (our own packages are named `*`), and `vitest` is not below 5.1.2.
- What stops it coming back: `scripts/check-versions.test.mjs` :: "no dependency is loose or below its floor"
- What was not checked: advisories published later (Dependabot proposes updates
  for those); Windows beyond the existing workflow; watch mode. Only `vitest`
  has a floor, and the check reads `package.json`, not the lockfile.

`vitest` moved from 2.1.9 to 5.1.2, and `vite` with it from 5 to 8. `npm audit`
went from 20 findings (3 critical, 15 moderate, 2 low) to 15 (13 moderate,
2 low). The same tests run before and after. The runner now writes the titles of
`.each` tests without quote marks around a filled-in name. One type in the test
kit was renamed by the runner (`GlobalSetupContext` is now `TestProject`).

The same fault elsewhere:

- No other dependency is loose.
- Left: the other findings of `npm audit`, all in development tools: `tsx`,
  `@typescript-eslint` and `eslint` (to be upgraded on their own, under #15);
  `drizzle-kit` and `lint-staged` (no upgrade is planned yet).
