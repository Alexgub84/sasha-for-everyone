/** The built app answering messages, on a real Postgres. */
import { addSuppression, isSuppressed } from "@sasha/db/contact-suppressions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FIXED_MESSAGES } from "../../src/messages.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import type { BotModule, Shared } from "../../src/modules/types.js";
import type { IChannelClient } from "../../src/services/channel/types.js";
import {
  CUSTOMER,
  ENV,
  signedDelivery,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

const OWNER = "972500000001";
let outside: Outside;
let running: Running;

const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
/** Waits for the customer to have been sent this many messages. */
const replies = (n: number, to = CUSTOMER) =>
  vi.waitFor(() => expect(sentTo(to)).toHaveLength(n), { timeout: 10_000 });
const quiet = () => new Promise((r) => setTimeout(r, 300));
/** A module that sends nothing itself and hands out what it was given. */
const reminders = (given: (shared: Shared) => void): BotModule => ({
  id: "reminders",
  version: "1",
  dataSchema: z.unknown(),
  promptOrder: 900,
  channels: [],
  toolNames: {},
  systemPromptFragment: () => null,
  start: (shared) => {
    given(shared);
    return {};
  },
});

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

describe("a message is answered", () => {
  it.each([
    ["garden-care", "כמה עולה גיזום?"],
    ["nail-salon", "Do you do gel nails?"],
    ["dentist", "אפשר תור לבדיקה?"],
  ])("as %s, and remembered the next day", async (business, text) => {
    running = await startAssistant({ business });
    outside.answers = [{ text: "First." }, { text: "Second." }];
    expect(await running.say(text)).toBe(200);
    await replies(1);
    await running.say(text);
    await replies(2);
    expect(sentTo(CUSTOMER)).toEqual(["First.", "Second."]);
    expect(outside.asked[0]!.last).toContain(`<user_message>${text}`);
    expect(JSON.stringify(outside.asked[1])).not.toContain("undefined");
    const { sql } = running.database;
    // The record is written after the reply is sent.
    await vi.waitFor(async () => {
      const calls = await sql`select response_text from ai_calls order by id`;
      expect(calls.map((c) => c["response_text"])).toEqual([
        // A message in Latin letters is asked about its language first.
        ...(/[a-z]/i.test(text) ? ["en"] : []),
        "First.",
        "Second.",
      ]);
    });
  });

  it("once, when Meta delivers it twice", async () => {
    running = await startAssistant();
    const message = { type: "text", text: { body: "שלום" } };
    await running.receive(message, "wamid.same");
    await running.receive(message, "wamid.same");
    await replies(1);
    await quiet();
    expect(outside.asked).toHaveLength(1);
  });

  it("in order, when two arrive at once from one person", async () => {
    running = await startAssistant();
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    outside.answers = [{ text: "One.", before: () => held }, { text: "Two." }];
    await running.say("ראשון");
    await vi.waitFor(() => expect(outside.asked).toHaveLength(1));
    await running.say("שני");
    await quiet();
    expect(outside.asked).toHaveLength(1);
    release();
    await replies(2);
    expect(sentTo(CUSTOMER)).toEqual(["One.", "Two."]);
  });

  it("with only the three core tools when no other module is on", async () => {
    running = await startAssistant();
    await running.say("שלום");
    await replies(1);
    expect(outside.asked[0]!.tools.sort()).toEqual([
      "end_conversation",
      "pass_request_to_owner",
      "record_stop_request",
    ]);
  });

  it("not at all to a delivery with a wrong signature", async () => {
    running = await startAssistant({ env: { META_APP_SECRET: "another" } });
    expect(await running.say("שלום")).toBe(200);
    await quiet();
    expect([outside.asked, outside.sent]).toEqual([[], []]);
  });
});

describe("what cannot be read", () => {
  it.each(["image", "document", "location"])(
    "%s gets an honest answer and no model call",
    async (type) => {
      running = await startAssistant();
      await running.receive({ type, [type]: { id: "m1" } });
      await replies(1);
      expect(sentTo(CUSTOMER)[0]).toContain(FIXED_MESSAGES.unreadable.he);
      expect(outside.asked).toHaveLength(0);
    }
  );

  it("is said once for an album, and a reaction gets nothing", async () => {
    running = await startAssistant();
    await running.receive({ type: "reaction" });
    await running.receive({ type: "image" });
    await running.receive({ type: "image" });
    await replies(1);
    await quiet();
    expect(outside.sent).toHaveLength(1);
  });

  it("asks to type when voice notes are not set up", async () => {
    running = await startAssistant();
    await running.receive({ type: "audio", audio: { id: "a1" } });
    await replies(1);
    expect(sentTo(CUSTOMER)[0]).toContain(FIXED_MESSAGES.voice.he);
    expect(outside.asked).toHaveLength(0);
  });

  it("answers a voice note that was heard as if typed", async () => {
    running = await startAssistant({
      env: { TRANSCRIPTION_API_KEY: "test-key" },
    });
    outside.transcript = "מתי אתם פתוחים";
    await running.receive({ type: "audio", audio: { id: "a1" } });
    await replies(1);
    expect(outside.asked[0]!.last).toContain("מתי אתם פתוחים");
  });
});

describe("asking to stop", () => {
  it.each([
    ["stop writing to me", "start", FIXED_MESSAGES.stopped.en],
    ["תפסיקו לשלוח לי הודעות", "תחזרו לשלוח לי", FIXED_MESSAGES.stopped.he],
  ])("%s", async (stop, again, confirmation) => {
    // The channel as the app hands it to every later sender.
    let channel!: IChannelClient;
    running = await startAssistant({
      deps: {
        modules: [
          ...ALL_MODULES,
          reminders((shared) => (channel = shared.channelClient)),
        ],
      },
    });
    const { db } = running.database;
    const unasked = () =>
      channel.sendCustomerNotice(`${CUSTOMER}@c.us`, "reminder", {
        templateName: "t",
        params: [],
        lang: "he",
      });
    await running.say(stop);
    await replies(1);
    expect(sentTo(CUSTOMER)).toEqual([confirmation]);
    expect(outside.asked).toHaveLength(0);
    expect(await isSuppressed(db, CUSTOMER)).toBe(true);
    await replies(1, OWNER);

    expect((await unasked()).success).toBe(false);
    expect(sentTo(CUSTOMER)).toEqual([confirmation]);

    // Said again: no second confirmation and no second notice to the owner.
    await running.say(stop);
    await quiet();
    // A question afterwards is answered; unasked messages stay off.
    await running.say("what are your hours?");
    await replies(2);
    expect(sentTo(OWNER)).toHaveLength(1);
    expect((await unasked()).success).toBe(false);

    await running.say(again);
    await replies(3);
    expect((await unasked()).success).toBe(true);
    await replies(4);
  });

  it("does not take an ordinary sentence for it", async () => {
    running = await startAssistant();
    await running.say("can you stop by tomorrow?");
    await replies(1);
    expect(outside.asked).toHaveLength(1);
    expect(await isSuppressed(running.database.db, CUSTOMER)).toBe(false);
  });

  it("does not touch the owner's number", async () => {
    running = await startAssistant();
    await running.say("stop", OWNER);
    await replies(1, OWNER);
    expect(await isSuppressed(running.database.db, OWNER)).toBe(false);
  });

  it("sends nothing unasked when the list cannot be read", async () => {
    let channel!: IChannelClient;
    running = await startAssistant({
      deps: {
        modules: [
          ...ALL_MODULES,
          reminders((shared) => (channel = shared.channelClient)),
        ],
      },
    });
    await addSuppression(running.database.db, CUSTOMER, "test");
    await running.database.sql`drop table contact_suppressions`;
    const result = await channel.sendCustomerNotice(`${CUSTOMER}@c.us`, "x", {
      templateName: "t",
      params: [],
      lang: "he",
    });
    expect(result.success).toBe(false);
    expect(outside.sent).toEqual([]);
  });
});

describe("limits and switches", () => {
  it("tells a sender over the limit to write again", async () => {
    running = await startAssistant({
      env: { RATE_LIMIT_PER_SENDER_MAX: "1" },
    });
    await running.say("שלום");
    await running.say("שוב");
    await replies(2);
    await quiet();
    expect(sentTo(CUSTOMER)).toContain(FIXED_MESSAGES.tooFast.he);
    expect(outside.asked).toHaveLength(1);
  });

  it("stops calling the model at the turn limit", async () => {
    running = await startAssistant({ env: { AI_MAX_TURNS_PER_SESSION: "1" } });
    await running.say("שלום");
    await replies(1);
    await running.say("שוב");
    await replies(2);
    expect(sentTo(CUSTOMER)[1]).toBe(FIXED_MESSAGES.turnLimit.he);
    expect(outside.asked).toHaveLength(1);
  });

  it("is silent when the AI conversation is switched off", async () => {
    running = await startAssistant();
    await running.database
      .sql`insert into settings (ai_conversation_enabled) values (false)`;
    await running.say("שלום");
    await quiet();
    expect([outside.asked, outside.sent]).toEqual([[], []]);
  });

  it("holds back a reply that shows her tools", async () => {
    running = await startAssistant();
    outside.answers = [{ text: "I will call end_conversation now." }];
    await running.say("hello there");
    await replies(1);
    expect(sentTo(CUSTOMER)).toEqual([FIXED_MESSAGES.busy.en]);
  });

  it("starts a new conversation after a goodbye", async () => {
    running = await startAssistant();
    outside.answers = [{ tool: "end_conversation" }, { text: "Bye." }];
    await running.say("להתראות מילהמיוחדת");
    await replies(1);
    await running.say("עוד שאלה");
    await replies(2);
    expect(JSON.stringify(outside.asked.at(-1))).not.toContain("מילהמיוחדת");
    expect(sentTo(CUSTOMER)[0]).toBe("Bye.");
  });

  it("knows a returning customer by name", async () => {
    running = await startAssistant();
    await running.database
      .sql`insert into clients (phone, name) values (${CUSTOMER}, ${"Rina"})`;
    await running.say("שלום");
    await replies(1);
    expect(outside.asked[0]!.system).toContain("Rina");
  });

  it("sends a fixed notice in a language the business does not take", async () => {
    running = await startAssistant();
    await running.say("สวัสดี");
    await replies(1);
    expect(outside.asked).toHaveLength(0);
  });

  it("logs a failed delivery without the number", async () => {
    running = await startAssistant();
    await running.app.inject(
      signedDelivery({
        statuses: [
          {
            id: "wamid.x",
            status: "failed",
            recipient_id: CUSTOMER,
            errors: [{ code: 131047, title: "window" }],
          },
        ],
      })
    );
    expect(running.log.join("")).toContain("131047");
    expect(running.log.join("")).not.toContain(CUSTOMER);
  });
});

describe("when something is down", () => {
  const SECRET_WORDS = "my-private-question";

  const nothingPrivate = () => {
    const log = running.log.join("");
    for (const secret of [
      SECRET_WORDS,
      "private-answer",
      CUSTOMER,
      "Rina Sela",
      ENV.META_WEBHOOK_VERIFY_TOKEN,
    ]) {
      expect(log).not.toContain(secret);
    }
  };

  it("says it is busy when the database is gone, and logs why", async () => {
    running = await startAssistant();
    await running.database.drop();
    expect(await running.say(SECRET_WORDS)).toBe(200);
    await replies(1);
    expect(sentTo(CUSTOMER)).toEqual([FIXED_MESSAGES.busy.en]);
    expect(running.log.join("")).toMatch(/failed \(code/);
    nothingPrivate();
  });

  it("still sends the answer when the database dies after it", async () => {
    running = await startAssistant();
    outside.answers = [
      { text: "Here you are.", before: () => running.database.drop() },
    ];
    await running.say(SECRET_WORDS);
    await replies(1);
    await quiet();
    expect(sentTo(CUSTOMER)).toEqual(["Here you are."]);
    nothingPrivate();
  });

  it("says it is busy when the model hangs", async () => {
    const business = (
      await import("../helpers/outside-world.js")
    ).exampleBusiness("garden-care");
    running = await startAssistant({
      deps: {
        business: {
          ...business,
          modelTimeLimits: { perCallSeconds: 0.2, totalSeconds: 0.5 },
        },
      },
    });
    outside.answers = Array(6).fill({ hang: true });
    await running.say(`${SECRET_WORDS} שלום`);
    await replies(1);
    expect(sentTo(CUSTOMER)).toEqual([FIXED_MESSAGES.busy.he]);
    nothingPrivate();
  });

  it("logs no words and no number on an ordinary turn", async () => {
    running = await startAssistant({ env: { LOG_LEVEL: "debug" } });
    outside.answers = [{ text: "private-answer" }];
    await running.say(SECRET_WORDS);
    await replies(1);
    await running.app.inject(
      `/webhook/meta?hub.mode=subscribe&hub.challenge=1&hub.verify_token=${ENV.META_WEBHOOK_VERIFY_TOKEN}`
    );
    await running.app.inject("/webhook/meta?hub.verify_token=wrong");
    await quiet();
    expect(running.log.join("")).toContain("webhook verification refused");
    nothingPrivate();
  });
});

describe("a caption under a picture or a file", () => {
  it.each(["image", "document"])(
    "under %s is read, and she says she cannot see it",
    async (type) => {
      running = await startAssistant();
      await running.receive({
        type,
        [type]: { id: "m1", caption: "can you fix this hedge?" },
      });
      await replies(1);
      expect(outside.asked[0]!.last).toContain("can you fix this hedge?");
      expect(outside.asked[0]!.last).toContain("you cannot see it");
      expect(sentTo(CUSTOMER)).toEqual([
        `${FIXED_MESSAGES.unseen.en}\n\nHappy to help.`,
      ]);
    }
  );
});

describe("a tapped button", () => {
  it("is read as what the person said", async () => {
    running = await startAssistant();
    await running.receive({
      type: "interactive",
      interactive: {
        type: "button_reply",
        button_reply: { id: "b1", title: "כן, מתאים לי" },
      },
    });
    await replies(1);
    expect(outside.asked[0]!.last).toContain("כן, מתאים לי");
  });
});

describe("the length of an answer", () => {
  it("is limited by the setting on the real app", async () => {
    running = await startAssistant({ env: { AI_MAX_ANSWER_TOKENS: "222" } });
    await running.say("שלום");
    await replies(1);
    expect(outside.asked[0]!.maxTokens).toBe(222);
  });
});
