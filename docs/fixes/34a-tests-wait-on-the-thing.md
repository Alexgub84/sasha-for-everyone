# Three tests could fail with no fault in the code

- Issue: #34
- What was wrong: two tests read the database before the turn had written what
  they read (the session's last activity, and the mark on her reply, both saved
  after the answer has gone out). The journey that reaches the next day waited
  for a message to be marked done. The test kit moves the program's clock and not
  the database's, so after such a restart the start-up pick-up can mark a message
  that has just arrived as too old before it is answered.
- What changes for a customer or the owner: nothing. Only tests changed.
- The rule that now holds: a test waits for the thing it reads. After a restart
  at a later time it waits for the answer, not for the "done" mark.
- What stops it coming back: `apps/assistant/tests/integration/rate-limit.test.ts` :: "over the limit the sender's session is left as it was";
  `apps/assistant/tests/integration/per-message.test.ts` :: "keeps the mark in the database, away from the model and the log";
  `tests/e2e/journeys/conversation.test.ts` :: "starts a new conversation the next day and keeps the old one (dentist, Hebrew)"
- What was not checked: the other tests named in issue 34, and other journeys
  that restart the program. Under normal load these three guard tests do not
  show the fault; it was provoked with delays added to the program by hand. The
  end-to-end one is not run by `npm test`.
