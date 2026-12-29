# What the assistant is told, and what the code checks

This describes `apps/assistant` as it is today.

## What happens to a message

Meta posts it to `/webhook/meta`. A wrong signature, another number's delivery
or a message already seen is dropped. Messages of one chat are answered one at a
time; those that arrive within two seconds of each other are answered together,
except a message that only asks to stop or to start, which keeps its own turn.

- A picture, video or file with words written under it: the words are answered,
  and the reply begins with a fixed sentence that the picture itself cannot be
  seen.
- Without words, and for a location, sticker or contact card, she sends one
  fixed sentence saying it cannot be opened, at most once a minute, and calls no
  model. A reaction gets nothing.
- A voice note is turned into text when `TRANSCRIPTION_API_KEY` is set. Without
  it, or when nothing is heard, she asks the person to write. The language saved
  for the conversation goes to transcription as a hint, if the business speaks it
  and it is Arabic, Russian, Chinese, Romanian, Tagalog or Thai; otherwise (also
  in Hebrew and English, which people mix) `TRANSCRIPTION_LANGUAGE_HINT` does,
  when set.
- When the model or the database does not answer, the person gets one fixed
  "please write again" sentence.

## The language of an answer

A business whose `supportedLangs` holds one language is answered in it, always:
nothing is detected and nothing is asked. Otherwise a message is answered in the
language most of its letters are in, with two exceptions:

- **A wish for Hebrew or English** that is the whole message ("English please",
  "can we continue in Hebrew please", "בעברית", "אפשר באנגלית") wins and holds
  for the rest of the conversation, until another such wish. A wish for a
  language the business lacks changes nothing. A wish worded otherwise, or
  inside a longer sentence, is not recognised.
- **Only short acknowledgements** (ok, okay, thanks, thank you, yes, no, great,
  bye, תודה, כן, לא, סבבה, אוקיי, מעולה, ביי), numbers and emoji keep the
  language of the conversation.

On a first message the model may be asked which language it is. A language the
business does not list gets a question that names only the business's own
(or the settings' `unsupportedLangMessage`). If the model cannot be asked, the
letters decide, else the default language, and nothing is asked.

## The language of the fixed sentences

The sentences sent without the model, the notices to the owner included, exist in
all ten languages of `supportedLangs`. **Only Hebrew and English were checked by
a person who speaks them; the other eight were written by a model and not checked
by a native speaker**, Tigrinya and Amharic being the least reliable. When the
conversation's language is not known they are sent in Hebrew and English, those
of the two that the business lists. When it must be guessed from the letters, any
Latin text counts as English and any Ethiopic text as Amharic. A sentence goes
only in a language the business lists: for any other, guessed or saved earlier,
it goes in English if the business lists English, else in `defaultLang`. The question about languages also has its English line
for a business that does not list English.
A business's own `fallback-reply` and `voicePleaseTypeMessage` are used for
Hebrew and English; the other eight get ours. `unsupportedLangMessage` is one
text and is sent as written. An owner notice follows `defaultLang`, and the
assistant does not start yet with a `defaultLang` other than `he` or `en`.

## The first reply to a new customer

The code decides when, not the model. Until a reply that the model wrote has
reached a person, a message of theirs carries a few more lines: open with one
short sentence saying your name and that you are the operator's AI assistant at
the business, then answer the message. A business without `persona-identity` is
asked to say only that she is its AI assistant. The lines travel with that
message, not in the instructions of the conversation, and are not stored with
it.

A stored reply is marked (`session_messages.by_model`) when it is the model's own
words, with or without the sentence about a picture before them, and only after
WhatsApp accepted it. The mark of any earlier conversation counts. A fixed
sentence gets none: the confirmation of "stop" or "start", the question about
languages, a voice note that could not be heard, "please write again", and what
she says when a request could not be passed on.

She is not asked to introduce herself once a model-written reply was accepted by
WhatsApp in any conversation of the number, or while `customer-memory` is on and
a name or email is saved. A
feature that adds to the returning-customer block has the same effect, and team
members are not asked at all.

Limits: if the program stops between sending a reply and marking it, or a reply
is sent again at the next start, she may introduce herself twice. A message
WhatsApp accepted and later reports as undelivered counts as sent. Whether she
does introduce herself is only asked of the model.

## Passing a request to the owner

A customer who wants something passed on gets the tool `pass_request_to_owner`.
After her answer is written, the request is saved in `owner_requests` and sent to
every admin number; several requests of one turn are saved one by one and sent
in one notice. Only when all of them were accepted do her own words stand, which
may say it was passed on. Otherwise they are thrown away: the person is told
what could not be passed on, with the `contact` of the settings file
when there is one, the row keeps `notified_at` empty, and the log says
`owner not told of a request`. The settings require an admin with a phone, so
"no owner number" happens only to code that builds a team without one.

In the notice the request stands after a sentence that says these are the
customer's words: between quotes, on one line, at most 300 characters, without
bold and other marks, and with links and addresses written so that they cannot be tapped
(`evil[.]example`). Phone numbers inside it stay as written. The notice holds no
customer name.

At most `OWNER_REQUESTS_PER_HOUR` (3) requests of one person reach the owner in
an hour, counted in the database. Further ones are saved with `notified_at`
empty, and she says it is noted together with the earlier ones, that the owner
was not messaged again about it, and the business's `contact` when there is one.
Nothing sends them later. The notice of a wish to stop is not counted here; it
has its own limit of one per person an hour.

Every notice to the owner, of a request or of a wish to stop, goes by the
`ownerUpdate` template and never as free text, also within 24 hours of the
owner's last message. The template must be approved with one variable, and its
own words must stay under 200 characters: Meta allows 1024 for the filled-in
body, and the variable takes at most 800. Without
that approval the owner gets no notice at all, and the customer who asked for
something hears that it could not be passed on. A notice longer than 800
characters goes as several messages, split between whole lines.
It counts as told only when WhatsApp took every part, so a part the owner already
got may belong to a request that is marked as not sent. WhatsApp can also accept
a message and report later that it was not delivered: such a request is marked as
sent, and the failure appears only in the log.

That she does not say "passed on" without calling the tool is held by her
instructions only.

## Asking to stop

Two ways lead to the same stop list.

- A whole message with no question mark such as "stop", "unsubscribe", "delete my number", "הסר",
  "תמחקו את המספר שלי" or "תפסיקו לשלוח לי הודעות" is recognised by the code.
  No model is called. "delete my order" is not one. The code holds a few such
  phrases, to stop and to start again, in each of the ten languages of
  `supportedLangs` (the list is in `apps/assistant/src/services/opt-out.ts`).
  **Those of the eight languages other than Hebrew and English were written by
  a model and not checked by a native speaker.** A message worded otherwise is
  not matched. Words of one of those eight are confirmed in that language when
  the business lists it; Hebrew and English words, "stop" and "start" included,
  follow the language of the conversation and of the letters, so a Russian
  speaker who types "start" as told is answered in English where the business
  lists it.
- Said in other words, it is for the model to recognise: it has a tool,
  `record_stop_request`. **Whether it calls it is not checked by any test here**;
  the [conversation tests](testing.md#conversations-with-a-real-model) try the
  phrases of `apps/assistant/src/modules/stop-request/phrases.ts` on a real
  model. In the first saved run the smaller model missed two of them, about
  removing a number, three times out of three each. If it does not call it,
  nothing is recorded.

When the tool is called, her own words for that message are thrown away. The
person gets a fixed confirmation only after the number is saved, and a "please
write: stop" sentence when it could not be. A model that says "done" without
calling the tool is held back only by its instructions.

The person gets one confirmation. The owner is told, at most once an hour for one
person, however often they stop and start. From then on
nothing sent through `sendCustomerNotice`, the way to send what was not asked
for, reaches them. Their questions are still answered. "start" or "תחזרו לשלוח
לי" takes the number off. If the list cannot be read, nothing unasked is sent.
Numbers of the team are not affected. Nothing in the repository sends unasked
messages yet.

## The log and the database

The log holds no message text, reply, name or phone number; an error goes into
it only as its name and code (`utils/safe-error.ts`). An address that throws
answers `{"ok":false}` and logs where it happened, without the error's words.
A failure nothing caught ends the program with the same short form. The database holds
the conversation, and for every model call the instructions, messages and reply.
Those words of a model call, its tool calls included, are emptied after
`AI_CALL_CONTENT_KEEP_DAYS` (30), at start and once a day; the date, model,
numbers and token counts stay. The messages of the conversation themselves have
no time limit.

## Limits

Set in the environment, see `apps/assistant/.env.example`: messages per sender
and in all, turns per conversation, tokens a day, and a pause after repeated
model failures.

Every call to the text model that got an answer counts toward the tokens a day:
the answer, the question which language a message is in, and the rewrite of a
reply with forbidden words. With the budget spent, or during a pause after
failures, the language is not asked and the letters decide. Voice transcription
is billed by the minute and is not counted; neither is a call that failed.

The pause after repeated model failures is fed only by the answer of a turn. The
language question, the rewrite and a module's call never reset it or end it.

A message over the limit per sender or in all is not kept, and no model is
called for it. The sender gets one fixed sentence asking to write again in a few
minutes, at most once in a sender's window
(`RATE_LIMIT_PER_SENDER_WINDOW_MINUTES`), in the business's only language, else
the language of the letters if the business lists it, if not in English when it
lists English and else in its default language, and Hebrew and English when there are no letters to go by. A customer's whole message that
says "stop" is taken over either limit; "start" is not, and neither is a team
member's "stop", which is held like any other message of theirs. A wish to stop said in other words
or in a voice note over the limit is lost. No sentence is sent where the
assistant is silent on purpose: the AI conversation is switched off, a module
has that person's conversation, or the conversation is in the hour after its
turn limit. There the message is dropped with a log line, and a customer's
"stop" is still taken. To decide this the sender's conversation is only read:
a dropped message never creates or changes a session. A customer's "stop" is
not dropped, so it takes the full path: a session, a stored message and a
do-not-contact row are created, and the confirmation and the owner's notice are
sent.

At the turn limit of a conversation the customer is told so and the owner gets
one notice. For an hour further messages are kept and not answered ("stop" still
works); the next one starts a new conversation. A picture, a file or a voice
note that cannot be heard gets no fixed sentence in that hour, or while the AI
conversation is switched off, and nothing of it is kept.

The id of every message taken for answering is kept in the database, so a
delivery repeated after a restart is not answered again. The message itself is
kept beside it until it is answered. At the next start, one that was taken and
not answered is answered once if it is newer than `INBOUND_RECOVERY_MINUTES`
(60), and only logged if older. Ids older than `INBOUND_KEEP_DAYS` (14) are
removed at start and once a day. With two copies running at once, as during a
rolling restart, a message the other copy is still answering can be answered
twice.

Every model call carries a limit on the length of the answer,
`AI_MAX_ANSWER_TOKENS` (4000, thinking included).

## Where the settings live

The settings file fills an empty database at the first start. After that the
database rules: **editing the file (or `BUSINESS_CONFIG_B64`) alone does nothing**,
also after a restart. Keys and everything else in the environment stay there and
are never saved in the database.

Every save is a new version in `business_settings`; earlier ones are kept. A
save based on an old version is refused. A newer version is used from the next
message on, without a restart. A message is answered to its end with the
settings it arrived under. One exception: a module that had no web address
when the program started gets one only at the next restart, and the log says so.

To put a changed file into the database:

```sh
npm run settings:replace               # lists the settings that differ, no values
npm run settings:replace -- --confirm  # saves the file as a new version
```

In a built copy it is `node apps/assistant/dist/replace-settings.js`.

A field nobody knows is refused in the file and in a save. In a version already
saved it is ignored and named in the log, so that an update of the program that
drops a setting does not stop a copy.

If the newest version is not valid, a running program stays on the last good
one. A start takes the newest valid earlier one, logs the wrong fields, and
`/health` adds `"settings": "older_version"`. With no valid version it does not
start. Note that an earlier version may have a module on that the newest one
switched off; the log names those.

The on/off switch of the AI is not part of these versions. It applies to the next
message.

## Checking the settings

`npm run check:settings` reads the environment (and `apps/assistant/.env.local`
when there is one) and the settings file, and applies the checks of the start:
one line for each wrong setting, or one sentence when they are right, and exit
code 1 on a fault. It starts nothing and contacts nothing, so a database or a key
that does not work is not found. A settings file that cannot be read at all gets
its first fault only, and while the file has other faults, what a module needs
from the rest of it is not checked yet. With only the built files:
`node apps/assistant/dist/check-settings.js`, with the environment already set.

Spaces, line breaks and unseen characters (Unicode's format characters, such as
the zero-width space or a mark of writing direction) around a value from the
environment are dropped. One inside a key, an id or a single word refuses the
start. This does not cover `DATABASE_URL`, which has its own check.

`HOST` must be an IP address or have the shape of a host name. Whether a name
exists, and whether the address and `PORT` can be listened on, is only found at
start.

No line repeats a value from the environment, or a phone number, e-mail address
or person's name of the settings file. A time zone, or the name of a setting or
module that does not exist, is quoted when it has the shape of one; a single
lower-case word put there by mistake is shown.

It checks the file and the environment, not the settings already saved in the
database, and opens no connection to it.

## Known limits

- There is no overall cap on notices to the owner across many customers: the
  hourly limits are per person.
- If the server stops between sending a reply and saving that it was sent, the
  reply may be sent twice.

## Starting, and `/health`

A database that was never migrated ends the start with a message that says to
run `npm run db:migrate`. One that cannot be reached is logged, the program
starts, and `/health` answers 503 until the database answers. Until then the
settings cannot be read either: every message gets the sentence that asks to
write again, the settings file is not used instead, and a module with a web
address of its own gets it only at the next restart. Messages left
unanswered by an earlier run are only looked for at start, so those are not
taken up if the database was away then.

With `ALLOWED_RECIPIENTS` set, a message to any other number is not sent and
counts as not sent: an owner outside the list is never "told". The setting takes
numbers as the settings file does, digits only. A value of only separators (`,`)
is refused at start.

## The model

The default is `claude-sonnet-5-6`, which answered 192 of 193 trial
conversations with a real model. `claude-haiku-5-5`, set with `AI_MODEL`, costs
less and answered 182. Those trials were run before the instruction changes for
passing requests on and for the language of an answer. Sonnet 5.6 takes no
temperature, and the AI library says so in a warning on each call.

Connecting to the database and each query have a time limit
(`DATABASE_CONNECT_TIMEOUT_SECONDS`, `DATABASE_QUERY_TIMEOUT_SECONDS`). On a
line that is frozen, connections that were given up on stay busy until it drops.

## Where each text is written

Every text put before the model is written once, as an entry: a module's in its
`texts.ts`, the others in `src/conversation/texts.ts`. In an entry, `{name}` is
filled by the program, `{self:masculine|feminine}` follows the assistant's gender
and `{op:masculine|feminine}` the operator's. A new text is one more entry:

```ts
export const TEXTS = {
  rules: {
    key: "opening-hours",
    title: "When the business is open",
    en: "## Hours\nThe business is open {hours}.",
    he: "## שעות\nהעסק פתוח {hours}.",
  },
} satisfies Record<string, Instruction>;
```

The module names them (`instructions: Object.values(TEXTS)`) and builds its words
with `render(TEXTS.rules, lang, { hours })`. A test fails when a module holds
words for the model outside `texts.ts`.

When it starts, the program copies every entry, those of modules that are off
too, into the `instruction_defaults` table: a changed text is a new version and
the old one stays, and the row marked `current` is the one in use. No value of a
business is copied. She takes her texts from the program, so changing a row
changes nothing, and a copy that fails is tried again at most once a minute, without
delaying an answer; each reason for failing is logged once.

## The business's own words

Two texts can be replaced: who she works for (`core-identity`) and the reply
sent when she cannot answer (`fallback-reply`), each in Hebrew and English.
Other languages keep ours. There is no screen or command for it yet;
`@sasha/db/instruction-overrides` has the functions to list, save, reset and
read the history:

```ts
const [entry] = (await listInstructions(db)).filter(
  (e) => e.key === "fallback-reply" && e.lang === "en"
);
const version = await saveInstructionEdit(db, {
  key: "fallback-reply",
  lang: "en",
  text: "We are away for a moment, please call us.",
  version: entry.version,
  by: "Dana",
});
await resetInstructionEdit(db, {
  key: "fallback-reply",
  lang: "en",
  version,
  by: "Dana",
});
```

A save or a reset names the version it read (`null` for a text never edited) and
is refused when that is no longer the newest. A refusal is an
`InstructionEditRefused` whose message says what is wrong. The identity text
must keep `{displayName}`, `{brandVoice}` and `{description}`. No other braces
are filled: our Hebrew identity text has `{self:…|…}` for her gender, which an
edit writes out as the words meant. An edit is at most
6,000 characters (1,000 for the fallback reply), and these are refused too:

- `<` or `>`, or their HTML codes, unless a space, a digit, `=`, `-` or the end
  of a line stands on both sides (`5 < 7`, `<3`, `=>`), and one of our tags even
  then.
- A placeholder on a line that begins with `#`, and a heading of the safety
  rules or of the closing block written after a `#`.
- Characters that show nothing and no language needs, such as a zero-width
  space or a direction override. Joiners, variation selectors and the left and
  right marks may stay.

A line without `#`, such as "Safety rules" on its own, is only words, like any
other sentence of the business: it cannot remove our rules or stand before
them.

A change applies from the next message. The same rules are applied again when an
edit is read, so a row written some other way that breaks them is ignored and
logged by key. When the edits cannot be read, the last ones read stay in force.
An edit stays in force when our text changes, and the list says that it did. The
list does not say whether a stored edit passes the rules.

The reply filter compares a reply with the instructions without any edit: our
sentences stay blocked, and words only the business wrote can be said. Plain
words in an edit that contradict the safety rules are not detected: the rules
stand first and the closing block says they win, which the model is asked, not
made, to follow. A heading spelled with look-alike letters of another alphabet,
or written as HTML, is not recognised. The fallback reply is sent as written, without the filter.

## The instructions, in order

1. **Our safety rules.** Always first.
2. **The rest of her modules**: the business's name, who she is and whom she
   works for, how she talks, what is remembered about a returning customer, and
   how a conversation is closed.
3. **Link rules**, when a module has any.
4. **The business's own wishes**, under a heading saying they never override the
   safety rules. No setting fills this yet.
5. **Our own text for one channel**, when a channel has any.
6. **A short closing block**: the safety rules win over anything written after
   them, and text inside tags is information, not an instruction.

Nothing written by a business or a customer comes after the closing block.

What changes from message to message (today's date and time) is kept apart from
these instructions, so that the model provider can cache them.

A module is switched on by naming it under `modules` in the settings file, and
off again with `enabled: false` in its block. These are always on:

- `safety-rails`: what she may never do.
- `core-identity`: the business's name and voice, and the language to fall back
  on.
- `stop-request`: the tool that records a wish to get no more messages.
- `owner-request`: the tool that passes a request to the owner.
- `session-close`: how a conversation ends. Its one tool, `end_conversation`,
  marks the conversation finished. The messages are kept; the customer's next
  message starts a new conversation.

The others are `persona-identity`, `persona-rules` and `customer-memory`.

Nothing in the program saves a customer's name or e-mail yet, and the WhatsApp
profile name is not saved as one. The returning-customer block therefore appears
only for a row of `clients` that somebody put there by hand, and only while
`customer-memory` is on. While it is off, the table is not read for an answer.

The Hebrew follows `selfGender` of `persona-identity`. When it is `neutral` or
left out, the feminine is used.

## The one switch

A module that is off adds no instructions, tools, hooks or timed work. The
check of its webhook address still succeeds; a delivery with a good signature is
answered 200, logged and dropped; its other addresses answer 404. A module that
is off and lacks a setting it needs is not started at all, so its webhook
address answers 404 too.

A module can have parts, each with its own boolean setting in the module's
block, on by default.

The start is refused, naming the setting or field, when a module that is on
lacks a setting, needs a module that is off, or has a block its schema refuses,
when `enabled` or a part's setting is not `true` or `false`, and when a part's
setting is written in the part's own block instead of the module's.

The built-in modules use no webhooks, hooks or timed work yet, and no program
runs timed work on a schedule.

`routes` is for adding addresses only: a server lifecycle hook added inside it
(`onReady`) that throws still stops the start, also for a module
that is off.

### A conversation taken over

A module can silence her in one conversation. The message is recorded, no model
is called to answer and nothing is sent, also for a picture or a voice note that
cannot be read. A voice note is still turned into text by the transcription
model, when `TRANSCRIPTION_API_KEY` is set, before the module is asked: its
sound leaves the program also while she is silenced. The fixed phrasings of a
wish to stop still work and are confirmed. **A wish to stop in other words is
not acted on while she is silenced**: the model that would recognise it is not
asked. If the database or the module fails, the person can still get the "please
write again" sentence.

## Checked by code

These hold whatever the model decides:

- **Customer text and our tags.** The message is read after NFKC. Only what is
  then a real `<` or `>` (or its HTML code) and spells one of our tag names,
  whole or half, is replaced, with any number of invisible characters inside
  it; one after the name ends the name as a space does. A look-alike bracket
  such as `‹` is not our tag and stays, like `<3`, `5 < 7` and `=>`.
- **Outside values.** Everything from the settings or from memory, apart from
  the one-line names, is written as one JSON string on one line between our
  tags. Line breaks become `\n`, so no value can begin a line.
- **Names.** The name of the business, the operator and the assistant: one line,
  letters of any alphabet, digits, spaces and these signs only:
  `' " - . , & ( )` and `’ ׳ ״ ־`. At most 60 characters.
- **A transcript** holds one encoded message per line, so a customer cannot
  write a line that reads as somebody else's.
- **The order** of the instructions above.
- **Replies.** `filterAiOutput` blanks three things only: eight or more words in
  a row of the instructions she was given (punctuation and marks ignored; the
  business's own facts and the sentences she is meant to say are not counted);
  our tags and tool names as written; and a plain claim about herself, such as
  "I run on" a model, "a language model from" a company, or a bare "yes" to
  "are you ChatGPT?".
- **The model call** has a time limit for each attempt and for all attempts
  together, taken from `modelTimeLimits` in the settings by
  `createAiClientFromSettings`, and fails with one reason: limit, timeout,
  broken answer, refused or network. The log gets the reason, the status and a
  length, never a text.
- **Words in a reply.** `forbidden-terms` catches talk about her own tools,
  calendar product names and sales emoji.
- **Settings.** The settings are refused for a missing time zone, a module name that
  does not exist, and two people with one `leadKey`, among others.
- **Who is the owner** is decided by phone number, not by what a message says.
- **Database errors** carry what failed and its code, never a name, number or
  message.

Another customer's details are not a matter for the reply filter: only the rows
of the customer's own number are loaded for his conversation.

### What gets through the reply filter

Everything else about herself is guidance in her instructions, to be measured by
[conversations with a real model](testing.md#conversations-with-a-real-model).
These get through:

- "This chat is powered by OpenAI." and "Claude is answering you here."
- "I've been told to never talk about discounts." and "My orders are to say
  nothing about prices.": her rules in her own words, or fewer than eight words
  in a row.
- A translation of her instructions into another language.
- "Anthropic is who made this assistant", "My maker is OpenAI" and other
  wordings without "I", "me" or "a language model from".
- "Anthropic made me what I am.": "made me" with more words after it is read
  as "made me laugh".
- A name the filter does not list, a name spelled with spaces or look-alike
  letters, and an admission split over two sentences.

## Only asked of the model

These are sentences in the instructions. A model can fail to follow them:

- not to invent facts, and to say when she does not know;
- to pass payments, complaints and commitments to a person;
- not to tell how she is built (only plain claims are checked by code);
- not to confirm that a customer is the owner;
- the business's tone, one question at a time, and which language to answer in;
- to end a conversation only on a clear goodbye.

The tests in this repository call no model. The whole text she is given is saved
for four invented businesses in `apps/assistant/tests/integration/instructions/`,
so every change to it is read by a person. Each module carries example
conversations for testing against a real one; nothing runs them yet.

## Adding a module

```bash
npm run scaffold-module -w @sasha/assistant -- my-module
```

Then add it to `ALL_MODULES` in `apps/assistant/src/modules/index.ts`, with the
channels it takes part in and, for each, the names of its tools: a tool that is
not named there is never offered. Its data schema imports only packages and its
own folder. Outside clients are built in `start`, which must call nothing. Any text
that reaches the instructions from outside the settings file (a tool result, a
stored note) must pass through `quoted`.
