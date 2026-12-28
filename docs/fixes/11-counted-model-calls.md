# The language question and the second rewrite were not counted

- Issue: #11
- What was wrong: Only the answer itself was added to the day's token budget and
  written to `ai_calls`. The question which language a message is in, and the
  second request that rewrites a reply with forbidden words, were paid for and
  neither counted nor recorded. The language question was also still asked after
  the day's budget was spent.
- What changes for a customer or the owner: The owner's daily limit is reached a
  little sooner, and holds every text call that got an answer. `ai_calls` has
  one row for each call, not one for each turn: `response_text` is what the
  model wrote, and the reply that was sent stays in `session_messages`. With the
  budget spent or model calls paused after failures, a message in Latin letters
  is no longer asked about: its letters decide the language. A customer sees
  nothing new.
- The rule that now holds: Every call to the text model goes through one counted
  client. A call that got an answer is added to the budget and gets a row; a row
  that cannot be written is logged and the answer is still sent. Modules and the
  handler are given only that client, and a raw one does not type check in its
  place.
- What stops it coming back: `apps/assistant/tests/integration/model-accounting.test.ts` :: "every request to the model is recorded and counted";
  `apps/assistant/tests/integration/model-accounting.test.ts` :: "asks no language question once the day's budget is spent";
  `apps/assistant/tests/integration/model-accounting.test.ts` :: "still answers and counts when its row cannot be written";
  `apps/assistant/tests/integration/model-accounting.test.ts` :: "only the counted path calls the model";
  `apps/assistant/tests/integration/model-accounting.test.ts` :: "a raw client is made and held only where it is wrapped"
- What was not checked: Voice transcription is not counted: it is billed by the
  minute, not in tokens. Tokens of a request that failed, timed out or was
  refused by the provider are not counted, also those of earlier steps of a tool
  turn that failed later, and of a first provider that failed before the second
  answered. No real model, real provider bill or real WhatsApp number was used.
  The rewrite is still asked after the budget is spent in the same turn. The
  check over the source reads `src` of the apps and packages and finds the AI
  library, the providers' packages and their addresses; a call made some other
  way would pass it. The paid conversation runner was changed to read the new
  rows and was run only with its stand-in network.
