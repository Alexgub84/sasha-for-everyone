# Code that nothing calls sat in the project and was not named as such

- Issue: #14
- What was wrong: parts of the code are called by no running program, among
  them the lead functions, four session methods and a template message to a
  customer. No page said so, and new unused code could be added unnoticed.
- What changes for a customer or the owner: nothing. No program code changed.
- The rule that now holds: an export, or a method of an exported interface, that
  no code calls is either used or listed with a reason in
  [not-yet-used.md](../not-yet-used.md), and a line there that is no longer true
  is removed. `npm run lint` fails otherwise.
- What stops it coming back: `scripts/check-unused.test.mjs` :: "a new export nothing calls is refused"
- What was not checked: what the check cannot see is listed in
  [not-yet-used.md](../not-yet-used.md). Nothing listed was deleted or changed.

The same fault elsewhere, left as it is, since the check does not cover
settings or columns:

- Settings of a business that the settings file accepts and nothing outside the
  loader reads: `event.pageUrl`, `event.welcomeMessage`,
  `event.followUpMeeting`, `eveningNotifications`, `ownerChannel`,
  `workerChannel`, `channel.templates.meetingReminder`,
  `channel.templates.alert`.
- The switch `metaLeadsAutoReplyEnabled` is read and written by the database
  package and used by nothing.
- Unused tables: `eventDates` and `shoppingItems` are on the list because they
  are exports. A table that only uncalled code refers to, such as the lead
  tables, passes the check.
