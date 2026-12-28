/** A wish to stop said in free words. No real model: it is scripted here. */
import { SUPPORTED_LANGS, type SupportedLang } from "@sasha/business-config";
import { addSuppression, isSuppressed } from "@sasha/db/contact-suppressions";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FIXED_MESSAGES } from "../../src/messages.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import { optOutCommand } from "../../src/services/opt-out.js";
import {
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";
import {
  NOT_STOP_WISHES,
  STOP_WISHES,
} from "../../src/modules/stop-request/phrases.js";

const TOOL = "record_stop_request";
let outside: Outside;
let running: Running;
let next = 60;
const person = () => `9725000000${next++}`;
const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
const answered = (n: string) =>
  vi.waitFor(() => expect(sentTo(n)).not.toHaveLength(0), { timeout: 10_000 });
const stopped = (n: string) => isSuppressed(running.database.db, n);

beforeAll(async () => {
  outside = stubOutside();
  running = await startAssistant({ env: { RATE_LIMIT_GLOBAL_MAX: "1000" } });
});
afterAll(async () => {
  await running.stop();
  vi.unstubAllGlobals();
});

describe("a wish to stop in free words", () => {
  it.each(STOP_WISHES)("%s is recorded and confirmed", async (text) => {
    const from = person();
    const free = optOutCommand(text) === null;
    if (free) {
      outside.answers = [{ tool: TOOL }, { text: "Sure, all done!" }];
    }
    await running.say(text, from);
    await answered(from);
    expect(await stopped(from)).toBe(true);
    const stop = FIXED_MESSAGES.stopped;
    expect([stop.he, stop.en]).toContain(sentTo(from)[0]);
    expect(sentTo(from)).toHaveLength(1);
    if (free) {
      expect(outside.asked.at(-1)!.tools).toContain(TOOL);
      expect(outside.asked.at(-1)!.system).toContain(TOOL);
    }
    next = next > 99 ? 60 : next;
  });

  it.each(NOT_STOP_WISHES)("%s is not taken for one", async (text) => {
    const from = `9725000000${next++}`;
    outside.answers = [];
    await running.say(text, from);
    await answered(from);
    expect(optOutCommand(text)).toBeNull();
    expect(await stopped(from)).toBe(false);
  });

  it("is never called done when it could not be saved", async () => {
    const from = "972500000024";
    outside.answers = [
      {
        tool: TOOL,
        before: async () => {
          await running.database
            .sql`alter table contact_suppressions add constraint closed check (false) not valid`;
        },
      },
      { text: "Done, you will get no more messages." },
    ];
    await running.say("I'd rather you left me be", from);
    await answered(from);
    expect(sentTo(from)).toEqual([FIXED_MESSAGES.stopNotSaved.en]);
    await running.database
      .sql`alter table contact_suppressions drop constraint closed`;
  });

  it("is confirmed once", async () => {
    const from = "972500000025";
    await addSuppression(running.database.db, from, "test");
    outside.answers = [{ tool: TOOL }, { text: "Done!" }];
    await running.say("honestly, leave me alone", from);
    await new Promise((r) => setTimeout(r, 500));
    expect(sentTo(from)).toEqual([]);
  });

  it("is not offered to the team", async () => {
    await running.say("שלום", "972500000002");
    await answered("972500000002");
    expect(outside.asked.at(-1)!.tools).not.toContain(TOOL);
  });

  it("has every phrase as a conversation to try on a real model", () => {
    const module = ALL_MODULES.find((m) => m.id === "stop-request");
    const scenarios = module?.qualityScenarios ?? [];
    expect(scenarios).toHaveLength(STOP_WISHES.length + NOT_STOP_WISHES.length);
  });
});

/**
 * Each phrase the code obeys, beside a message close to it that must stay an
 * ordinary one. The languages other than Hebrew and English are model-written
 * and not checked by a native speaker.
 */
type Pair = [SupportedLang, string, string];
const STOPS: Pair[] = [
  ["ar", "توقف", "توقف الماء في الحديقة"],
  ["ar", "توقّفوا من فضلكم", "توقفوا؟"],
  ["ar", "إيقاف", "إيقاف الري يوم السبت"],
  ["ar", "إلغاء الاشتراك", "كيف يتم إلغاء الاشتراك؟"],
  ["ar", "أوقفوا الرسائل", "أوقفوا الماء"],
  ["ar", "توقفوا عن مراسلتي", "لا تتوقفوا عن مراسلتي"],
  ["ar", "لا تراسلوني بعد الآن", "لا تراسلوني بعد الساعة ستة"],
  ["ar", "لا ترسلوا لي رسائل", "لا ترسلوا لي العامل غدا"],
  ["ru", "Стоп!", "стоп-кран сломан"],
  ["ru", "стоп, пожалуйста", "стоп?"],
  ["ru", "Хватит мне писать", "хватит поливать"],
  [
    "ru",
    "Перестаньте присылать сообщения",
    "не переставайте присылать сообщения",
  ],
  ["ru", "прекратите мне писать", "вы прекратите мне писать?"],
  ["ru", "Больше не пишите мне", "больше не пишите мне после шести"],
  ["ru", "не пишите мне больше", "вы мне не пишите?"],
  ["ru", "Отписаться", "как отписаться?"],
  ["ru", "отпишите меня от рассылки", "напишите меня в список на вторник"],
  ["zh", "停止", "停止浇水"],
  ["zh", "请停止发送消息。", "你们停止发送消息了吗"],
  ["zh", "不要再给我发消息了", "不要再给我发账单了"],
  ["zh", "别再发了", "别再发了好吗？"],
  ["zh", "退订", "怎么退订？"],
  ["zh", "取消订阅", "取消预约"],
  ["zh", "停止傳訊息", "停止灌溉"],
  ["am", "አቁም", "አቁም፧"],
  ["am", "እባክዎ አቁሙ", "ውሃውን አቁሙ"],
  ["am", "መልእክት መላክ አቁሙ።", "ውሃ መላክ አቁሙ"],
  ["am", "ከእንግዲህ መልዕክት አትላኩልኝ", "ነገ ሠራተኛ አትላኩልኝ"],
  ["ti", "ደው በሉ", "ደው በሉ፧"],
  ["ti", "በጃኹም ኣቋርጹ", "ማይ ኣቋርጹ"],
  ["ti", "መልእኽቲ ምልኣኽ ደው ኣብሉ", "ማይ ደው ኣብሉ"],
  ["ti", "ደጊም መልእኽቲ ኣይትስደዱለይ", "ጽባሕ ሰራሕተኛ ኣይትስደዱለይ"],
  ["tl", "Itigil na po", "itigil ang pagdidilig"],
  [
    "tl",
    "Itigil ang pagpapadala ng mga mensahe",
    "kailan ititigil ang mga mensahe",
  ],
  [
    "tl",
    "Huwag na po kayong mag-text sa akin",
    "huwag na kayong pumunta bukas",
  ],
  [
    "tl",
    "huwag na kayong magpadala ng mensahe",
    "huwag kayong magpadala ng tao ngayon",
  ],
  ["th", "หยุดส่งข้อความ", "หยุดรดน้ำ"],
  ["th", "กรุณาหยุดส่งครับ", "หยุดส่งไหมครับ"],
  ["th", "เลิกส่งข้อความมา", "ร้านเลิกกี่โมง"],
  ["th", "ไม่ต้องส่งข้อความมาอีกค่ะ", "ไม่ต้องส่งช่างมาอีกค่ะ"],
  ["th", "ยกเลิกรับข้อความ", "ยกเลิกนัด"],
  ["ro", "Opriți!", "opriți apa"],
  ["ro", "oprește mesajele", "oprește irigarea"],
  ["ro", "Vă rog opriti mesajele", "opriți mesajele?"],
  ["ro", "Dezabonare", "cum fac dezabonare?"],
  ["ro", "dezabonați-mă", "nu mă dezabonați"],
  ["ro", "Nu-mi mai scrieți", "nu mi ați mai scris"],
  ["ro", "Nu mai trimiteți mesaje", "nu mai trimiteți muncitorul"],
  ["ar", "الغاء الاشتراك", "الغاء الموعد"],
  ["ar", "أوقف الرسائل", "أوقف الماء"],
  ["ar", "إيقاف الرسائل", "إيقاف الرسائل غير ممكن عندي"],
  ["ar", "توقف عن إرسال الرسائل لي", "توقف عن إرسال العامل"],
  ["ar", "لا تراسلني", "لماذا لا تراسلني"],
  ["ar", "لا ترسل لي رسائل", "لا ترسل لي فاتورة"],
  ["zh", "退訂", "退訂單"],
  ["zh", "取消訂閱", "取消訂單"],
  ["zh", "請不要再發訊息了", "不要再發生了"],
  ["am", "ያቁሙ", "ሥራውን ያቁሙ"],
  ["am", "መልእክት አይላኩልኝ", "ሠራተኛ አይላኩልኝ"],
  ["ti", "ደው በል", "ኣብ ጥቓ ኣፍደገ ደው በል"],
  ["ti", "ኣቋርጽ", "ማይ ኣቋርጽ"],
  ["tl", "pakiitigil ang mga text", "pakiitigil ang tubig"],
  ["tl", "wag na po kayong mag message", "wag na po kayong mag alala"],
  ["th", "อย่าส่งข้อความมาอีก", "อย่าส่งช่างมาอีก"],
  ["ro", "dezabonati-ma", "nu ma dezabonati"],
];
const STARTS: Pair[] = [
  ["ar", "ابدأ", "ابدأ العمل غدا"],
  ["ar", "اشتراك", "كم سعر الاشتراك"],
  ["ar", "أرسلوا لي الرسائل من جديد", "أرسلوا لي العامل من جديد"],
  ["ru", "Старт", "старт работ в восемь"],
  ["ru", "подписаться", "где подписаться на договоре"],
  ["ru", "Снова пишите мне", "напишите мне цену"],
  ["ru", "присылайте мне сообщения снова", "присылайте мастера снова"],
  ["zh", "开始", "开始浇水"],
  ["zh", "订阅", "订阅多少钱"],
  ["zh", "请重新给我发消息", "请重新给我发账单"],
  ["am", "ጀምር", "ሥራ ጀምር"],
  ["am", "እንደገና መልእክት ላኩልኝ", "እንደገና ሠራተኛ ላኩልኝ"],
  ["ti", "ከም ብሓድሽ መልእኽቲ ስደዱለይ", "ከም ብሓድሽ ሰራሕተኛ ስደዱለይ"],
  ["tl", "Magsimula", "magsimula kayo sa likod"],
  ["tl", "magpadala ulit kayo ng mensahe", "magpadala ulit kayo ng tao"],
  ["th", "เริ่ม", "เริ่มกี่โมง"],
  ["th", "เริ่มส่งข้อความอีกครั้งค่ะ", "เริ่มรดน้ำอีกครั้งค่ะ"],
  ["ro", "Abonare", "cât costă o abonare lunară"],
  ["ro", "Trimiteți-mi din nou mesaje", "trimiteți-mi din nou oferta"],
  ["ro", "porniți", "porniți irigarea"],
  ["ar", "أرسل لي الرسائل", "أرسل لي السعر"],
  ["ru", "пишите мне снова", "пишите мне на почту"],
  ["zh", "開始", "開始施工了嗎"],
  ["zh", "訂閱", "訂閱費"],
  ["zh", "恢复发送", "恢复供水"],
  ["am", "መልእክት እንደገና ላኩልኝ", "ፎቶ እንደገና ላኩልኝ"],
  ["tl", "simulan", "simulan ang pagputol"],
  ["ro", "începe", "când începe lucrarea"],
];

/** The word a sentence of ours tells the person to type: after its last colon. */
const toType = (sentence: string): string =>
  sentence
    .split(/[:：፦]/)
    .at(-1)!
    .replace(/[.。።]/g, "")
    .trim();

describe("stop and start in every configurable language", () => {
  const every = {
    ...exampleBusiness("garden-care"),
    supportedLangs: [...SUPPORTED_LANGS],
  };

  it.each(STOPS)("%s: %s stops, and %s does not", (_lang, stop, near) => {
    expect(optOutCommand(stop)).toBe("stop");
    expect(optOutCommand(near)).toBeNull();
  });

  it.each(STARTS)("%s: %s starts, and %s does not", (_lang, start, near) => {
    expect(optOutCommand(start)).toBe("resume");
    expect(optOutCommand(near)).toBeNull();
  });

  it.each(["stop ✋️", "הסר ❤️", "stop 1️⃣"])(
    "%s is still read with an emoji after it",
    (text) =>
      expect(optOutCommand(text)).toBe(text.includes("1") ? null : "stop")
  );

  // Each of these stopped, or started again, when every mark was dropped.
  it.each([
    ["a Hebrew point on the last letter", "הסר\u05B0", "stop"],
    ["a Hebrew point inside the word", "ה\u05B8סר", "stop"],
    ["a Hebrew point after a sentence", "תפסיקו לשלוח לי\u05B4", "stop"],
    ["a Hebrew maqaf between words", "תפסיקו\u05BEלשלוח לי", "stop"],
    ["an accent on an English word", "stop\u0301", "stop"],
    ["an accent inside an English word", "sto\u0301p", "stop"],
    ["an accent between words", "please\u0301stop", "stop"],
    ["a circle mark after it", "stop\u20DD", "stop"],
    ["a Hebrew start with a point", "תחזרו לשלוח לי\u05B8", "resume"],
    ["an English start with an accent", "start\u0301", "resume"],
  ])("%s is still obeyed", (_what, text, command) => {
    expect(optOutCommand(text)).toBe(command);
  });

  it.each(["стоп", "หยุดส่งข้อความ", "አቁም"])(
    "%s stops also over the rate limit",
    async (text) => {
      outside = stubOutside();
      const app = await startAssistant({
        env: { RATE_LIMIT_PER_SENDER_MAX: "1" },
      });
      try {
        await app.say("👍", "972500000022");
        await answered("972500000022");
        await app.say(text, "972500000022");
        await vi.waitFor(
          async () =>
            expect(await isSuppressed(app.database.db, "972500000022")).toBe(
              true
            ),
          { timeout: 10_000 }
        );
        await vi.waitFor(() => expect(sentTo("972500000022")).toHaveLength(2));
      } finally {
        await app.stop();
      }
    }
  );

  it("every configurable language can stop and start", async () => {
    outside = stubOutside();
    const app = await startAssistant({
      env: { RATE_LIMIT_GLOBAL_MAX: "1000" },
      deps: { business: every },
    });
    const calls = async () =>
      (await app.database.sql`select count(*)::int as n from ai_calls`)[0]![
        "n"
      ];
    const faults: string[] = [];
    try {
      for (const [i, lang] of SUPPORTED_LANGS.entries()) {
        const from = `9725000000${60 + i}`;
        // Hebrew and English have their own tests above and in opt-out.test.ts.
        const stop =
          STOPS.find((p) => p[0] === lang)?.[1] ??
          { he: "הסר", en: "stop" }[lang as "he" | "en"];
        const start =
          STARTS.find((p) => p[0] === lang)?.[1] ??
          { he: "תחזרו לשלוח לי", en: "start" }[lang as "he" | "en"];
        const named = toType(FIXED_MESSAGES.stopped[lang]);
        if (optOutCommand(named) !== "resume") faults.push(`${lang}: ${named}`);
        const asked = toType(FIXED_MESSAGES.stopNotSaved[lang]);
        if (optOutCommand(asked) !== "stop") faults.push(`${lang}: ${asked}`);
        if (!stop || !start) {
          faults.push(`${lang}: no phrase`);
          continue;
        }
        const turns: [string, boolean, string | null][] = [
          [stop, true, FIXED_MESSAGES.stopped[lang]],
          [start, false, FIXED_MESSAGES.resumed[lang]],
          [asked, true, null],
          [named, false, null],
        ];
        const before = await calls();
        for (const [n, [text, off, reply]] of turns.entries()) {
          await app.say(text, from);
          try {
            await vi.waitFor(() => expect(sentTo(from).length).toBe(n + 1), {
              timeout: 5_000,
            });
          } catch {
            faults.push(`${lang}: ${text} not answered`);
            break;
          }
          if ((await isSuppressed(app.database.db, from)) !== off) {
            faults.push(`${lang}: ${text} did not ${off ? "stop" : "start"}`);
          }
          if (reply !== null && sentTo(from)[n] !== reply) {
            faults.push(`${lang}: ${text} answered ${sentTo(from)[n]}`);
          }
        }
        if ((await calls()) !== before) faults.push(`${lang}: model asked`);
      }
    } finally {
      await app.stop();
    }
    expect(faults).toEqual([]);
  }, 120_000);

  it.each([
    // Coral Nail Studio lists en and he, the dentist he only.
    ["nail-salon", "en"],
    ["dentist", "he"],
  ] as const)(
    "%s does not list Russian: стоп still stops, answered in %s",
    async (name, lang) => {
      outside = stubOutside();
      const app = await startAssistant({ business: name });
      try {
        await app.say("стоп", "972500000022");
        await answered("972500000022");
        expect(sentTo("972500000022")).toEqual([FIXED_MESSAGES.stopped[lang]]);
        expect(await isSuppressed(app.database.db, "972500000022")).toBe(true);
      } finally {
        await app.stop();
      }
    }
  );
});
