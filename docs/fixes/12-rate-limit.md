# A person who wrote too fast got silence, and a "stop" sent then was lost

- Issue: #12
- What was wrong: A message over the limit per sender or in all was dropped with
  only a log line. That included "stop", which was then neither saved nor
  confirmed. A "stop" sent within two seconds of another message was joined to
  it and no longer recognised by the code.
- What changes for a customer or the owner: The customer gets one sentence
  asking to write again in a few minutes, except where the assistant is silent
  on purpose: the AI conversation is switched off, a module has that person's
  conversation, or the conversation is in the hour after its reply limit. A
  customer's "stop" is saved and confirmed in every case, and the owner gets
  the usual notice.
- The rule that now holds: Over a limit a sender hears so at most once in a
  sender's window, without a model call and without keeping the message. For a
  dropped message the sender's session is only read, never created or changed.
  A customer's whole message that says "stop" skips both limits and is not
  dropped: it takes the full path, so a session, a stored message and a
  do-not-contact row are created, and the confirmation and the owner's notice
  are sent. A team member's "stop" is held like any other message. Where the
  assistant is silent on purpose, a message over a limit is dropped with only a
  log line. A message that only asks to stop or to start is never joined to
  others.
- What stops it coming back: `apps/assistant/tests/integration/rate-limit.test.ts` :: "over the limit a person hears once, and stop still works";
  `apps/assistant/tests/integration/rate-limit.test.ts` :: "keeps a stop sent right after another message";
  `apps/assistant/tests/integration/rate-limit.test.ts` :: "says nothing over the limit while the AI is switched off, and takes stop";
  `apps/assistant/tests/integration/rate-limit.test.ts` :: "says nothing over the limit to a person answered by hand, and takes stop";
  `apps/assistant/tests/integration/rate-limit.test.ts` :: "says nothing over the limit in the pause after the reply limit, and takes stop";
  `apps/assistant/tests/integration/rate-limit.test.ts` :: "over the limit no session is made for a number that has none";
  `apps/assistant/tests/integration/rate-limit.test.ts` :: "over the limit the sender's session is left as it was";
  `apps/assistant/tests/integration/rate-limit.test.ts` :: "holds a team member's stop to the limits like any message"
- What was not checked: No real model and no real WhatsApp number was used. A
  wish to stop said in other words or in a voice note over the limit is still
  lost. The limits are per running copy and reset at a restart, and a flood
  from many numbers still gets one reply each. Stops are not capped by the rate
  limits: many numbers saying "stop" each cost the full path, and repeated stops
  from one number each store a message. The first over-limit message of each
  sender in a window costs a few database reads and one WhatsApp message, so the
  limit in all no longer caps outgoing messages. If no settings can be read at
  all, an over-limit "stop" is held like any message; this was read from the
  code, not run. No test checks the wording of the Hebrew sentence. When the settings or the
  conversation cannot be read, the sentence is sent. No shipped module takes a
  conversation over, so that case was tested with a test module only. The
  picture and unheard voice note sentences were still sent while the AI was
  switched off; issue #29 changed that. The same kind of silence was left in these places: a second
  picture or file within a minute gets nothing, on purpose; a delivery for
  another number is ignored; a message left unanswered and too old at the next
  start gets only a log line.
