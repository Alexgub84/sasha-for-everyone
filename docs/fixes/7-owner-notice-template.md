# A notice to the owner could be lost or cut

- Issue: #7
- What was wrong: A notice to the owner was tried as free text first. When the
  owner had not written for a day, WhatsApp could accept it and report the
  failure only later, and the request was already marked as sent. When the
  template was used, a long notice was cut at 1024 characters.
- What changes for a customer or the owner: The owner gets every notice in the
  wording of the `ownerUpdate` template, a long one as several messages. A
  customer is told that a request could not be passed on when any part of the
  notice is refused, also when the template is not approved.
- The rule that now holds: A notice to the owner is always the template, never
  free text. No line of it is split between two messages, and it counts as told
  only when every part was accepted.
- What stops it coming back: `apps/assistant/tests/integration/owner-notice.test.ts` :: "a notice to the owner is always the template";
  `apps/assistant/tests/integration/owner-notice.test.ts` :: "five long requests all reach the owner, each part within 1024"
- What was not checked: No real WhatsApp number. Whether Meta counts the
  template's own words towards the 1024, which would refuse a part that is nearly
  full. What Meta charges for a template. That a running copy's template is
  approved. A template Meta accepts and later reports as failed is still only
  logged. The same fault was left in two places: `sendCustomerNotice` still tries
  free text first (nothing in the program calls it), and a reply to a customer
  that WhatsApp accepts and later fails to deliver still counts as sent.
