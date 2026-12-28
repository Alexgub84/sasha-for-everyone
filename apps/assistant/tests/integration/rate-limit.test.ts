/** Over a message limit: one "write again" sentence, and stop still works. */
import { isSuppressed } from "@sasha/db/contact-suppressions";
import { setFeatureSwitches } from "@sasha/db/settings";
import { jsonSchema } from "ai";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";
import { FIXED_MESSAGES } from "../../src/messages.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import type { BotModule } from "../../src/modules/types.js";
import {
  CUSTOMER,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

const OTHER = "972500000022";
const OWNER = "972500000001";
let outside: Outside;
let running: Running;

const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
const times = (text: string, to = CUSTOMER) =>
  sentTo(to).filter((t) => t === text).length;
const received = (text: string, to = CUSTOMER) =>
  vi.waitFor(() => expect(sentTo(to)).toContain(text), { timeout: 3_000 });
const quiet = () => new Promise((r) => setTimeout(r, 300));
const stopped = (n = CUSTOMER) => isSuppressed(running.database.db, n);
const { tooFast, stopped: confirmed } = FIXED_MESSAGES;

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  vi.useRealTimers();
  await running?.stop();
  vi.unstubAllGlobals();
});

describe.each([
  ["per sender", "RATE_LIMIT_PER_SENDER_MAX"],
  ["in all", "RATE_LIMIT_GLOBAL_MAX"],
])("a message limit %s", (_, limit) => {
  it("gives one sentence for five messages over it, and takes stop", async () => {
    running = await startAssistant({ env: { [limit]: "1" } });
    await running.say("שלום");
    await received("Happy to help.");
    for (let i = 0; i < 5; i++) await running.say(`ועוד ${i}`);
    await received(tooFast.he);
    await running.say("stop");
    await received(confirmed.en);
    await quiet();
    expect(times(tooFast.he)).toBe(1);
    expect(sentTo(CUSTOMER)).toHaveLength(3);
    expect(await stopped()).toBe(true);
    expect(outside.asked).toHaveLength(1);
  });
});

it("over the limit a person hears once, and stop still works", async () => {
  running = await startAssistant({ env: { RATE_LIMIT_PER_SENDER_MAX: "1" } });
  await running.say("hello");
  await received("Happy to help.");
  await running.say("are you there?");
  await running.say("hello??");
  await received(tooFast.en);
  await running.say("please stop");
  await received(confirmed.en);
  await running.say("stop");
  await running.say("start");
  await running.say("and now?");
  await quiet();
  expect(sentTo(CUSTOMER)).toEqual([
    "Happy to help.",
    tooFast.en,
    confirmed.en,
  ]);
  expect(await stopped()).toBe(true);
  expect(outside.asked).toHaveLength(1);
});

const sessionRows = () =>
  running.database.sql`select * from sessions order by key`;

it("over the limit no session is made for a number that has none", async () => {
  running = await startAssistant({ env: { RATE_LIMIT_GLOBAL_MAX: "1" } });
  await running.say("hello");
  await received("Happy to help.");
  const before = await sessionRows();
  await running.say("hello", OTHER);
  await received(tooFast.en, OTHER);
  await quiet();
  expect(await sessionRows()).toHaveLength(before.length);
});

it("over the limit the sender's session is left as it was", async () => {
  running = await startAssistant({ env: { RATE_LIMIT_PER_SENDER_MAX: "1" } });
  await running.say("hello");
  await received("Happy to help.");
  // The turn saves the session once more after its answer has gone out.
  await settled();
  await running.database.sql`update sessions set instance_id = 'gone'`;
  const before = await sessionRows();
  await running.say("again");
  await received(tooFast.en);
  await quiet();
  expect(await sessionRows()).toEqual(before);
});

it("holds a team member's stop to the limits like any message", async () => {
  running = await startAssistant({ env: { RATE_LIMIT_PER_SENDER_MAX: "1" } });
  await running.say("hello", OWNER);
  await received("Happy to help.", OWNER);
  await running.say("stop", OWNER);
  await received(tooFast.en, OWNER);
  await quiet();
  expect(outside.asked).toHaveLength(1);
  expect(await stopped(OWNER)).toBe(false);
});

it("says it again in the next window, and to each sender", async () => {
  vi.useFakeTimers({ toFake: ["Date"] });
  running = await startAssistant({ env: { RATE_LIMIT_PER_SENDER_MAX: "1" } });
  for (const from of [CUSTOMER, OTHER]) {
    await running.say("hello", from);
    await running.say("again", from);
    await running.say("and again", from);
    await received(tooFast.en, from);
  }
  vi.setSystemTime(Date.now() + 61_000);
  await running.say("hello");
  await running.say("again");
  await vi.waitFor(() => expect(times(tooFast.en)).toBe(2));
  await quiet();
  expect(times(tooFast.en)).toBe(2);
  expect(times(tooFast.en, OTHER)).toBe(1);
});

it("says it in both languages under a picture over the limit", async () => {
  running = await startAssistant({ env: { RATE_LIMIT_PER_SENDER_MAX: "1" } });
  await running.say("hello");
  await received("Happy to help.");
  await running.receive({ type: "image" });
  await received(`${tooFast.he}\n\n${tooFast.en}`);
  expect(outside.asked).toHaveLength(1);
});

it("keeps a stop sent right after another message", async () => {
  running = await startAssistant({ env: { INBOUND_DEBOUNCE_MS: "200" } });
  await running.say("hello");
  await running.say("stop");
  await running.say("what are your hours?");
  await received(confirmed.en);
  await vi.waitFor(() => expect(sentTo(CUSTOMER)).toHaveLength(3), {
    timeout: 3_000,
  });
  expect(await stopped()).toBe(true);
  expect(sentTo(CUSTOMER)).toEqual([
    "Happy to help.",
    confirmed.en,
    "Happy to help.",
  ]);
  expect(outside.asked).toHaveLength(2);
  expect(outside.asked[0]!.last).not.toContain("stop");
});

/** A module that has one person's conversation: the owner answers by hand. */
const byHand: BotModule = {
  id: "sample",
  version: "1.0.0",
  dataSchema: z.object({}),
  promptOrder: 60,
  channels: ["customer"],
  toolNames: { customer: ["sample_tool"] },
  systemPromptFragment: () => null,
  turnContext: () => null,
  tools: () => ({
    sample_tool: { inputSchema: jsonSchema({ type: "object" }) },
  }),
  start: () => ({
    intercept: async ({ message }) =>
      message.from === CUSTOMER ? "silence" : false,
  }),
};

const settled = () =>
  vi.waitFor(
    async () => {
      const open = await running.database
        .sql`select 1 from inbound_messages where done_at is null`;
      expect(open).toHaveLength(0);
    },
    { timeout: 10_000 }
  );
async function sayAll(...texts: string[]): Promise<void> {
  for (const text of texts) {
    await running.say(text);
    await settled();
  }
}

describe("no sentence where she is silent on purpose", () => {
  it("says nothing over the limit while the AI is switched off, and takes stop", async () => {
    running = await startAssistant({ env: { RATE_LIMIT_PER_SENDER_MAX: "1" } });
    await setFeatureSwitches(running.database.db, {
      aiConversationEnabled: false,
    });
    await sayAll("hello", "are you there?", "hello??");
    await quiet();
    expect(sentTo(CUSTOMER)).toEqual([]);
    await running.say("stop");
    await received(confirmed.en);
    expect(sentTo(CUSTOMER)).toEqual([confirmed.en]);
    expect(await stopped()).toBe(true);
  });

  it("says nothing over the limit to a person answered by hand, and takes stop", async () => {
    const business = exampleBusiness("garden-care");
    running = await startAssistant({
      env: { RATE_LIMIT_PER_SENDER_MAX: "1" },
      deps: {
        modules: [...ALL_MODULES, byHand],
        business: {
          ...business,
          enabledModules: new Map([...business.enabledModules, ["sample", {}]]),
        },
      },
    });
    await sayAll("hello", "are you there?", "hello??");
    await quiet();
    expect(sentTo(CUSTOMER)).toEqual([]);
    const kept = await running.database
      .sql`select content from session_messages`;
    expect(kept.map((r) => r["content"])).toEqual(["hello"]);
    await running.say("stop");
    await received(confirmed.en);
    expect(sentTo(CUSTOMER)).toEqual([confirmed.en]);
    expect(await stopped()).toBe(true);
    // Another person, not held, still hears it.
    await running.say("hello", OTHER);
    await running.say("again", OTHER);
    await received(tooFast.en, OTHER);
  });

  it("says nothing over the limit in the pause after the reply limit, and takes stop", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    running = await startAssistant({
      env: { RATE_LIMIT_PER_SENDER_MAX: "2", AI_MAX_TURNS_PER_SESSION: "1" },
    });
    await sayAll("hello", "and the second thing");
    expect(sentTo(CUSTOMER)).toHaveLength(2);
    await sayAll("are you there?", "hello??");
    await quiet();
    expect(sentTo(CUSTOMER)).toHaveLength(2);
    await running.say("stop");
    await received(confirmed.en);
    expect(sentTo(CUSTOMER)).toHaveLength(3);
    expect(await stopped()).toBe(true);
    // Once the pause has ended the sentence is said again.
    await running.database
      .sql`update notification_deliveries set sent_at = sent_at - make_interval(mins => 61)`;
    vi.setSystemTime(Date.now() + 61_000);
    await running.say("one");
    await running.say("two");
    await running.say("three");
    await received(tooFast.en);
  });
});
