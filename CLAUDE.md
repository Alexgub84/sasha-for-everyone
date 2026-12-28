# Working in this repository

An AI assistant that answers a small business's customers on WhatsApp. In
development: `README.md` says what works and what is only planned. Never describe
a planned part as working.

Read before changing code: `CONTRIBUTING.md`, `docs/testing.md`, and
`docs/assistant.md` for what the code checks and what is only asked of the model.

## Commands

```bash
npm ci
npm run typecheck && npm run lint && npm test
npm run test:e2e      # the built programs; run it for a change in behaviour
npm run check:private
```

Node 22. One test file:
`node tests/kit/with-database.mjs npm run test -w @sasha/assistant -- tests/integration/modules.test.ts`,
after `npm run build`.

## Map

- `apps/assistant/src/routes/meta-webhook.ts`: where a message comes in
- `apps/assistant/src/handlers`: from a message to its answer
- `apps/assistant/src/conversation`: builds what the model is told
- `apps/assistant/src/modules/<name>`: one ability: settings, texts, tools.
  `npm run scaffold-module -w @sasha/assistant -- <name>` starts a new one
- `apps/assistant/src/services`: the outside world, each with a stand-in for tests
- `packages/db`: tables, migrations, shared reads and writes
- `packages/business-config`: the settings file of a business
- `examples/`: invented businesses

## Rules that are easy to break

- Write the test first and watch it fail for the right reason. Never weaken a
  test to make it pass.
- Tests replace only the outside call (WhatsApp, the AI model). The database is
  real.
- Never write a migration by hand: edit `packages/db/src/schema.ts` and run
  `npm run db:generate`.
- A fix of a fault leaves a page in `docs/fixes` and a guard test. `npm test`
  fails on a page without one.
- The settings file fills an empty database only. After that, use
  `npm run settings:replace`.
- Text for the model lives in `texts.ts` of its module, in English and Hebrew.
  After changing one, run `npm run docs:instructions`.
- A rule that must hold is enforced in code. An instruction to the model is not
  a guarantee.
- No real names, phone numbers, messages, ids or keys anywhere, commits and
  issues included. Use the people in `scripts/example-cast.md`.
- Dependencies are pinned to exact versions.
