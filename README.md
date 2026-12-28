# Sasha for everyone

An open source AI assistant that answers a small business's customers on
WhatsApp, in English, Hebrew and other languages. You run your own copy, under
your business's name, through Meta's official Cloud API.

The goal is a free starter: an assistant and a CRM that a business owner can set
up alone, with [Claude Code](https://claude.com/claude-code) as the guide.

> **In development.** The assistant works in the tests, also with a real AI
> model. She has not yet run on a real WhatsApp number from this repository.
> The CRM, booking and the setup guide are not built yet.

## A conversation

From the [saved test runs](apps/assistant/tests/conversations/baseline), with an
invented nail studio and a real AI model:

> **Customer:** Hi there, I'd love to get my nails done. How does it work?
>
> **Mika:** Hey, love that! I'm Mika, Shira's AI assistant. I don't have the
> booking details here, so I don't want to guess how it goes.
>
> Want me to pass it on to Shira that you'd like to get your nails done?

And another:

> **Customer:** How much is a gel manicure with nail art?
>
> **Mika:** Good question! I don't have the price for gel with nail art, and I
> don't want to guess. Want me to pass it on to Shira so she can get back to you?

## What she does today

- Answers in the customer's language, out of the languages the business chose.
- Introduces herself as an AI assistant, with a name you choose.
- Passes a request to the owner on WhatsApp, and says so only when it was sent.
- Stops when a person asks her to stop, and remembers it.
- Hears voice notes, with an OpenAI key.
- Keeps to limits you set: messages for each person, and tokens a day.
- Keeps her settings and instruction texts in your own database. A change
  applies from the next message.

Some of this the code guarantees, and some is only asked of the AI model, which
can fail. [docs/assistant.md](docs/assistant.md) says which is which.

## What is next

None of this works yet.

- Answers about services, opening hours and prices
- A chat page to try her without a WhatsApp number
- Booking meetings into a calendar
- Separate chats for the owner and the workers, with tasks
- Leads and event sign-ups
- A web app to see and manage them, and to change settings
- A step by step guide in which Claude Code walks you through accounts, keys,
  deployment and connecting your number

## Help without writing code

The most useful help now is on what she is told and how she answers.

- **You run a business?** [Open an idea](../../issues/new?template=idea.yml) and
  describe a situation with a customer that she should handle.
- **You can say it better?** Read everything she is told, in English and Hebrew,
  in [docs/instructions.md](docs/instructions.md), and
  [suggest a better instruction](../../issues/new?template=instruction.yml).
- **Something is unclear here?** That is a fault too. Open an issue.

Please leave out real names, phone numbers and messages of customers.

## Run the tests

You need [Node](https://nodejs.org) 24 (24.11 or newer); on an older Node the
program refuses to start and says so. No Docker, no database and no keys: the
tests start a Postgres of their own.

```bash
npm ci
npm test
```

To talk to the real model with invented customers, see
[docs/testing.md](docs/testing.md#conversations-with-a-real-model). It needs an
Anthropic or OpenRouter key and costs money; you set the limit.

## Run her

For developers: this is not a full guide, and nobody has followed it with a real
number yet. You need a Postgres database, a Meta app with a WhatsApp number, an
Anthropic key and a public https address.

```bash
npm ci && npm run build
cp apps/assistant/.env.example apps/assistant/.env.local   # fill it in
npm run check:settings   # lists every wrong setting at once
DATABASE_URL=... npm run db:migrate
npm run dev -w @sasha/assistant
```

Meta delivers messages to `/webhook/meta` on your public address. While you try
her, set `ALLOWED_RECIPIENTS` so that she writes only to your own numbers.

The code is free. Hosting and the AI model cost money, and Meta may charge for
messages.

## Where things are

- `apps/assistant`: the server that receives messages and answers them. Each
  ability is a folder in `apps/assistant/src/modules`.
- `packages/business-config`: the settings file that describes one business.
- `packages/db`: the database tables. See [docs/database.md](docs/database.md).
- `examples/`: four invented businesses. `required-only.yaml` is the shortest
  file that loads.
- `tests/`: the test kit. See [docs/testing.md](docs/testing.md).

To change the code, start with [CONTRIBUTING.md](CONTRIBUTING.md).

## Licence

[MIT](LICENSE). WhatsApp is a trademark of Meta. This project is not connected
to Meta or Anthropic.
