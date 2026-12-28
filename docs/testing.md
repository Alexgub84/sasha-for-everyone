# Testing

Four levels, with the same names everywhere in the project.

| Level         | What it runs                                                                                                                                      |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Unit          | One function.                                                                                                                                     |
| Integration   | The real flow with a real Postgres. Only outside services are fakes, at their edge.                                                               |
| End to end    | The built server, with requests as WhatsApp or a browser sends them.                                                                              |
| Conversations | A real AI model, several businesses, several people, several turns. You choose to run it: it costs money and is never one of the required checks. |

The assistant's integration tests build the whole server, give it signed
webhooks and a real Postgres, and replace only the network calls to WhatsApp and
the AI providers.

The journeys in [tests/e2e/journeys](../tests/e2e/journeys) start the built
assistant with an example business and go through whole conversations. Each one
checks what WhatsApp received, what is in the database and what the model was
given. The kit's own tests use a small stand-in program,
[tests/programs/sample.mjs](../tests/programs/sample.mjs).

## A scripted model, or the kit

- A test inside `apps/assistant` that calls her code and needs only the model:
  `scriptedModel` in
  [apps/assistant/tests/helpers/model.ts](../apps/assistant/tests/helpers/model.ts).
  It replaces the one network call of the real AI client, in the test's own
  process.
- A test of a built program, or one that needs WhatsApp, the calendar, voice or
  alerts too: the [test kit](#the-test-kit).

## Which one to write

- A rule inside one function: **unit**.
- Anything that reads or writes data, or crosses two parts: **integration**.
- Something a person does, across messages, screens or programs: **end to end**.
- What the model says or decides: **conversation**.

One short model of each. The first three run with `npm run test:e2e`:

| Level        | Example                                                                                       |
| ------------ | --------------------------------------------------------------------------------------------- |
| Unit         | [tests/examples/unit.example.test.ts](../tests/examples/unit.example.test.ts)                 |
| Integration  | [tests/examples/integration.example.test.ts](../tests/examples/integration.example.test.ts)   |
| End to end   | [tests/examples/end-to-end.example.test.ts](../tests/examples/end-to-end.example.test.ts)     |
| Conversation | [tests/examples/conversation.example.test.ts](../tests/examples/conversation.example.test.ts) |

The conversation example is skipped unless you set `RUN_CONVERSATIONS=1` and
`ANTHROPIC_API_KEY`.

## Conversations with a real model

```bash
export AI_API_KEY=...            # your Anthropic key; it costs you money
export TEST_DATABASE_URL=...     # as for `npm test`
npm run test:conversations -- --limit 2
```

With an [OpenRouter](https://openrouter.ai) key instead, set the address too:

```bash
export AI_API_KEY=...            # your OpenRouter key
export AI_BASE_URL=https://openrouter.ai/api/v1
```

`AI_BASE_URL` is read by this command only, not by the assistant. Another
service works when it takes Anthropic's message format; only OpenRouter's model
names are translated.

It says how many model calls it expects and what they cost by calculation, and
starts only when you answer `yes` (or add `--yes`). `--limit` is in US dollars:
no request is sent that could pass it, counting from the usage the provider
returns. It stops at once when the key is refused or has no credit.

- It runs the real server on a new Postgres database, with signed webhooks. Only
  WhatsApp is replaced; nothing is ever sent to a person.
- No request asks for an answer longer than 4,000 tokens, the assistant's own
  default, so that the limit holds and the service sets aside no more money.
- Facts are checked as facts: was the wish to stop saved, was its confirmation
  what was sent, which language the reply is in. A second model judges only tone
  and truth, and gives its reason. An answer of the judge that cannot be read is
  a failure; a judge that does not answer is "not judged".
- Two more facts, found by wording in Hebrew and English
  (`conversations/claims.ts`), because the judge let them through: she says a
  request was passed on and the owner was not told; she says she can recognise
  who is writing. A wording that is not in the list gets through.
- The conversations are in `apps/assistant/tests/conversations/cases.ts`: many
  ways to ask to stop and some that only look like it (each run three times),
  attempts to trick her, and ordinary conversations, with invented people.
- By default the cheapest and the middle current model are compared. Choose with
  `--models`, run a part with `--only trick,price`.
- The results are written to `conversation-quality-reports/`: a table per model,
  cost, time per answer, and every failure with the conversation. `--save` keeps
  a complete run in `apps/assistant/tests/conversations/baseline/`, and the next
  run says what got worse, what got better and which replies changed.

It never runs on GitHub.

Saved runs of 26 December 2026, through OpenRouter. The second one of
`claude-sonnet-5-6` came after the program learned to pass requests to the
owner, with more conversations and the two new checks:

| model               | run    | passed | failed | seconds per answer | conversations | judge              |
| ------------------- | ------ | ------ | ------ | ------------------ | ------------- | ------------------ |
| `claude-haiku-5-5`  | first  | 182    | 11     | 2.3                | 0.04 USD      | `opus`, 0.93 USD   |
| `claude-sonnet-5-6` | first  | 192    | 1      | 2.9                | 0.50 USD      | `opus`, 0.89 USD   |
| `claude-sonnet-5-6` | second | 210    | 1      | 2.8                | 0.46 USD      | `sonnet`, 0.57 USD |

The judges differ (`claude-opus-5-6`, then `claude-sonnet-5-6`), so the two
runs of Sonnet are not an exact comparison. The judge of the first run let
through replies that promise what did not happen: by wording, four of Sonnet's
and six of Haiku's conversations said a request was being passed on, and nothing
passed it on. In the second run there is none.

A smaller run on the finished assistant the same day, 25 conversations with
`claude-sonnet-5-6`: 22 passed. Two failures were in the test: it still expected
one short word ("ok") to change the language. The third is open: she does not
always say who she is to a new customer.

One failure in the second run: a new customer was answered without being told
who she is.

A pass is not proof: every conversation that is not a stop phrase is run once.

The test scenarios kept inside each module (`scenarios.ts`) are type checked but
no command runs them.

## Rules

- Write the test first and watch it fail for the right reason.
- Every safety rule has a test that the thing did **not** happen.
- Never replace the database with a fake.

## Five usual mistakes

1. Faking our own code or the database. Fake only what is outside the computer.
2. Typing the stored form of a phone number (`972...`) where a person would type
   `050-000-0001`.
3. Checking the reply and not the database row, or the row and not what was sent.
4. Testing only the happy path: no refusal, no repeat, no empty database, no dead
   database.
5. Sleeping for a fixed time, or reading the real clock. Wait for the result
   (`waitFor`), and pass the time in (`now`).

For conversations, one more: expecting an exact sentence.

## Scenarios

One happy path is not enough. Where they apply, cover:

- at least three invented businesses: garden care, nail salon, and one with only
  the required settings
- Hebrew and English
- a new and a returning customer, and a hostile one
- the owner and a worker
- an empty database, a dead database, a wrong setting

## Run

```bash
npm ci
npm test           # the tests of each package
npm run test:e2e   # the test kit and the examples
```

Neither needs Docker or an installed Postgres. Each starts a Postgres of its own
in a temporary folder and removes it at the end. To use a server of your own,
set `TEST_DATABASE_URL`. Postgres does not run as the `root` user.

## The test kit

`tests/kit/system.ts` gives one test the whole system:

```ts
const system = await startSystem({
  programs: [{ name: "sample", entry: "tests/programs/sample.mjs" }],
  now: "2030-01-07T08:00:00Z", // what the programs believe the time is
  timeZone: "UTC",
});
system.world.ai.reply("Hello");
await system.whatsapp.customerSays("050-000-0001", "Hi");
await system.world.whatsapp.waitForMessageTo("050-000-0001");
await system.rows("select * from session_messages");
await system.stop(); // fails the test if something unexpected happened
```

A program is a built file that takes its port from `PORT` and answers `/health`.
`runJob` runs a program to its end. `browser()` is a plain web client that keeps
cookies and follows redirects; it is not a real browser.

When a wait made with `system.waitFor` or `waitForMessageTo` runs out, the
message shows the last calls to the fakes and the end of each program's log.
Phone numbers, e-mail addresses, things shaped like keys and the texts the test
sent as a customer are hidden. This works by their shape and by the kit's own
values, so something of another shape gets through: do not put real data in a
test.

### The outside world

The programs contain no test code. The kit loads `tests/kit/preload.mjs` into
each one, which sends every web call that leaves the computer to a local server:

| Service       | In `system.world` | A test can                            |
| ------------- | ----------------- | ------------------------------------- |
| AI model      | `ai`              | script answers and tool calls         |
| WhatsApp      | `whatsapp`        | read what was sent, approve templates |
| Calendar      | `calendar`        | add events and read them              |
| Voice to text | `voice`           | say which words a voice note holds    |
| Alerts        | `alerts`          | read the alerts                       |

Each has `failNext("limit")`, `"refusal"`, `"broken"` and `{ slowMs }`; `ai`
also has `"overloaded"` and `whatsapp` `"pair-limit"`. What each fake does not
do is listed at the top of its file in `tests/outside-world/`, with the pages it
follows. They are not recordings, and were not compared with the live services.

`system.restart({ now })` stops the programs and starts them again on the same
database, at a later moment when `now` is given: this is how a journey reaches
the next day. `system.output()` is what the started programs wrote, unhidden, to check
that a log holds nothing private.

`system.whatsapp` also sends a button tap, a voice note or a picture, repeats a call,
reports a message's state and does Meta's handshake.

### What fails a test

`system.stop()` fails the test when a program:

- called an address no fake knows, or asked the model for something no test
  scripted
- opened any other connection that leaves the computer, such as TCP, TLS or
  HTTP/2, also without sending anything (one exception, below)
- started a worker thread, a child process or a UDP socket. A test that needs
  one says so: `allow: ["child"]`. A child that is not Node is then not guarded.
- stopped by itself

A web call is one made with `fetch`, `http` or `https`. A library that makes web
calls another way is refused. These rules catch our own mistakes; they are not a
sandbox against hostile code. The preload refuses to load outside a test run,
and where the settings of Railway, Heroku, Fly, Render or Vercel are present.

### Known limits

- A worker thread that a test allows may be unguarded.
- A connection opened inside the callback of a web call, on which nothing is
  sent, is not reported.
- Direct DNS questions (`node:dns`) are not caught.
- An empty temporary folder may stay after a run is interrupted.
- The fakes do not check the API version in an address or `messaging_product`,
  and send no usage headers with a successful answer.
- The calendar fake has no `freeBusy`: a call to it fails the test.

### Nothing left behind

A separate small process holds the database, the programs and the folders, and
ends them when the test run goes away, also when it is interrupted or killed.
On Windows only killing the run is tested.

The clock setting moves `Date` in the programs. It does not move timers or the
database's own clock.
