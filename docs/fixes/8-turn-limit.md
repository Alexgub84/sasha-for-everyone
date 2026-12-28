# At the reply limit of a conversation the customer was left stuck and nobody heard

- Issue: #8
- What was wrong: At the turn limit (`AI_MAX_TURNS_PER_SESSION`, 30) every
  further message got the sentence for an outage, "write again in a few
  minutes", while the conversation stayed at the limit until it expired, up to
  12 hours. The owner was not told.
- What changes for a customer or the owner: The customer gets a sentence of its
  own that says the owner was told, and the owner gets one notice for that
  conversation. For an hour further messages are kept and not answered, and
  "stop" still works. The next message after the hour starts a new conversation.
- The rule that now holds: The outage sentence is never used for the turn limit,
  and a customer is told the owner was told only after WhatsApp accepted the
  notice. When it was not accepted the customer is told it was not passed on,
  with the business's contact when it has one, and the next message in the hour
  tries the owner again. Team members get the same pause and no notice.
- What stops it coming back: `apps/assistant/tests/integration/turn-limit.test.ts` :: "at the turn limit the owner is told once and the conversation reopens after the pause";
  `apps/assistant/tests/integration/turn-limit.test.ts` :: "never says the owner was told when the notice was refused, and tries again silently"
- What was not checked: No real model and no real WhatsApp number was used. A
  person can still use 30 replies an hour, held only by the daily budget. In
  the hour only the fixed stop phrases are noticed, since no model is asked. If
  the program stops between marking the limit and sending the sentence, the
  customer does not get it. The same kind of fault was left in these places:
  the daily budget and the pause after model failures still send the outage
  sentence and tell the owner nothing; a sender over the message limit per
  minute is told to write again (#12), except in this hour, and the owner is
  not told; a picture, a file or a voice note that cannot be heard still gets
  its own fixed sentence during the hour.
