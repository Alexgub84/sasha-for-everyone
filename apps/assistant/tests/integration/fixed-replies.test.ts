/**
 * The sentences sent without asking the model, in every language a business can
 * choose. The wording of the languages other than Hebrew and English is not
 * checked by a native speaker; this checks only that it is there, is not
 * English and is in the right letters.
 */
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { SUPPORTED_LANGS, type SupportedLang } from "@sasha/business-config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import * as messages from "../../src/messages.js";
import {
  CUSTOMER,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

const SCRIPT: Partial<Record<SupportedLang, RegExp>> = {
  he: /\p{Script=Hebrew}/u,
  ar: /\p{Script=Arabic}/u,
  ru: /\p{Script=Cyrillic}/u,
  ti: /\p{Script=Ethiopic}/u,
  am: /\p{Script=Ethiopic}/u,
  th: /\p{Script=Thai}/u,
  zh: /\p{Script=Han}/u,
};

/** Every fixed sentence and sentence function, as said in one language. */
function sentences(lang: SupportedLang): Record<string, string> {
  const fixed = Object.fromEntries(
    Object.entries(messages.FIXED_MESSAGES).map(([name, text]) => [
      name,
      (text as Record<string, string>)[lang] ?? "",
    ])
  );
  // Its own line of the question is the last; the English one is the first.
  const question = messages
    .languageQuestion(lang === "en" ? ["en", "he"] : [lang, "en"])
    .split("\n");
  return {
    ...fixed,
    languageQuestion: (lang === "en" ? question[0] : question.at(-1))!,
    reachDirectly: messages.reachDirectly(lang, "hello@example.com"),
    notPassedOnThis: messages.notPassedOnThis(lang, "X"),
    requestNotice: messages.requestNotice(lang, "972500000021", ["X"]),
    stopNotice: messages.stopNotice(lang, "972500000021"),
    turnLimitNotice: messages.turnLimitNotice(lang, "972500000021"),
  };
}

describe("fixed sentences", () => {
  it("every configurable language has every fixed sentence", () => {
    const english = sentences("en");
    const faults: string[] = [];
    for (const lang of SUPPORTED_LANGS) {
      for (const [name, text] of Object.entries(sentences(lang))) {
        const fault = !text.trim()
          ? "empty"
          : lang !== "en" && text === english[name]
            ? "English"
            : SCRIPT[lang] && !SCRIPT[lang].test(text)
              ? "other letters"
              : null;
        if (fault) faults.push(`${lang} ${name}: ${fault}`);
      }
    }
    expect(faults).toEqual([]);
  });

  it("lists every export of messages.ts, so a new one is added here", () => {
    // A new sentence also goes into `sentences` above.
    expect(Object.keys(messages).sort()).toEqual([
      "FIXED_MESSAGES",
      "fallbackReply",
      "guessLang",
      "inLanguage",
      "languageQuestion",
      "notPassedOnThis",
      "reachDirectly",
      "requestNotice",
      "soleLang",
      "stopNotice",
      "turnLimitNotice",
    ]);
  });

  it("asks for the words that are obeyed", () => {
    for (const lang of SUPPORTED_LANGS) {
      const { stopped, stopNotSaved } = sentences(lang);
      expect(stopped, lang).toContain(
        lang === "he" ? "תחזרו לשלוח לי" : "start"
      );
      expect(stopNotSaved, lang).toContain(lang === "he" ? "הסר" : "stop");
    }
  });

  it("asks which language with a line for each one of the business", () => {
    const lines = messages.languageQuestion(["he", "ru", "th"]).split("\n");
    expect(lines).toHaveLength(4);
    expect(lines[0]).toContain("Hebrew, Russian, or Thai");
    expect(lines[1]).toMatch(SCRIPT.he!);
    expect(lines[2]).toMatch(SCRIPT.ru!);
    expect(lines[3]).toMatch(SCRIPT.th!);
  });

  it.each([
    ["Здравствуйте", "ru"],
    ["مرحبا", "ar"],
    ["สวัสดี", "th"],
    ["你好", "zh"],
    // Amharic and Tigrinya share their letters: taken as Amharic.
    ["ሰላም", "am"],
    ["שלום", "he"],
    ["Salut, buna ziua", "en"],
    ["👍", "en"],
  ])("guesses the language of %s as %s", (text, lang) => {
    expect(messages.guessLang(text)).toBe(lang);
  });

  it("holds no Hebrew sentence in a handler or a route", () => {
    const found = ["handlers", "routes"].flatMap((folder) => {
      const at = fileURLToPath(new URL(`../../src/${folder}`, import.meta.url));
      return readdirSync(at, { recursive: true, encoding: "utf8" })
        .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
        .filter((f) =>
          /\p{Script=Hebrew}/u.test(readFileSync(`${at}/${f}`, "utf8"))
        )
        .map((f) => `${folder}/${f}`);
    });
    expect(found).toEqual([]);
  });
});

describe("through the assistant", () => {
  let outside: Outside;
  let running: Running;
  const replies = (to: string, n: number) =>
    vi.waitFor(
      () => {
        const texts = outside.sent
          .filter((m) => m.to === to)
          .map((m) => m.text);
        expect(texts).toHaveLength(n);
        return texts;
      },
      { timeout: 10_000 }
    );
  const RUSSIAN = "Передайте хозяину, что мне нужна стрижка кустов";

  beforeEach(() => {
    outside = stubOutside();
  });
  afterEach(async () => {
    await running?.stop();
    vi.unstubAllGlobals();
  });

  it("tells a Russian customer in Russian that the request was passed on and that a picture cannot be opened", async () => {
    running = await startAssistant();
    outside.answers.push(
      { tool: "pass_request_to_owner", input: { request: "стрижка" } },
      { text: "" }
    );
    await running.say(RUSSIAN);
    await replies(CUSTOMER, 1);
    await running.receive({
      type: "image",
      image: { id: "1" },
      from: CUSTOMER,
    });
    expect(await replies(CUSTOMER, 2)).toEqual([
      "Ваша просьба передана.",
      "Сообщение получено, но открыть здесь фотографии, файлы или геопозицию нельзя. Можете написать это словами?",
    ]);
  });

  it.each([
    ["ru", "Здравствуйте, вы открыты?", /\p{Script=Cyrillic}/u],
    ["en", "Hello, are you open?", /^Type it, please\.$/],
  ])(
    "asks a %s speaker to type, in the business's words only where it has them",
    async (_lang, text, expected) => {
      const business = {
        ...exampleBusiness("garden-care"),
        voicePleaseTypeMessage: {
          he: "אפשר לכתוב?",
          en: "Type it, please.",
        },
      };
      running = await startAssistant({ deps: { business } });
      await running.say(text);
      await replies(CUSTOMER, 1);
      await running.receive({
        type: "audio",
        audio: { id: "1" },
        from: CUSTOMER,
      });
      expect((await replies(CUSTOMER, 2))[1]).toMatch(expected);
    }
  );
});
