/**
 * Which language she answers in, when the model cannot be asked, when a
 * business speaks one language, after a wish for one, and after a short word.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FIXED_MESSAGES } from "../../src/messages.js";
import {
  CUSTOMER,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type ModelAnswer,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

let outside: Outside;
let running: Running;
const quiet = () => new Promise((r) => setTimeout(r, 300));
const texts = () => outside.sent.map((m) => m.text);
const replies = (n: number) =>
  vi.waitFor(() => expect(outside.sent).toHaveLength(n), { timeout: 10_000 });

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

const OUTAGES: [string, ModelAnswer][] = [
  ["529", { status: 529 }],
  ["400", { status: 400 }],
  ["a hang", { hang: true }],
];

async function startWithShortLimits(business = "garden-care") {
  running = await startAssistant({
    deps: {
      business: {
        ...exampleBusiness(business),
        modelTimeLimits: { perCallSeconds: 0.2, totalSeconds: 0.5 },
      },
    },
  });
}

describe.each(OUTAGES)("a new person while the model gives %s", (_n, down) => {
  it.each([
    ["Hello, do you prune olive trees?", FIXED_MESSAGES.busy.en],
    ["שלום, אתם גוזמים עצי זית?", FIXED_MESSAGES.busy.he],
  ])("is told once she is busy: %s", async (text, busy) => {
    await startWithShortLimits();
    outside.down = down;
    await running.say(text);
    await replies(1);
    await quiet();
    expect(texts()).toEqual([busy]);
  });
});

describe("a detection that failed", () => {
  it("is tried again on the next message", async () => {
    running = await startAssistant();
    outside.down = { status: 400 };
    await running.say("Hello, do you prune olive trees?");
    await replies(1);
    outside.down = null;
    await running.say("Hello again, do you?");
    await replies(2);
    expect(texts()[1]).toBe("Happy to help.");
  });

  it("takes the default when the business does not speak the letters", async () => {
    await startWithShortLimits("dentist");
    outside.down = { status: 400 };
    await running.say("Hello, can I book a checkup?");
    await replies(1);
    expect(texts()).toEqual([FIXED_MESSAGES.busy.he]);
  });
});

const THAI = "สวัสดีครับ เปิดกี่โมง";

describe("the question which language", () => {
  it("names only the business's own languages", async () => {
    running = await startAssistant({ business: "nail-salon" });
    await running.say(THAI);
    await replies(1);
    expect(texts()[0]).toContain("English or Hebrew");
    expect(texts()[0]).toContain("אנגלית או עברית");
    expect(texts()[0]).not.toMatch(/Russian|Arabic|רוסית|ערבית/);
  });

  it.each([THAI, "Hello, can I book a checkup?", "Привет, вы открыты?"])(
    "is never asked by a business with one language: %s",
    async (text) => {
      running = await startAssistant({ business: "dentist" });
      await running.say(text);
      await replies(1);
      expect(texts()).toEqual(["Happy to help."]);
      expect(outside.asked[0]!.last).toContain("Answer this message in Hebrew");
    }
  );

  it.each([
    ["stop", FIXED_MESSAGES.stopped.he],
    ["unsubscribe", FIXED_MESSAGES.stopped.he],
  ])("a one-language business confirms %s in it", async (text, said) => {
    running = await startAssistant({ business: "dentist" });
    await running.say(text);
    await vi.waitFor(() =>
      expect(outside.sent.filter((m) => m.to === CUSTOMER)).toHaveLength(1)
    );
    expect(outside.sent.find((m) => m.to === CUSTOMER)!.text).toBe(said);
  });

  it("a one-language business says it cannot open a picture in it", async () => {
    running = await startAssistant({ business: "dentist" });
    await running.receive({
      type: "image",
      image: { id: "1" },
      from: CUSTOMER,
    });
    await replies(1);
    expect(texts()).toEqual([FIXED_MESSAGES.unreadable.he]);
  });
});

const EN = "Hello, when are you open?";
const HE = "שלום, מה שעות הפתיחה?";

/** The language the model was told to answer each message in. */
async function converse(
  messages: string[],
  options: Parameters<typeof startAssistant>[0] = {}
): Promise<string[]> {
  running = await startAssistant(options);
  for (const [i, text] of messages.entries()) {
    await running.say(text);
    await replies(i + 1);
  }
  return outside.asked
    .map((a) => /Answer this message in (\w+)\./.exec(a.last)?.[1])
    .filter((name): name is string => name !== undefined);
}

describe("a message of short acknowledgements only", () => {
  it.each([
    [HE, "ok", "Hebrew"],
    [HE, "thanks, great! 👍", "Hebrew"],
    [HE, "Thank you, bye", "Hebrew"],
    [HE, "yes 10", "Hebrew"],
    [EN, "תודה", "English"],
    [EN, "כן, סבבה. אוקיי!", "English"],
    [EN, "לא מעולה ביי", "English"],
    [EN, "תודה רבה", "English"],
    [HE, "thank you very much!", "Hebrew"],
    [HE, "thanks a lot", "Hebrew"],
  ])("after %s, %s keeps %s", async (first, then, language) => {
    expect((await converse([first, then])).at(-1)).toBe(language);
  });
});

describe("any other message goes by most letters", () => {
  it.each([
    [EN, "מה המחיר", "Hebrew"],
    [EN, "כמה עולה", "Hebrew"],
    [HE, "how much", "English"],
  ])("after %s, %s is answered in %s", async (first, then, language) => {
    expect((await converse([first, then])).at(-1)).toBe(language);
  });
});

describe("an explicit wish for a language", () => {
  it.each([
    ["English please", HE, "English"],
    ["in English", HE, "English"],
    ["אפשר באנגלית", HE, "English"],
    ["Hebrew please", EN, "Hebrew"],
    ["can we continue in Hebrew please", EN, "Hebrew"],
    ["עברית בבקשה", EN, "Hebrew"],
    ["בעברית", EN, "Hebrew"],
    ["אפשר בעברית?", EN, "Hebrew"],
  ])(
    "%s wins and stays for the conversation",
    async (wish, other, language) => {
      // `other` is written in the language the person asked to leave.
      const said = await converse([other, wish, other]);
      expect(said.slice(1)).toEqual([language, language]);
    }
  );

  it("is heard in a first message", async () => {
    expect(await converse(["עברית בבקשה", EN])).toEqual(["Hebrew", "Hebrew"]);
  });

  it("gives way to a later wish", async () => {
    const said = await converse(["English please", "בעברית", EN]);
    expect(said).toEqual(["English", "Hebrew", "Hebrew"]);
  });

  it("for a language the business lacks changes nothing", async () => {
    const business = {
      ...exampleBusiness("garden-care"),
      supportedLangs: ["en", "ru"] as ["en", "ru"],
    };
    const said = await converse([EN, "עברית בבקשה", "Great, when?"], {
      deps: { business },
    });
    expect(said).toEqual(["English", "English", "English"]);
  });

  it("is not read into a sentence that only names a language", async () => {
    const said = await converse([HE, "I teach English", HE]);
    expect(said).toEqual(["Hebrew", "English", "Hebrew"]);
  });
});
