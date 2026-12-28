/** What changes from one message to the next: language, picture, introduction. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createPostgresClientStore } from "../../src/services/client-store/postgres.js";
import { buildApp } from "../../src/app.js";
import { parseConfig } from "../../src/config.js";
import { FIXED_MESSAGES } from "../../src/messages.js";
import { answerLang } from "../../src/utils/lang-detect.js";
import {
  CUSTOMER,
  ENV,
  exampleBusiness,
  signedDelivery,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

describe("the language of the answer", () => {
  it.each([
    ["Hi, how much is gel? תודה", "he", "en"],
    ["היי, אפשר quote על irrigation system לגינה שלי בבקשה?", "en", "he"],
    ["I want to ask about שיניים", "he", "en"],
    ["שלום hello", "he", "en"],
    ["אבגד abcd", "he", "he"], // a tie keeps the conversation's
    ["אבגד abcd", "en", "en"],
    ["👍 050 !!", "he", "he"],
    ["👍 050 !!", "en", "en"],
    ["ok", "ro", "ro"],
    ["Привет, сколько стоит?", "he", "ru"],
  ] as const)("%s (was %s): %s", (text, current, expected) => {
    expect(answerLang(text, current)).toBe(expected);
  });
});

let outside: Outside;
let running: Running;
const replies = (n: number) =>
  vi.waitFor(() => expect(outside.sent).toHaveLength(n), { timeout: 10_000 });

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

const BUSINESSES = ["garden-care", "nail-salon", "required-only"];

describe.each(BUSINESSES)("%s", (business) => {
  it("follows most letters of each message, and keeps it on a tie", async () => {
    running = await startAssistant({ business });
    await running.say("היי, מה שעות הפעילות? thanks");
    await replies(1);
    await running.say("Do you work on Friday? תודה");
    await replies(2);
    await running.say("👍");
    await replies(3);
    const last = outside.asked.map((a) => a.last);
    expect(last[0]).toContain("Answer this message in Hebrew.");
    expect(last[1]).toContain("Answer this message in English.");
    expect(last[2]).toContain("Answer this message in English.");
    expect(outside.asked[1]!.system).toContain("## Safety rules");
  });

  it.each([
    ["he", "מה זה הכתם הזה?", FIXED_MESSAGES.unseen.he],
    ["en", "what is this stain?", FIXED_MESSAGES.unseen.en],
  ])(
    "%s: says once that the picture cannot be seen, and tells the model",
    async (_lang, caption, notice) => {
      running = await startAssistant({ business });
      outside.answers = [{ text: "From the words only." }];
      await running.receive({
        type: "image",
        image: { id: "m1", caption },
        from: CUSTOMER,
      });
      await replies(1);
      expect(outside.sent[0]!.text).toBe(`${notice}\n\nFrom the words only.`);
      expect(outside.asked[0]!.last).toContain(
        "has already been told that you cannot see it: do not say it again"
      );
    }
  );
});

const FIRST = {
  en: "This is your first reply to this person.",
  he: "זו התשובה הראשונה שלך לאדם הזה.",
};
const HELLO = {
  en: "Hi, are you open on Friday?",
  he: "היי, אתם פתוחים בשישי?",
};
const introduced = (n: number): boolean =>
  Object.values(FIRST).some((first) => outside.asked[n]!.last.includes(first));
const tag = (field: string, value: string) =>
  `<data field="${field}">${value}</data>`;

/**
 * Before a restart: a message not yet marked done is answered again at the
 * next start.
 */
const markedDone = () =>
  vi.waitFor(async () => {
    const open = await running.database
      .sql`select 1 from inbound_messages where done_at is null`;
    expect(open).toHaveLength(0);
  });

describe("the introduction to a new customer", () => {
  it.each([
    [
      "garden-care",
      "he",
      [
        `שמך ${tag("personaName", "סשה")}, ואת עוזרת ה-AI של ${tag("operator", "תמיר")} בעסק ${tag("displayName", "שער ירוק טיפוח גינות")}`,
        "פתחי במשפט קצר אחד",
        "באותה תשובה, עני",
      ],
    ],
    [
      "garden-care",
      "en",
      [
        `your name, ${tag("personaName", "Sasha")}, and that you are ${tag("operator", "Tamir")}'s AI assistant at ${tag("displayName", "Green Gate Garden Care")}`,
        "took you for him",
      ],
    ],
    [
      "nail-salon",
      "he",
      ["ואת עוזרת ה-AI של", `חשבו שאת ${tag("operator", "שירה")} עצמה`],
    ],
    ["nail-salon", "en", ["took you for her"]],
    ["dentist", "he", ["ואתה עוזר ה-AI של", "פתח במשפט", "ענה"]],
    [
      "required-only",
      "he",
      [
        `את עוזרת ה-AI של ${tag("displayName", "העסק שלי")}`,
        "פתחי במשפט קצר אחד",
      ],
    ],
    [
      "required-only",
      "en",
      [`that you are the AI assistant of ${tag("displayName", "My Business")}`],
    ],
  ] as const)("%s in %s: is asked for", async (business, lang, expected) => {
    running = await startAssistant({ business });
    await running.say(HELLO[lang]);
    await replies(1);
    const { last } = outside.asked[0]!;
    expect(last).toContain(FIRST[lang]);
    for (const part of expected) expect(last).toContain(part);
    expect(last).not.toMatch(/undefined|operator">(?:the owner|בעל העסק)/);
  });

  it("is not asked for again in the same conversation", async () => {
    running = await startAssistant();
    await running.say(HELLO.en);
    await replies(1);
    await running.say("And on Sunday?");
    await replies(2);
    expect([introduced(0), introduced(1)]).toEqual([true, false]);
  });

  it("is asked for still when the first answer never came", async () => {
    running = await startAssistant();
    outside.answers = [{ status: 529 }, { status: 529 }, { status: 529 }];
    outside.answers.push({ status: 529 }, { status: 529 });
    await running.say(HELLO.en);
    await replies(1);
    await running.say("Hello?");
    await replies(2);
    expect(outside.sent[0]!.text).toBe(FIXED_MESSAGES.busy.en);
    expect(introduced(outside.asked.length - 1)).toBe(true);
  });

  it.each(["garden-care", "dentist"])(
    "%s: is not asked for with a returning customer",
    async (business) => {
      running = await startAssistant({ business });
      await createPostgresClientStore({ db: running.database.db }).upsert(
        CUSTOMER,
        { name: "Rina" }
      );
      await running.say(HELLO.en);
      await replies(1);
      expect(introduced(0)).toBe(false);
    }
  );

  it("is not asked for after an earlier conversation, with nothing saved about the person", async () => {
    running = await startAssistant();
    await running.say(HELLO.en);
    await replies(1);
    await running.database.sql`update sessions set status = 'completed'`;
    await running.say("Me again");
    await replies(2);
    expect([introduced(0), introduced(1)]).toEqual([true, false]);
    expect(outside.asked[1]!.all).not.toContain(HELLO.en);
  });

  it("is not asked for after a restart in the middle of a conversation", async () => {
    running = await startAssistant();
    await running.say(HELLO.en);
    await replies(1);
    await markedDone();
    await running.app.close();
    const second = await buildApp({
      config: parseConfig(ENV),
      business: exampleBusiness("garden-care"),
      database: running.database,
      logStream: { write: () => {} },
    });
    await second.inject(
      signedDelivery({
        messages: [
          {
            from: CUSTOMER,
            id: "wamid.after.restart",
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: "text",
            text: { body: "And on Sunday?" },
          },
        ],
      })
    );
    await replies(2);
    await second.close();
    expect([introduced(0), introduced(1)]).toEqual([true, false]);
  });

  it("is not asked for when one of the team writes", async () => {
    running = await startAssistant();
    const [owner] = exampleBusiness("garden-care").team.phonesWithRole("admin");
    await running.say(HELLO.en, owner);
    await replies(1);
    expect(introduced(0)).toBe(false);
  });

  it.each([
    [
      "he",
      "היי, אני סשה, עוזרת ה-AI של תמיר בשער ירוק טיפוח גינות. כן, בשישי עד הצהריים.",
    ],
    [
      "en",
      "Hi, I'm Sasha, Tamir's AI assistant at Green Gate Garden Care. Yes, on Friday until noon.",
    ],
  ] as const)("%s: reaches the person whole", async (lang, reply) => {
    running = await startAssistant();
    outside.answers = [{ text: reply }];
    await running.say(HELLO[lang]);
    await replies(1);
    expect(outside.sent[0]!.text).toBe(reply);
  });
});

describe("a fixed reply is not the introduction", () => {
  it("language question, then the real answer, then a third message", async () => {
    running = await startAssistant();
    await running.say("สวัสดี");
    await replies(1);
    expect(outside.asked).toHaveLength(0);
    await running.say(HELLO.en);
    await replies(2);
    await running.say("And on Sunday?");
    await replies(3);
    expect([introduced(0), introduced(1)]).toEqual([true, false]);
  });

  it("unheard voice note, a restart, then a text", async () => {
    running = await startAssistant();
    await running.receive({
      type: "audio",
      audio: { id: "v1" },
      from: CUSTOMER,
    });
    await replies(1);
    await markedDone();
    await running.app.close();
    const second = await buildApp({
      config: parseConfig(ENV),
      business: exampleBusiness("garden-care"),
      database: running.database,
      logStream: { write: () => {} },
    });
    await second.inject(
      signedDelivery({
        messages: [
          {
            from: CUSTOMER,
            id: "wamid.after.voice",
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: "text",
            text: { body: HELLO.en },
          },
        ],
      })
    );
    await replies(2);
    await second.close();
    expect(introduced(0)).toBe(true);
  });

  it("a pass-on that failed, so her words were dropped, then a text", async () => {
    running = await startAssistant();
    const [owner] = exampleBusiness("garden-care").team.phonesWithRole("admin");
    outside.refuses = [owner!];
    outside.answers = [
      { tool: "pass_request_to_owner", input: { request: "Call me back" } },
      { text: "I passed it on." },
    ];
    await running.say("Ask Tamir to call me back");
    await replies(1);
    expect(outside.sent[0]!.text).not.toContain("I passed it on.");
    await running.say("And on Sunday?");
    await replies(2);
    expect(introduced(outside.asked.length - 1)).toBe(true);
  });

  it("a picture with no words, then a text", async () => {
    running = await startAssistant();
    await running.receive({
      type: "image",
      image: { id: "m1" },
      from: CUSTOMER,
    });
    await replies(1);
    await running.say(HELLO.en);
    await replies(2);
    expect(introduced(0)).toBe(true);
  });

  it("but her answer to words under a picture is one", async () => {
    running = await startAssistant();
    await running.receive({
      type: "image",
      image: { id: "m1", caption: HELLO.en },
      from: CUSTOMER,
    });
    await replies(1);
    await running.say("And on Sunday?");
    await replies(2);
    expect([introduced(0), introduced(1)]).toEqual([true, false]);
  });

  it.each([
    ["a reply held back by the filter", ["I will end_conversation now."]],
    ["two replies with forbidden words", ["Use the tool.", "The tool again."]],
  ])("%s became the busy message, then a text", async (_name, texts) => {
    running = await startAssistant();
    outside.answers = texts.map((text) => ({ text }));
    await running.say(HELLO.en);
    await replies(1);
    expect(outside.sent[0]!.text).toBe(FIXED_MESSAGES.busy.en);
    await running.say("And on Sunday?");
    await replies(2);
    expect(introduced(outside.asked.length - 1)).toBe(true);
  });

  it("but a rewritten reply that was sent is one", async () => {
    running = await startAssistant();
    outside.answers = [{ text: "Use the tool." }, { text: "Yes, on Friday." }];
    await running.say(HELLO.en);
    await replies(1);
    await running.say("And on Sunday?");
    await replies(2);
    expect(introduced(outside.asked.length - 1)).toBe(false);
  });

  it("stop, which she answers with no model, then a question", async () => {
    running = await startAssistant();
    await running.say("stop");
    await vi.waitFor(() =>
      expect(outside.sent.map((m) => m.to)).toContain(CUSTOMER)
    );
    expect(outside.asked).toHaveLength(0);
    const before = outside.sent.length;
    await running.say(HELLO.en);
    await replies(before + 1);
    expect(introduced(0)).toBe(true);
  });

  it("a wish to stop that the model heard, then a question", async () => {
    running = await startAssistant();
    outside.answers = [{ tool: "record_stop_request" }, { text: "Done." }];
    await running.say("no more messages from you please");
    await vi.waitFor(() =>
      expect(outside.sent.map((m) => m.to)).toContain(CUSTOMER)
    );
    const before = outside.sent.length;
    await running.say(HELLO.en);
    await replies(before + 1);
    expect(introduced(outside.asked.length - 1)).toBe(true);
  });

  it("keeps the mark in the database, away from the model and the log", async () => {
    running = await startAssistant();
    await running.say(HELLO.en);
    await replies(1);
    await running.say("And on Sunday?");
    await replies(2);
    // Her reply is marked after WhatsApp has taken it.
    await markedDone();
    const stored = await running.database
      .sql`select role, by_model from session_messages order by id`;
    expect(stored.map((r) => [r["role"], r["by_model"]])).toEqual([
      ["user", false],
      ["assistant", true],
      ["user", false],
      ["assistant", true],
    ]);
    const calls = await running.database.sql`select messages from ai_calls`;
    const seen = [
      ...outside.asked.map((a) => a.system + a.all),
      running.log.join(""),
      JSON.stringify(calls),
    ].join("");
    expect(seen).not.toMatch(/by_?model/i);
  });

  it("a reply WhatsApp refused, then one that arrives, then a third", async () => {
    running = await startAssistant();
    outside.refuses = [CUSTOMER];
    await running.say(HELLO.en);
    await vi.waitFor(
      () => expect(running.log.join("")).toContain("reply was not sent"),
      { timeout: 10_000 }
    );
    outside.refuses = [];
    await running.say("Hello?");
    await replies(1);
    await running.say("And on Sunday?");
    await replies(2);
    expect([introduced(1), introduced(2)]).toEqual([true, false]);
  });

  it("is asked for once when two messages come at once", async () => {
    running = await startAssistant();
    outside.answers = [
      {
        text: "one",
        before: () => new Promise<void>((done) => setTimeout(done, 500)),
      },
    ];
    await Promise.all([running.say(HELLO.en), running.say("And on Sunday?")]);
    await replies(2);
    expect([introduced(0), introduced(1)]).toEqual([true, false]);
  });

  it("an earlier conversation in which the model never answered", async () => {
    running = await startAssistant();
    outside.down = { status: 529 };
    await running.say(HELLO.en);
    await replies(1);
    outside.down = null;
    await running.database.sql`update sessions set status = 'completed'`;
    await running.say("Me again");
    await replies(2);
    expect(introduced(outside.asked.length - 1)).toBe(true);
  });

  const marked = async () =>
    (
      await running.database
        .sql`select content from session_messages where by_model`
    ).map((r) => r["content"]);

  it("marks her reply, not a fixed one written while it was being sent", async () => {
    running = await startAssistant();
    const real = globalThis.fetch;
    let release = (): void => {};
    let held: Promise<void> | undefined;
    vi.stubGlobal("fetch", async (input: unknown, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!held && url.endsWith("/messages") && url.includes("facebook")) {
        held = new Promise<void>((done) => (release = done));
        await held;
      }
      return real(input as string, init);
    });
    outside.answers = [{ text: "From the model." }];
    await running.say(HELLO.en);
    await vi.waitFor(() => expect(held).toBeDefined(), { timeout: 10_000 });
    await running.receive({
      type: "audio",
      audio: { id: "v1" },
      from: CUSTOMER,
    });
    await replies(1);
    release();
    await replies(2);
    await vi.waitFor(async () =>
      expect(await marked()).toEqual(["From the model."])
    );
  });

  it("marks nothing when her reply could not be written to the history", async () => {
    running = await startAssistant();
    await running.say("สวัสดี");
    await replies(1);
    await running.database.sql.unsafe(
      `create function refuse() returns trigger language plpgsql as
       $$ begin if new.role = 'assistant' then raise exception 'no'; end if;
       return new; end $$;
       create trigger refuse before insert on session_messages
       for each row execute function refuse();`
    );
    await running.say(HELLO.en);
    await replies(2);
    await running.say("And on Sunday?");
    await replies(3);
    expect(await marked()).toEqual([]);
    expect(introduced(outside.asked.length - 1)).toBe(true);
  });
});
