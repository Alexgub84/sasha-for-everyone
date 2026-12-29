/**
 * A picture, a file and a voice note that cannot be heard follow the silence of
 * a text message: none is answered while the AI conversation is switched off or
 * in the hour after the reply limit.
 */
import { setFeatureSwitches } from "@sasha/db/settings";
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
/** Every message taken in has been dealt with, so silence can be judged. */
const settled = () =>
  vi.waitFor(
    async () => {
      const open = await running.database
        .sql`select 1 from inbound_messages where done_at is null`;
      expect(open).toHaveLength(0);
    },
    { timeout: 10_000 }
  );
const quiet = () => new Promise((r) => setTimeout(r, 300));
/** To a person whose language is not known yet: Hebrew, then English. */
const both = (m: { he: string; en: string }) => `${m.he}\n\n${m.en}`;

const PICTURE = { type: "image", image: { id: "p1" } };
const FILE = { type: "document", document: { id: "d1" } };
// No transcription key is set: the note cannot be heard.
const VOICE = { type: "audio", audio: { id: "v1" } };

async function receive(
  message: Record<string, unknown>,
  from = CUSTOMER
): Promise<void> {
  expect(await running.receive({ ...message, from })).toBe(200);
  await settled();
  await quiet();
}
async function say(text: string): Promise<void> {
  await running.say(text);
  await settled();
}

const switchedOff = async (): Promise<void> => {
  running = await startAssistant();
  await setFeatureSwitches(running.database.db, {
    aiConversationEnabled: false,
  });
};
/** The customer has two replies: the answer and the sentence of the limit. */
const inThePause = async (): Promise<void> => {
  running = await startAssistant({ env: { AI_MAX_TURNS_PER_SESSION: "1" } });
  await say("hello there");
  await say("and the second thing");
  expect(sentTo(CUSTOMER)).toHaveLength(2);
};

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

describe("while the AI conversation is switched off", () => {
  it("a picture gets no sentence while the AI conversation is switched off", async () => {
    await switchedOff();
    await receive(PICTURE);
    expect(sentTo(CUSTOMER)).toEqual([]);
  });

  it("a file gets no sentence while the AI conversation is switched off", async () => {
    await switchedOff();
    await receive(FILE);
    expect(sentTo(CUSTOMER)).toEqual([]);
  });

  it("an unheard voice note gets no sentence while the AI conversation is switched off", async () => {
    await switchedOff();
    await receive(VOICE);
    expect(sentTo(CUSTOMER)).toEqual([]);
  });
});

describe("in the hour of silence after the reply limit", () => {
  it("a picture gets no sentence in the pause after the reply limit", async () => {
    await inThePause();
    await receive(PICTURE);
    expect(sentTo(CUSTOMER)).toHaveLength(2);
    // Another person, in no pause, still hears it.
    await receive(PICTURE, OTHER);
    expect(sentTo(OTHER)).toEqual([both(FIXED_MESSAGES.unreadable)]);
  });

  it("a file gets no sentence in the pause after the reply limit", async () => {
    await inThePause();
    await receive(FILE);
    expect(sentTo(CUSTOMER)).toHaveLength(2);
  });

  it("an unheard voice note gets no sentence in the pause after the reply limit", async () => {
    await inThePause();
    await receive(VOICE);
    expect(sentTo(CUSTOMER)).toHaveLength(2);
    // Once the pause has ended the sentence is said again.
    await running.database
      .sql`update notification_deliveries set sent_at = sent_at - make_interval(mins => 61)`;
    await receive(VOICE);
    expect(sentTo(CUSTOMER)[2]).toBe(FIXED_MESSAGES.voice.en);
  });
});

describe("where she is not silent", () => {
  it("a picture, a file and an unheard voice note each get their sentence", async () => {
    running = await startAssistant();
    await receive(PICTURE);
    await receive(VOICE);
    await receive(FILE, OTHER);
    expect(sentTo(CUSTOMER)).toEqual([
      both(FIXED_MESSAGES.unreadable),
      both(FIXED_MESSAGES.voice),
    ]);
    expect(sentTo(OTHER)).toEqual([both(FIXED_MESSAGES.unreadable)]);
  });
});
