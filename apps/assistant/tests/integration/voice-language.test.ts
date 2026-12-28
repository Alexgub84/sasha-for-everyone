/** A voice note is transcribed with the conversation's language as a hint. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOMER,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

let outside: Outside;
let running: Running;

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

const replies = (n: number) =>
  vi.waitFor(
    () => expect(outside.sent.filter((m) => m.to === CUSTOMER)).toHaveLength(n),
    { timeout: 10_000 }
  );

const start = async (business = "garden-care", hint?: string) =>
  (running = await startAssistant({
    business,
    env: {
      TRANSCRIPTION_API_KEY: "test-key",
      ...(hint ? { TRANSCRIPTION_LANGUAGE_HINT: hint } : {}),
    },
  }));

const voice = async (words: string, answered: number) => {
  outside.transcript = words;
  expect(await running.receive({ type: "audio", audio: { id: "v1" } })).toBe(
    200
  );
  await replies(answered);
};

const saveLanguage = (lang: string) =>
  running.database.sql`update sessions set detected_lang = ${lang}`;

describe("a voice note", () => {
  it.each([
    ["Russian", "ru", "Здравствуйте, сколько стоит стрижка кустов?"],
    ["Arabic", "ar", "مرحبا، كم سعر تقليم الأشجار؟"],
  ])("in a %s conversation is heard as that", async (_, code, words) => {
    await start("garden-care", "he");
    await running.say(words);
    await replies(1);
    await voice(words, 2);
    expect(outside.hints).toEqual([code]);
  });

  it.each(["ar", "ru", "zh", "ro", "tl", "th"])(
    "gets the saved language %s as the hint",
    async (code) => {
      running = await startAssistant({
        env: { TRANSCRIPTION_API_KEY: "test-key" },
        // A business that answers in any language.
        deps: {
          business: {
            ...exampleBusiness("garden-care"),
            supportedLangs: undefined,
          },
        },
      });
      await running.say("Hello, how much is it?");
      await replies(1);
      await saveLanguage(code);
      await voice("How much is it?", 2);
      expect(outside.hints).toEqual([code]);
    }
  );

  it("is heard without the hint when the conversation cannot be read", async () => {
    await start();
    await running.say("Здравствуйте, сколько стоит стрижка кустов?");
    await replies(1);
    await running.database.sql`alter table sessions rename to sessions_away`;
    outside.transcript = "Сколько стоит?";
    await running.receive({ type: "audio", audio: { id: "v1" } });
    await vi.waitFor(() => expect(outside.hints).toEqual([null]), {
      timeout: 3_000,
    });
    // What is done with the words afterwards ends before the test does.
    await replies(2);
  });

  it("as a first message gets the setting's hint", async () => {
    await start("garden-care", "he");
    await voice("כמה עולה גיזום?", 1);
    expect(outside.hints).toEqual(["he"]);
  });

  it("as a first message gets no hint when none is set", async () => {
    await start();
    await voice("כמה עולה גיזום?", 1);
    expect(outside.hints).toEqual([null]);
  });

  it.each([
    ["Hebrew", "כמה עולה גיזום?"],
    ["English", "Hello, how much is it?"],
  ])(
    "in a %s conversation gets the setting's hint, or none",
    async (_, words) => {
      await start("garden-care", "ru");
      await running.say(words);
      await replies(1);
      await voice(words, 2);
      await running.stop();
      await start();
      await running.say(words);
      await replies(3);
      await voice(words, 4);
      expect(outside.hints).toEqual(["ru", null]);
    }
  );

  it.each([
    ["the business does not speak", "nail-salon", "ru"],
    ["the transcription does not take", "garden-care", "ti"],
  ])(
    "never gets a saved language %s: the setting's hint",
    async (_, business, saved) => {
      await start(business, "en");
      await running.say("Hello, how much is it?");
      await replies(1);
      await saveLanguage(saved);
      await voice("How much is it?", 2);
      expect(outside.hints).toEqual(["en"]);
    }
  );
});
