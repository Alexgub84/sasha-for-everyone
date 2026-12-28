/** Over a message limit: one "write again" sentence, and stop still works. */
import { isSuppressed } from "@sasha/db/contact-suppressions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXED_MESSAGES } from "../../src/messages.js";
import {
  CUSTOMER,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

const OTHER = "972500000022";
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
