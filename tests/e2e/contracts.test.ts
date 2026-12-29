/**
 * Contract tests: the real client library of each outside service, unchanged,
 * against its fake. A fake that drifts from what the library accepts fails here.
 */
import { generateKeyPairSync } from "node:crypto";
import { readFileSync } from "node:fs";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createOpenAI } from "@ai-sdk/openai";
import {
  APICallError,
  experimental_transcribe as transcribe,
  generateText,
  jsonSchema,
  tool,
  type LanguageModel,
} from "ai";
import { google } from "googleapis";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { POSTGRES_MAJOR } from "../kit/database.js";
import { intercept } from "../kit/redirect.mjs";
import {
  startOutsideWorld,
  type OutsideWorld,
} from "../outside-world/world.js";

import { MADE_UP } from "../outside-world/made-up.js";

let world: OutsideWorld;
let clock = Date.now();
let restore: () => void;
beforeAll(async () => {
  world = await startOutsideWorld({ now: () => clock });
  restore = intercept(world.url);
});
afterEach(() => {
  expect(world.takeProblems()).toEqual([]);
  world.reset();
});
afterAll(async () => {
  restore();
  await world.close();
});

const claude = createAnthropic({ apiKey: "made-up" })("claude-sonnet-4-5");
const gpt = createOpenAI({ apiKey: "made-up" })("gpt-5-mini");
const ask = (model: LanguageModel = claude, maxRetries = 0) =>
  generateText({ model, prompt: "hi", maxRetries });
const status = async (call: Promise<unknown>): Promise<number | undefined> =>
  call.then(
    () => 200,
    (error: unknown) => (APICallError.isInstance(error) ? error.statusCode : -1)
  );

describe.each([
  ["Anthropic", claude],
  ["OpenAI", gpt],
])("AI model, %s", (_name, model) => {
  it("answers with text and with a tool call", async () => {
    world.ai.reply("hello");
    world.ai.callTool("book_meeting", { start: "2030-01-08T10:00:00Z" });

    expect((await ask(model)).text).toBe("hello");
    const called = await generateText({
      model,
      prompt: "book",
      tools: {
        book_meeting: tool({
          inputSchema: jsonSchema<{ start: string }>({
            type: "object",
            properties: { start: { type: "string" } },
          }),
        }),
      },
    });
    expect(called.toolCalls[0]?.input).toEqual({
      start: "2030-01-08T10:00:00Z",
    });
  });

  it("has a limit, a slow answer, a broken answer and a refusal", async () => {
    world.ai.failNext("limit");
    expect(await status(ask(model))).toBe(429);

    world.ai.failNext("limit");
    const limited = await ask(model).catch((error: unknown) => error);
    expect(
      Object.keys((limited as APICallError).responseHeaders ?? {}).join()
    ).toMatch(/ratelimit/);

    world.ai.failNext("overloaded");
    expect(await status(ask(model))).toBe(model === claude ? 529 : 503);

    world.ai.failNext("limit");
    world.ai.reply("after the retry");
    expect((await ask(model, 2)).text).toBe("after the retry");

    world.ai.failNext({ slowMs: 60_000 });
    world.ai.reply("too late");
    await expect(
      generateText({
        model,
        prompt: "hi",
        abortSignal: AbortSignal.timeout(200),
      })
    ).rejects.toThrow(/abort|timeout/i);

    world.reset();
    world.ai.failNext("broken");
    await expect(ask(model)).rejects.toThrow();

    world.ai.failNext("refusal");
    expect((await ask(model)).finishReason).not.toBe("tool-calls");
  });
});

describe("WhatsApp", () => {
  const send = async (payload: object, from = MADE_UP.META_PHONE_NUMBER_ID) => {
    const response = await fetch(
      `https://graph.facebook.com/v25.0/${from}/messages`,
      {
        method: "POST",
        headers: { Authorization: "Bearer made-up" },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          to: "972500000001",
          ...payload,
        }),
      }
    );
    return {
      status: response.status,
      body: (await response.json()) as {
        messages?: { id: string }[];
        error?: { code: number; error_subcode?: number };
      },
    };
  };
  const text = { type: "text", text: { body: "hi" } };
  const buttons = (count: number, title: string) => ({
    type: "interactive",
    interactive: {
      type: "button",
      body: { text: "pick" },
      action: {
        buttons: Array.from({ length: count }, (_, i) => ({
          type: "reply",
          // Titles must differ from each other: the last letter is the number.
          reply: { id: `b${i}`, title: `${title.slice(0, -1)}${i}` },
        })),
      },
    },
  });

  it("accepts a message inside the 24 hours and refuses one outside", async () => {
    expect((await send(text)).body.error?.code).toBe(131047);

    world.whatsapp.wroteToUs("972500000001");
    expect((await send(text)).body.messages?.[0]?.id).toMatch(/^wamid\./);
    expect(world.whatsapp.sentTo("050-000-0001")).toHaveLength(1);
  });

  it("says a parameter is missing for a send to nobody", async () => {
    const answer = await send({ ...text, to: undefined });

    expect(answer.status).toBe(400);
    expect(answer.body.error?.code).toBe(131008);
  });

  it("enforces Meta's limits", async () => {
    world.whatsapp.wroteToUs("972500000001");

    expect((await send(buttons(3, "x".repeat(20)))).status).toBe(200);
    expect((await send(buttons(3, "x".repeat(21)))).body.error?.code).toBe(
      131009
    );
    expect((await send(buttons(4, "ok"))).body.error?.code).toBe(131009);
  });

  const code = async (payload: object) =>
    (await send(payload)).body.error?.code;
  const list = (rows: { id: string; title: string }[]) => ({
    type: "interactive",
    interactive: {
      type: "list",
      body: { text: "pick" },
      action: { button: "Choose", sections: [{ rows }] },
    },
  });
  const rows = (count: number, title = "ok") =>
    Array.from({ length: count }, (_, i) => ({ id: `r${i}`, title }));
  const withParts = (parts: object) => {
    const message = buttons(1, "ok");
    return { ...message, interactive: { ...message.interactive, ...parts } };
  };

  it("enforces the limits of lists, headers, bodies and ids", async () => {
    world.whatsapp.wroteToUs("972500000001");

    expect((await send(list(rows(10, "x".repeat(24))))).status).toBe(200);
    expect(await code(list(rows(11)))).toBe(131009);
    expect(await code(list(rows(1, "x".repeat(25))))).toBe(131009);
    expect(await code(list([...rows(1), ...rows(1)]))).toBe(131009);
    const same = buttons(2, "ok");
    same.interactive.action.buttons[1]!.reply.id = "b0";
    expect(await code(same)).toBe(131009);
    const header = { type: "text", text: "x".repeat(61) };
    expect(await code(withParts({ header }))).toBe(131009);
    expect(await code(withParts({ footer: { text: "x".repeat(61) } }))).toBe(
      131009
    );
    expect(await code(withParts({ body: { text: "x".repeat(1025) } }))).toBe(
      131009
    );
    expect(await code({ type: "text", text: { body: "" } })).toBe(131008);
    expect(await code({ type: "carousel" })).toBe(131009);
  });

  it("refuses a sender number it does not have", async () => {
    const { body } = await send(text, "100000000000009");

    expect(body.error).toMatchObject({ code: 100, error_subcode: 33 });
  });

  const template = (...values: string[]) => ({
    type: "template",
    template: {
      name: "reminder",
      language: { code: "he" },
      components: [
        {
          type: "body",
          parameters: values.map((value) => ({ type: "text", text: value })),
        },
      ],
    },
  });

  it("sends only an approved template with the right values", async () => {
    expect(await code(template("one"))).toBe(132001);

    world.whatsapp.approveTemplate("reminder", "he", 1);

    expect((await send(template("one"))).status).toBe(200);
    expect(await code(template("one", "two"))).toBe(132000);
    expect(await code(template("two\nlines"))).toBe(132018);
  });

  it("can accept a message outside the 24 hours and report it failed", async () => {
    const reports: unknown[] = [];
    world.whatsapp.onStatus = async (report) => void reports.push(report);
    world.whatsapp.refuseClosedWindowLater();

    expect((await send(text)).status).toBe(200);

    await expect
      .poll(() => reports)
      .toMatchObject([
        { status: "failed", to: "972500000001", errorCode: 131047 },
      ]);
  });

  it("closes the window after 24 hours, not sooner", async () => {
    world.whatsapp.wroteToUs("972500000001");
    const hour = 60 * 60 * 1000;

    clock += 23 * hour;
    expect((await send(text)).status).toBe(200);
    clock += 2 * hour;
    expect(await code(text)).toBe(131047);
  });

  it("can say too many messages went to one person", async () => {
    world.whatsapp.wroteToUs("972500000001");
    world.whatsapp.failNext("pair-limit");

    expect(await code(text)).toBe(131056);
  });

  it("has a limit, a slow answer, a broken answer and a refusal", async () => {
    world.whatsapp.wroteToUs("972500000001");
    world.whatsapp.failNext("limit");
    expect((await send(text)).body.error?.code).toBe(130429);
    world.whatsapp.failNext("refusal");
    expect((await send(text)).status).toBe(401);
    world.whatsapp.failNext("broken");
    await expect(send(text)).rejects.toThrow();
    world.whatsapp.failNext({ slowMs: 100 });
    const before = performance.now();
    await send(text);
    expect(performance.now() - before).toBeGreaterThanOrEqual(90);
  });

  it("gives back the bytes of a voice note in two steps", async () => {
    const id = world.whatsapp.addMedia(Buffer.from("sound"), "audio/ogg");
    const headers = { Authorization: "Bearer made-up" };
    const found = (await (
      await fetch(`https://graph.facebook.com/v25.0/${id}`, { headers })
    ).json()) as { url: string };

    const file = await fetch(found.url, { headers });

    expect(await file.text()).toBe("sound");
  });
});

describe("calendar", () => {
  const key = generateKeyPairSync("rsa", { modulusLength: 2048 })
    .privateKey.export({ type: "pkcs8", format: "pem" })
    .toString();
  const calendar = () =>
    google.calendar({
      version: "v3",
      auth: new google.auth.JWT({
        email: "assistant@example.iam.gserviceaccount.com",
        key,
        scopes: ["https://www.googleapis.com/auth/calendar.events"],
      }),
    });
  const calendarId = "owner@example.com";
  const at = (hour: number) => ({ dateTime: `2030-01-08T${hour}:00:00Z` });

  it("creates, lists by time, changes and deletes an event", async () => {
    const api = calendar();
    const made = await api.events.insert({
      calendarId,
      requestBody: { summary: "Meeting", start: at(10), end: at(11) },
    });
    const list = async (from: number) =>
      (
        await api.events.list({
          calendarId,
          timeMin: at(from).dateTime,
          timeMax: at(23).dateTime,
        })
      ).data.items?.map((event) => event.summary);

    expect(await list(10)).toEqual(["Meeting"]);
    expect(await list(12)).toEqual([]);

    const eventId = made.data.id!;
    await api.events.patch({
      calendarId,
      eventId,
      requestBody: { summary: "Moved" },
    });
    expect(await list(10)).toEqual(["Moved"]);

    await api.events.delete({ calendarId, eventId });
    expect(await list(10)).toEqual([]);
    expect((await api.events.get({ calendarId, eventId })).data.status).toBe(
      "cancelled"
    );
    await expect(api.events.delete({ calendarId, eventId })).rejects.toThrow(
      "Resource has been deleted"
    );
  });

  it("keeps an id of the caller's and refuses it a second time", async () => {
    const api = calendar();
    const insert = (id: string) =>
      api.events.insert({
        calendarId,
        requestBody: { id, start: at(10), end: at(11) },
      });

    expect((await insert("booking123")).data.id).toBe("booking123");
    await expect(insert("booking123")).rejects.toMatchObject({ status: 409 });
    await expect(insert("Not-Valid!")).rejects.toMatchObject({ status: 400 });
  });

  it("lists all-day events, in pages of maxResults", async () => {
    const api = calendar();
    for (const [day, after] of [
      ["2030-01-08", "2030-01-09"],
      ["2030-01-09", "2030-01-10"],
    ] as const) {
      world.calendar.add({
        calendarId,
        summary: day,
        start: { date: day },
        end: { date: after },
      });
    }
    const page = async (pageToken?: string) =>
      (
        await api.events.list({
          calendarId,
          maxResults: 1,
          timeMin: "2030-01-08T00:00:00Z",
          ...(pageToken ? { pageToken } : {}),
        })
      ).data;

    const first = await page();
    const second = await page(first.nextPageToken!);

    expect(first.items?.map((e) => e.summary)).toEqual(["2030-01-08"]);
    expect(second.items?.map((e) => e.summary)).toEqual(["2030-01-09"]);
    expect(second.nextPageToken).toBeUndefined();
  });

  it("has a limit, a slow answer, a broken answer and a refusal", async () => {
    const api = calendar();
    const list = () => api.events.list({ calendarId }, { retry: false });
    world.calendar.failNext("limit");
    await expect(list()).rejects.toMatchObject({ status: 429 });
    world.calendar.failNext("refusal");
    await expect(list()).rejects.toThrow("Forbidden");
    world.calendar.failNext({ slowMs: 60_000 });
    await expect(
      api.events.list({ calendarId }, { timeout: 200, retry: false })
    ).rejects.toThrow();
    world.reset();
    world.calendar.failNext("broken");
    const broken = await list().then(
      (response) => response.data as unknown,
      () => "threw"
    );
    expect(broken).not.toHaveProperty("items");
  });
});

describe("voice to text", () => {
  const hear = () =>
    transcribe({
      model: createOpenAI({ apiKey: "made-up" }).transcription("whisper-1"),
      audio: Buffer.from("OggS-not-really"),
      maxRetries: 0,
    });

  it("gives the scripted words", async () => {
    world.voice.hears("אני רוצה לקבוע פגישה");

    expect((await hear()).text).toBe("אני רוצה לקבוע פגישה");
  });

  it("answers in the shape that was asked for", async () => {
    const ask = async (format: string) => {
      const form = new FormData();
      form.set("model", "whisper-1");
      form.set("file", new Blob(["sound"]), "note.ogg");
      form.set("response_format", format);
      world.voice.hears("hello");
      const answer = await fetch(
        "https://api.openai.com/v1/audio/transcriptions",
        { method: "POST", body: form }
      );
      return answer.text();
    };

    expect(JSON.parse(await ask("json"))).toEqual({ text: "hello" });
    expect(await ask("text")).toBe("hello\n");
    expect(JSON.parse(await ask("verbose_json"))).toHaveProperty("segments");
  });

  it("has a limit, a broken answer and a refusal", async () => {
    world.voice.failNext("limit");
    expect(await status(hear())).toBe(429);
    world.voice.failNext("refusal");
    expect(await status(hear())).toBe(400);
    world.voice.failNext("broken");
    await expect(hear()).rejects.toThrow();
  });
});

describe("alerts", () => {
  const alert = async (
    text: string,
    token = MADE_UP.TELEGRAM_BOT_TOKEN,
    chat = MADE_UP.TELEGRAM_CHAT_ID
  ) => {
    const response = await fetch(
      `https://api.telegram.org/bot${token}/sendMessage`,
      { method: "POST", body: JSON.stringify({ chat_id: chat, text }) }
    );
    return (await response.json()) as { ok: boolean; error_code?: number };
  };

  it("sends, and refuses a text that is too long", async () => {
    expect((await alert("the database is down")).ok).toBe(true);
    expect((await alert("x".repeat(4097))).error_code).toBe(400);
    expect(world.alerts.sent()).toEqual(["the database is down"]);
    expect(JSON.stringify(world.calls)).not.toContain("made-up");
  });

  it("refuses a wrong token and a chat it does not know", async () => {
    expect((await alert("a", "000000:wrong")).error_code).toBe(401);
    expect((await alert("a", undefined, "999")).error_code).toBe(400);
    expect(world.alerts.sent()).toEqual([]);
  });

  it("has a limit, a broken answer and a refusal", async () => {
    world.alerts.failNext("limit");
    expect((await alert("a")).error_code).toBe(429);
    world.alerts.failNext("refusal");
    expect((await alert("a")).error_code).toBe(403);
    world.alerts.failNext("broken");
    await expect(alert("a")).rejects.toThrow();
  });
});

describe("one Postgres version everywhere", () => {
  const read = (path: string) =>
    readFileSync(new URL(`../../${path}`, import.meta.url), "utf8");

  it("is the one in CI and in the installed package", () => {
    expect(read(".github/workflows/ci.yml")).toContain(
      `image: postgres:${POSTGRES_MAJOR}-`
    );
    expect(
      JSON.parse(read("package.json")).devDependencies["embedded-postgres"]
    ).toMatch(new RegExp(`^${POSTGRES_MAJOR}\\.`));
  });
});
