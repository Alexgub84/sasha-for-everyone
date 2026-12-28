# The owner had no way to erase one person

- Issue: #10
- What was wrong: a person's chats, lead, ad form answers and other rows are
  kept in many tables, and nothing erased them together.
- What changes for a customer or the owner: the owner has a command,
  `npm run person:erase -w @sasha/assistant -- <phone> [--confirm]`. For a
  customer nothing changes: "delete my number" still only stops messages.
- The rule that now holds: the command erases the rows kept by or found through
  exactly this number from every table except the list of numbers not to contact,
  and every table of the schema says how a person is erased from it. A lead that
  only shares the last nine digits is left and listed.
- What stops it coming back: `apps/assistant/tests/integration/erase-person.test.ts`
  :: "after erasing a number no table but the stop list holds it"
- What was not checked: a mention of the person in free text of others (a task, a
  note on another lead, the chats and AI calls of the team) is not looked for and
  stays. So do ids of answered messages (up to `INBOUND_KEEP_DAYS`, and a
  WhatsApp id can encode a number), a former team member's number in older saved
  settings, a sign-up's own link to another number, backups, logs of providers
  and the owner's phone. A message or an ad form answer arriving while the
  command runs, or fetched after it, can bring the person back. A lead or ad form
  number of another country with the same last nine digits is not erased: it is
  only listed, with its stored number. Not run on a live database.

## The same fault elsewhere

- The lead delete in [database.md](../database.md), "What stays when a lead is
  deleted", leaves the ad form row and the rows kept by phone: left, no code
  deletes a lead; the page now points to the command.
- An old number in the change record of a lead that stays: fixed.
- Phone numbers of former team members in older saved settings
  (`business_settings`): left, saved versions are never changed.
- Ids of answered messages in `inbound_messages`: left, they stop a second
  answer and are pruned.
