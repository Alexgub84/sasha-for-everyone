# Answering a message read whole tables, so it got slower the longer the assistant ran

- Issue: #9
- What was wrong: four tables that only grow (`sessions`, `session_messages`,
  `ai_calls`, `owner_requests`) had no index for how they are read while a
  message is answered or at the start, so Postgres read them from end to end.
- What changes for a customer or the owner: nothing to see. A copy that updates
  runs `npm run db:migrate`, which adds four indexes and changes no rows. The
  new program on a database that was not migrated still starts and answers,
  only slower: what [database.md](../database.md) says, that the program does
  not start on tables from an older version, is not true for this update. The
  old program works on the migrated database.
- The rule that now holds: with those tables full, answering an ordinary
  message, passing a request to the owner and starting the program read none of
  them in full. Looked for the same fault elsewhere and left:
  `contact_suppressions`, read for every message by the end of the number, which
  a plain index cannot serve and needs a changed query; `inbound_messages`,
  cleared of old rows at the start with no index on the date, and kept to 14
  days; the lead, task and ad lead lookups, including the one that searches
  `sessions` by the end of a number, which no part of the program calls yet;
  `ai_calls` has no index on its chat, which only deleting a chat would use.
- What stops it coming back: `apps/assistant/tests/integration/query-plans.test.ts` :: "answering a message scans no growing table in full"
- What was not checked: timing on a real, large database; how long building the
  indexes holds a large existing table, during which it takes no new rows;
  tables that no message reads; voice notes, buttons and the stop words, which
  the guard does not send.
