# Changelog

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Changed

- The development tools (`tsx`, `eslint` and its TypeScript packages,
  `prettier`, `lint-staged`) moved to their current versions. Nothing changes for
  a customer or the owner ([docs/fixes/15-upgrades.md](docs/fixes/15-upgrades.md),
  #15).
- The AI libraries moved to their current major versions. Nothing is meant to
  change for a customer or the owner. The providers are now sent some fields
  they were not sent before; this was never run against a real provider
  ([docs/fixes/15-upgrades.md](docs/fixes/15-upgrades.md), #15).
- The project runs on Node 24 (24.11 or newer) instead of Node 22. A copy on
  Node 22 gets a warning from `npm ci`, and the assistant and its commands
  refuse to start there, saying which Node is needed (#16).

### Added

- [docs/not-yet-used.md](docs/not-yet-used.md) lists the code that is present
  and not yet used. `npm run lint` now fails on new code that nothing calls
  unless it is listed there (#14).

### Fixed

- A whole message that asks to stop, or to start again, is now recognised in all
  ten languages instead of Hebrew and English, and stops without asking the
  model. The phrases of the eight new ones are not checked by a native speaker
  (#17).
- The sentences sent without the model, and the notices to the owner, now exist
  in all ten languages instead of Hebrew and English. The eight new ones are not
  checked by a native speaker. A sentence goes only in a language the business
  lists, else in English if listed, else in its default one (#17).
- With `customer-memory` off, a name or e-mail saved for a customer is no longer
  read, so it no longer stops the assistant from saying who she is. The
  documents now say that nothing in the program saves them yet (#13).
- What the model was told and answered in `ai_calls` is emptied after 30 days
  (`AI_CALL_CONTENT_KEEP_DAYS`); token counts stay. The messages of a
  conversation are still kept with no limit. The first start after updating
  empties the older calls, in batches. This cannot be undone without a backup:
  to keep them longer, set `AI_CALL_CONTENT_KEEP_DAYS` before updating. Run
  `npm run db:migrate` when updating (#10).
- The question which language a message is in, and the rewrite of a reply with
  forbidden words, now count toward the daily token budget and have their own
  rows in `ai_calls`. With the budget spent, the language is no longer asked
  (#11).

### Added

- `npm run person:erase -w @sasha/assistant -- <phone>`: erases one person from
  the database, except the list of numbers not to contact. Without `--confirm`
  it only counts the rows and shows the matched numbers. A lead whose number
  only has the same last nine digits is not erased, and is listed.
- Indexes for what is read on every message, so that answering does not slow
  down as the history grows. Run `npm run db:migrate` when updating.
- `docs/fixes`: one page for each fault that was fixed. `npm test` fails when a
  page is incomplete or the test it names is gone or switched off.
- `docs/instructions.md`: everything the model is told, on one page a person can
  read, made by `npm run docs:instructions`, and an issue form to suggest a
  better wording.
- A business can replace two texts in its own words, the one on who she works
  for and the reply sent when she cannot answer, through functions of
  `@sasha/db`; there is no screen yet. Run `npm run db:migrate` when updating.
- Every text put before the model is copied into the database at the start, with
  its version, so that it can be read there.
- The business's settings are kept in the database, one version for each save.
  The settings file fills an empty database at the first start; after that
  editing it does nothing, and `npm run settings:replace` puts a changed file in.
  A saved change applies from the next message without a restart. Run
  `npm run db:migrate` when updating.
- A field no module knows is refused in the settings file.
- `npm run check:settings`: every wrong setting of the environment, the settings
  file and the modules at once, without starting or contacting anything. The
  start lists them all too.
- Spaces and line breaks around a value from the environment are dropped, and a
  space inside a key or an id is refused.
- A module part's setting written in the part's own block is refused.
- A voice note is transcribed with the language of its conversation as a hint,
  except Hebrew and English.
- A wrong setting is named without repeating a phone number, e-mail address or
  name from the settings file.
- A `PORT` above 65535 and a `TRANSCRIPTION_LANGUAGE_HINT` that is not two
  letters are refused. Unseen characters around a key are removed, and inside it
  refused.
- One entry and one switch for every module: a module that is off adds nothing,
  one that is on without what it needs stops the start and names the setting,
  and a module can silence the assistant in one conversation.
- A route that throws, and a failure nothing caught, write no number or name to
  the log or the answer.
- The business settings package: a yaml file for one business, loaded from a file
  or an environment variable, with messages that name each wrong setting, what is
  wrong and a right value.
- Invented example businesses.
- The database package: one migration that creates every table and adds no rows,
  `npm run db:migrate` to apply it, and a page describing the tables.
- A test kit: `npm run test:e2e` starts a Postgres without Docker and runs built
  programs against local stand-ins for the AI model, WhatsApp, the calendar,
  voice to text and alerts. `npm test` needs no Postgres of your own. The testing guide shows one example of each level.
- A private data check that accepts this repository's own address.
- Automatic checks for types, lint, tests, secrets, private data and vulnerable
  dependencies.
- The assistant's core: how her instructions are put together, the safety rules
  and the guards around them, her memory, the AI client and six modules.
- End to end journeys of the built assistant: whole conversations for three
  example businesses, in Hebrew and English.
- Passing a customer's request to the owner: saved, sent to the owner, and said
  to be passed on only when it was. An optional `contact` setting is given when
  it was not.
- A new customer is told her name and whose AI assistant she is: she is asked
  to until a reply the model wrote has been sent.
- Messages record whether the model wrote them. The first migration was made
  anew, so a local database made earlier must be dropped and created again.
- Asking to remove or delete one's number is a wish to stop.
- Each message is answered in the language most of its letters are in.
- A message taken and not answered is answered at the next start, once, if it is
  recent. Old message ids are removed.
- A limit on the length of every model answer (`AI_MAX_ANSWER_TOKENS`). The
  default model is now Claude Sonnet 5.6.
- She never says she can recognise or check who a person is.
- A failed language detection asks nobody to choose a language; a business with
  one language never asks. A wish for Hebrew or English holds for the
  conversation, short acknowledgements keep its language, and every other
  message is answered in the language of most of its letters.
- The owner hears of a person's wish to stop at most once an hour. A request
  over the hourly limit is said to be noted and not sent again, with the
  business's contact. An `ALLOWED_RECIPIENTS` of only separators is refused.
- The owner's notice quotes a customer's words under its own heading, with no
  marks or tappable links. Several requests in one turn all reach it. At most
  `OWNER_REQUESTS_PER_HOUR` per person.
- A send dropped by `ALLOWED_RECIPIENTS` is a failed send, and a number written
  any other way than digits is refused at start.
- A database with no tables ends the start; an unreachable one makes `/health`
  answer 503.
- The running assistant: a signed WhatsApp webhook, one answer at a time per
  chat, voice notes when a transcription key is set, an honest reply to pictures,
  files and locations, a request to stop, said in fixed or free words, that is kept on the send path,
  words written under a picture, no second answer after a restart, time limits
  on the database, limits,
  and a log without message text or phone numbers.
- `npm run test:conversations`: conversations with a real model, run by hand,
  with a calculated cost, a yes, a spending limit and a comparison with the last
  saved run.

### Changed

- A name of the business, its operator or the assistant is one short line with
  no markdown.
- The settings file must now name a time zone, and two people cannot share a
  `leadKey`.

### Fixed

- A message over a rate limit is no longer met with silence: the sender is asked
  once to write again, and a customer's "stop" is taken also over the limit and
  when sent right after another message. A team member's "stop" is held by the
  limits like any other message. No such sentence is sent while the AI
  conversation is switched off or a module has the person's conversation, or in
  the hour after the reply limit.

- At the reply limit of a conversation the customer is told so and the owner gets
  one notice, instead of the sentence for an outage. After an hour the next
  message starts a new conversation.
- A notice to the owner always goes by the `ownerUpdate` template, never as free
  text first, and a long one goes as several messages of at most 800 characters instead of being
  cut. Approve the template before updating, with under 200 characters of its own
  words: without it the owner gets no notice.
- The reply filter also blocks her saying she is a wrapper around or a version
  of a named model, or was created or developed by its company, in English and
  Hebrew.
- A `DATABASE_URL` pasted with spaces or a line break around it is accepted. One
  with a space or a line break inside is refused.
- The migration check also fails on a journal entry with no `.sql` file.
