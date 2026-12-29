# The test runner was far behind, with critical security findings

- Issue: #15
- What was wrong: the test runner (`vitest` 2.1.9) and what it brings with it
  accounted for all three critical findings of `npm audit` (`vitest`, `vite`,
  `tinypool`). Nothing refused a loose or an old version.
- What changes for a customer or the owner: nothing. These are development tools.
- The rule that now holds: every dependency in every `package.json` is one exact
  version (our own packages are named `*`), and `vitest` and the four AI
  packages are not below the versions on this page.
- What stops it coming back: `scripts/check-versions.test.mjs` :: "no dependency is loose or below its floor";
  `apps/assistant/tests/integration/provider-requests.test.ts` :: "sends exactly these fields to the first provider";
  `apps/assistant/tests/integration/provider-requests.test.ts` :: "sends exactly these fields to the second provider";
  `apps/assistant/tests/integration/provider-requests.test.ts` :: "sends exactly these fields for a voice note with no language hint"
- What was not checked: advisories published later (Dependabot proposes updates
  for those); Windows beyond the existing workflow; watch mode. The
  floors are read from `package.json`, not the lockfile. The AI packages were
  never run against a real provider.

`vitest` moved from 2.1.9 to 5.1.2, and `vite` with it from 5 to 8. `npm audit`
went from 20 findings (3 critical, 15 moderate, 2 low) to 15 (13 moderate,
2 low). The same tests run before and after. The runner now writes the titles of
`.each` tests without quote marks around a filled-in name. One type in the test
kit was renamed by the runner (`GlobalSetupContext` is now `TestProject`).

The same fault elsewhere:

- No other dependency is loose.
- The other findings of `npm audit` were all in development tools. What was
  upgraded and what was left is under "The other development tools" below.

## The AI packages

`ai` moved from 6.0.347 to 7.1.21, `@ai-sdk/anthropic` from 3.0.148 to 4.0.129,
`@ai-sdk/openai` from 3.0.149 to 4.0.145 and `@ai-sdk/provider` from 3.0.19 to
4.0.43. `npm audit` is the same before and after: 15 findings (13 moderate,
2 low), none in what runs.

With the library's network call replaced, three conversations (a plain answer, a
tool call, a change to the second provider) were compared before and after. The
rows of `ai_calls`, the tokens counted for the day, the messages sent, the
instructions, the history, the cache marks and the longest answer asked for are
the same. The library's totals for a turn of several steps are now read from
`usage` (before: `totalUsage`).

The stand-in for voice to text now answers `verbose_json` with every field of a
segment (`seek`, `tokens`, `temperature`, `avg_logprob`, `compression_ratio`,
`no_speech_prob`), as the library's response schema requires
(`@ai-sdk/openai`, `src/transcription/openai-transcription-api.ts`).

### What the provider is now sent that it was not sent before

The library sends these by itself. They were accepted and not suppressed.

- Anthropic, `claude-sonnet-5-6`: `thinking` of type `adaptive` with
  `block_binding.prefix_mismatch_behavior: "drop_block"`, and the beta header
  `thinking-binding-controls-2026-08-01`. By the library, a thinking block that
  no longer matches its conversation is then dropped. Not run against a real
  provider.
- OpenAI: every tool carries `strict: false`. Before, the field was left out.
  Not run against a real provider.
- Voice to text, a note with no language hint (with no
  `TRANSCRIPTION_LANGUAGE_HINT`, a conversation in Hebrew or English):
  `response_format: verbose_json` and `timestamp_granularities[]: segment`.
  Before, only the model and the sound. Not run against a real provider.

Not done:

- The new versions were never run against a real provider, and
  `npm run test:conversations` was not run.
- `experimental_transcribe` is kept and now prints a deprecation warning when
  the program runs. The new name, `transcribe`, is named in the source check of
  `model-accounting.test.ts`, which was left as it is.
- `temperature: 0` does not reach the default models (`claude-sonnet-5-6`,
  `gpt-5.4-mini`): the library drops it with a warning, before this upgrade as
  after it.

The same fault elsewhere:

- The fields the library adds by itself reach every request: the answer, the
  language question, the second rewrite and every voice note. The guard pins an
  answer from each provider and a voice note with no hint. Left: a voice note
  with a hint, and a request after a tool call.

## The other development tools

| Tool                                            | From   | To      |
| ----------------------------------------------- | ------ | ------- |
| `tsx`                                           | 4.19.2 | 4.23.16 |
| `@typescript-eslint/parser` and `eslint-plugin` | 8.20.0 | 8.79.0  |
| `eslint`                                        | 9.18.0 | 10.17.0 |
| `prettier`                                      | 3.4.2  | 3.10.3  |
| `lint-staged`                                   | 15.4.1 | 17.7.1  |

Each is one commit and each has a floor in `scripts/check-versions.test.mjs`.
`prettier` 3.10 lays out some union types differently; the reformat is a commit
of its own, written by the tool. No lint rule newly fires and no rule was
changed. `lint-staged` 17 asks for Node 22.22.1 or later, which the project's
floor covers.

`npm audit` went from 15 findings (13 moderate, 2 low) to 4 (all moderate).
The 4 are one advisory (`esbuild` 0.24.2 and earlier, its development server,
GHSA-67mh-4wv8-2f99) counted once for each package on the way to it:
`drizzle-kit`, `@esbuild-kit/esm-loader`, `@esbuild-kit/core-utils`, `esbuild`.
`drizzle-kit` is used to write migrations and is not part of what runs.

Not done:

- `drizzle-kit` stays at 0.31.10. The newest stable release, 0.31.11, still
  depends on `@esbuild-kit/esm-loader`; only pre-releases of 1.0 are outside the
  range `npm audit` names.
- `typescript` stays at 5.7.3: `@typescript-eslint` 8.79 requires a version below
  6.1, and the check for unused code uses the compiler API.
- `postgres` stays at 3.4.9 (4.x is a library that runs in the program, and needs
  its own decision).

The same fault elsewhere (`npm outdated`, listed and not upgraded):

- Left, run in the program: `@fastify/helmet` 13.0.2 (13.2.1), `@logtail/pino`
  0.5.8 (0.6.1), `drizzle-orm` 0.45.2 (0.45.4), `pino` 9.6.0 (10.4.0), `yaml`
  2.9.0 (2.9.1). Not named in #15.
- Left: `@types/node` 24.11.2 follows Node 24; `embedded-postgres`
  17.12.0-beta.19 follows Postgres 17, as CI does.
- Left: the workflows' `actions/checkout` v7.0.1, `actions/setup-node` v7.2.0
  and gitleaks 8.30.1 are the latest releases as of 29 Dec 2026.
