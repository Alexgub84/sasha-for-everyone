# A person who wrote too fast got silence, and a "stop" sent then was lost

- Issue: #12
- What was wrong: A message over the limit per sender or in all was dropped with
  only a log line. That included "stop", which was then neither saved nor
  confirmed. A "stop" sent within two seconds of another message was joined to
  it and no longer recognised by the code.
- What changes for a customer or the owner: The customer gets one sentence
  asking to write again in a few minutes. "stop" is saved and confirmed, and the
  owner gets the usual notice.
- The rule that now holds: Over a limit a sender hears so at most once in a
  sender's window, without a model call and without keeping the message. A whole
  message that says "stop" skips both limits. A message that only asks to stop
  or to start is never joined to others.
- What stops it coming back: `apps/assistant/tests/integration/rate-limit.test.ts` :: "over the limit a person hears once, and stop still works";
  `apps/assistant/tests/integration/rate-limit.test.ts` :: "keeps a stop sent right after another message"
- What was not checked: No real model and no real WhatsApp number was used. A
  wish to stop said in other words or in a voice note over the limit is still
  lost. The limits are per running copy and reset at a restart, and a flood from
  many numbers still gets one reply each. The sentence is also sent while the AI
  conversation is switched off or a conversation is paused at its turn limit. A
  team member's "stop" also skips the limits and is read by the model. The same
  kind of silence was left in these places: a second picture or file within a
  minute gets nothing, on purpose; a delivery for another number is ignored; a
  message left unanswered and too old at the next start gets only a log line.
