# The database

Postgres. `npm run db:migrate` creates the tables in the database named by the
`DATABASE_URL` setting, and adds no rows. Run it after every update: the
program does not start on tables from an older version. Running it again is safe: the command
takes a lock, so two runs at the same time go one after the other.

The application writes times in UTC.

## Tables

| Table                          | What one row is                                             |
| ------------------------------ | ----------------------------------------------------------- |
| `sessions`                     | One person's chat with the assistant.                       |
| `session_messages`             | One message of a chat; whether the model wrote a reply.     |
| `ai_calls`                     | One request to the AI model; its words are emptied later.   |
| `clients`                      | A customer's name and e-mail. Nothing writes it yet.        |
| `leads`                        | One possible sale.                                          |
| `conversations`                | One note in a lead's history.                               |
| `lead_events`                  | Who changed which detail of a lead, and when.               |
| `lead_ad_referrals`            | That a lead came from a certain ad.                         |
| `meta_lead_inbox`              | One lead sent by a Meta ad form, on its way to `leads`.     |
| `event_dates`                  | The details of one event date.                              |
| `event_signups`                | One person signed up to one event.                          |
| `tasks`                        | One task of the owner or the team.                          |
| `task_digest_subscriptions`    | Who gets the morning task list, and when.                   |
| `shopping_items`               | One item on the shopping list.                              |
| `settings`                     | The on and off switches (a single row).                     |
| `business_settings`            | One saved version of the business's settings.               |
| `instruction_defaults`         | One version of one instruction text.                        |
| `instruction_overrides`        | An instruction text the business edited, or has reset.      |
| `instruction_override_history` | One save or reset of such an edit.                          |
| `operator_customer_mode`       | A team member who asked to be treated as a customer.        |
| `notification_deliveries`      | A reminder, summary, stop or turn-limit notice marked sent. |
| `inbound_messages`             | The id of each received message, so none is answered twice. |
| `owner_requests`               | What a customer asked to have passed on to the owner.       |
| `contact_suppressions`         | A number the application must not contact.                  |

`ai_calls` has a partial index, `ai_calls_with_words_idx`, by date over the calls
whose words are not yet emptied: the removal of old words takes its batches from
it.

## When something is deleted

- A chat takes its messages and AI calls with it.
- A lead takes its history notes and ad referrals with it. Event sign-ups stay
  and lose the link.
- A lead that has a record of changes (`lead_events`) cannot be deleted until
  that record is removed.

## What stays when a lead is deleted

The row in `meta_lead_inbox` stays. It is not linked to the lead by the
database, so it keeps the old lead id and the answers the person typed into the
ad form. Chats, `clients`, sign-ups and blocked numbers are kept by phone number
and stay as well. To erase a person altogether, use the command below.

## To erase a person

In the repository, with the settings of `.env.local`:

```bash
npm run build -w @sasha/business-config -w @sasha/db
npm run person:erase -w @sasha/assistant -- 972500000021
```

On a built copy: `node apps/assistant/dist/erase-person.js 972500000021`.

That only counts: it says how many rows of each table would go. Add `--confirm`
to erase them, all in one transaction. `050-000-0021` is read as the Israeli
number `972500000021`; write any other country's number with its code.

It erases the chats with their messages and AI calls, the remembered details,
leads with exactly that number (spaces and signs aside, one leading `0` read as
Israeli) with their history, the rows of Meta ad forms, sign-ups, requests to the
owner, tasks the number created or owns, received messages not yet answered and
the marks of sent notices. A lead that stays but had this number before loses
that one detail of its record of changes.

The count run also shows the stored number of each matched lead and remembered
customer. A lead or ad form number that only has the same last nine digits (for
example another country's) is not erased: it is listed with its stored number. If
it is the same person, run the command again with that number.

It keeps `contact_suppressions`, so that a person who asked not to be written to
still is not. The number of a team member in the settings in force is refused.

It does not look for the person inside free text of others (a task, a note on
another lead, the team's own chats with the assistant), and it does not reach
ids of answered messages, older saved versions of the settings, backups, logs or
other services. A customer who writes "delete my number" is only no longer
written to: nothing is erased.

## Phone numbers

In every table but `leads`, the database refuses a phone number that is not
digits only, starting with a country code (`972500000021`, not `050-...` or
`+972...`). `leads.phone` holds the number as a person or an ad form wrote it,
because the country is not known there.
`meta_lead_inbox.field_data` also keeps the number as the person typed it into
the ad form. `notification_deliveries` also accepts
two words that are not numbers: `owed` and `__telegram__`.

## Repeats the database refuses

One row per chat key, customer phone, team member in customer mode, morning list
subscriber, blocked number, event date, sign-up id, Meta lead id, ad referral
message id, normalised shopping item name in each list, and recipient and key
in `notification_deliveries`. The application normalises the item name; the
database only compares what was written.

## Repeats the database does not refuse

The application has to prevent these.

- Two leads with the same phone. The application's
  `createLeadUnlessPhoneExists` looks first; the database does not stop it.
- The same WhatsApp message stored twice. Nothing here knows its message id.
- The same calendar slot booked twice. There is no table of bookings; the
  calendar is the record.
- One person signed up twice to one event under two sign-up ids.
