# What the model was told and answered was kept for ever

- Issue: #10
- What was wrong: every call to the model is a row in `ai_calls` with the
  instructions, the messages, the answer and the tool calls, and nothing ever
  removed those words.
- What changes for a customer or the owner: nothing in the chat. After 30 days
  (`AI_CALL_CONTENT_KEEP_DAYS`) an owner looking in the database finds the call
  with its date, model and token counts, without the words. The chat messages
  themselves (`session_messages`) still have no time limit.
- The rule that now holds: at start and once a day the words of older calls are
  emptied, oldest first, 500 rows in a statement, through an index of the rows
  that still have words. The first run after an update works through old rows in
  batches. Chat messages keep no limit. Every text and JSON column of `ai_calls` is listed in the test as
  emptied or as kept with a reason.
- What stops it coming back: `apps/assistant/tests/integration/ai-call-retention.test.ts` :: "ai calls older than the limit keep their tokens and lose their words";
  `apps/assistant/tests/integration/ai-call-retention.test.ts` :: "every text and JSON column of ai_calls is emptied or kept for a reason"
- What was not checked: database backups and the providers' own copies still
  hold the text. The time of the removal and of building the index on a large
  table was not measured; while the migration builds the index, a running copy
  cannot write to `ai_calls`. A batch that fails is logged ("old ai call texts
  not removed") and the rest waits for the next run. Not done, the same fault elsewhere, left
  with no limit because no ruling gives them one: `session_messages.content`,
  `owner_requests.request`, `meta_lead_inbox.field_data`,
  `lead_ad_referrals.headline`, `conversations.body`, `lead_events.changes`,
  `leads` (name, phone, e-mail, notes, summary), `clients` (nothing writes it yet),
  `sessions` (number, booked meeting), the tables for tasks, shopping and
  events, and what a log service or WhatsApp keeps. The list of numbers not to
  contact is kept on purpose. A message never answered
  (`inbound_messages.payload`) already goes after `INBOUND_KEEP_DAYS`.
