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
- Left: the other findings of `npm audit`, all in development tools: `tsx`,
  `@typescript-eslint` and `eslint` (to be upgraded on their own, under #15);
  `drizzle-kit` and `lint-staged` (no upgrade is planned yet).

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
