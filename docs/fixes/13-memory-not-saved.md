# The assistant read a customer memory that nothing fills, also when it was off

- Issue: #13
- What was wrong: Nothing saves a customer's name or e-mail, but the documents
  did not say so. The `clients` table was read for every answer, also with
  `customer-memory` off, and a row there then stopped the assistant from saying
  that it is an AI assistant.
- What changes for a customer or the owner: With `customer-memory` off, a row
  somebody added by hand is ignored and the assistant introduces itself. With it
  on, nothing changes. The documents say that nothing saves a name yet.
- The rule that now holds: `clients` is read for an answer only while
  `customer-memory` is on. The WhatsApp profile name is not saved as a
  customer's name. Until something writes the table, `docs/assistant.md` says
  that nothing does and `README.md` claims no memory of customers.
- What stops it coming back: `apps/assistant/tests/integration/customer-memory.test.ts` :: "nothing saves or claims customer memory";
  `apps/assistant/tests/integration/customer-memory.test.ts` :: "gives no saved name to the model while customer-memory is off"
- What was not checked: No real model and no real WhatsApp number was used.
  Memory itself stays unbuilt. Claims outside the repository (the public plan
  issue) were not changed. The documents are checked for one sentence and a few
  wordings only: a claim in other words gets through, and so does a write made
  by another call than `clientStore.upsert`. A received message, with its
  WhatsApp profile name, is still kept in `inbound_messages` until it is
  answered, or for the days that table is kept when it never is. Left as they
  are, outside this fix: the returning-customer text tells the model it knows the
  person from a previous conversation, also for a row added by hand; the event
  sign-up text and the settings `eventName` and `eventNextStep` are used by
  nothing, because no code gives a sign-up date; comments in
  `services/client-store/types.ts` and `modules/customer-memory` speak of
  bookings that save details, and no code does.
