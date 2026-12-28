/** What goes to and comes from WhatsApp, with only the network replaced. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { createMetaMediaFetcher } from "../../src/services/channel/meta-media.js";
import { createMetaWhatsAppClient } from "../../src/services/channel/meta.js";
import { withRecipientAllowlist } from "../../src/services/channel/with-allowlist.js";
import { createOpenAI } from "@ai-sdk/openai";
import { createTranscription } from "../../src/services/transcription.js";

const log: string[] = [];
const keep = (o: object, m: string) => void log.push(JSON.stringify(o) + m);
const logger = { debug: keep, info: keep, warn: keep, error: keep };
const CHAT = "972500000021@c.us";

const client = (timeoutMs?: number) =>
  createMetaWhatsAppClient(
    {
      token: "t",
      phoneNumberId: "1",
      graphVersion: "v25.0",
      teamTemplate: "team_update",
      teamTemplateLang: "he",
      ...(timeoutMs ? { timeoutMs } : {}),
    },
    logger
  );

function meta(...statuses: number[]) {
  const bodies: Record<string, unknown>[] = [];
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit) => {
    bodies.push(JSON.parse(String(init.body)));
    const code = statuses[bodies.length - 1];
    return new Response(
      JSON.stringify(
        code
          ? { error: { code, message: "private words of the customer" } }
          : { messages: [{ id: "wamid.1" }] }
      ),
      { status: code ? 400 : 200 }
    );
  });
  return bodies;
}

const hang = () =>
  vi.stubGlobal(
    "fetch",
    (_url: string, init: RequestInit) =>
      new Promise((_, reject) =>
        init.signal?.addEventListener("abort", () =>
          reject(init.signal!.reason)
        )
      )
  );

afterEach(() => {
  vi.unstubAllGlobals();
  log.length = 0;
});

const NOTICE = {
  templateName: "reminder",
  params: ["a\nb", ""],
  lang: "en" as const,
};

describe("WhatsApp sending", () => {
  it("sends text to the digits of the chat", async () => {
    const bodies = meta();
    await expect(client().sendMessage(CHAT, "hi")).resolves.toEqual({
      success: true,
      messageId: "wamid.1",
    });
    expect(bodies[0]).toMatchObject({
      to: "972500000021",
      text: { body: "hi" },
    });
  });

  it("uses the template when the 24 hour window is closed", async () => {
    const bodies = meta(131047);
    await client().sendCustomerNotice(CHAT, "hello", NOTICE);
    expect(bodies[1]).toMatchObject({
      template: {
        name: "reminder",
        language: { code: "en_US" },
        components: [{ parameters: [{ text: "a b" }, { text: "-" }] }],
      },
    });
  });

  it("does not use it for another refusal", async () => {
    const bodies = meta(100);
    const result = await client().sendCustomerNotice(CHAT, "hello", NOTICE);
    expect(result.success).toBe(false);
    expect(bodies).toHaveLength(1);
  });

  const params = (bodies: Record<string, unknown>[]) =>
    bodies.map(
      (b) =>
        (
          b as {
            template: { components: { parameters: { text: string }[] }[] };
          }
        ).template.components[0]!.parameters[0]!.text
    );

  it("sends the owner the template, split between whole lines", async () => {
    const bodies = meta();
    // Joined by one space, the first two are exactly a whole part, 800.
    const lines = ["a".repeat(399), "b".repeat(400), "c"];
    await expect(
      client().sendOwnerNotice(CHAT, lines.join("\n"))
    ).resolves.toMatchObject({ success: true });
    expect(bodies[0]).toMatchObject({
      type: "template",
      template: { name: "team_update", language: { code: "he" } },
    });
    expect(params(bodies)).toEqual([`${lines[0]} ${lines[1]}`, "c"]);
  });

  it("cuts one line that is longer than a whole part", async () => {
    const bodies = meta();
    await client().sendOwnerNotice(CHAT, `head\n${"a".repeat(2000)}`);
    expect(params(bodies)).toEqual(["head", "a".repeat(800)]);
  });

  it("stops at the first part the owner does not get", async () => {
    const bodies = meta(100);
    const result = await client().sendOwnerNotice(
      CHAT,
      ["a".repeat(600), "b".repeat(600)].join("\n")
    );
    expect(result.success).toBe(false);
    expect(bodies).toHaveLength(1);
  });

  it("keeps Meta's words and the number out of errors and logs", async () => {
    meta(100);
    const result = await client().sendMessage(CHAT, "x");
    const seen = JSON.stringify(result) + log.join("");
    expect(seen).toContain("100");
    expect(seen).not.toMatch(/private words|972500000021/);
  });

  it("gives up on a call that hangs", async () => {
    hang();
    await expect(client(50).sendMessage(CHAT, "x")).resolves.toMatchObject({
      success: false,
    });
  });

  it("writes to nobody outside the allowlist", async () => {
    const bodies = meta();
    const only = withRecipientAllowlist(client(), ["972500000001"], logger);
    await only.sendMessage(CHAT, "x");
    await only.sendOwnerNotice(CHAT, "x");
    await only.sendCustomerNotice(CHAT, "x", NOTICE);
    expect(bodies).toEqual([]);
    expect(log.join("")).not.toContain("972500000021");
  });
});

describe("downloading a voice note", () => {
  const fetcher = (timeoutMs?: number) =>
    createMetaMediaFetcher(
      {
        token: "t",
        graphVersion: "v25.0",
        ...(timeoutMs ? { timeoutMs } : {}),
      },
      logger
    );

  it("does not send the token to an address that is not https", async () => {
    const called: string[] = [];
    vi.stubGlobal("fetch", async (url: string) => {
      called.push(url);
      return new Response(JSON.stringify({ url: "http://media.example.com" }));
    });
    await expect(fetcher()("m1")).resolves.toEqual({ ok: false });
    expect(called).toHaveLength(1);
  });

  it("gives up on a call that hangs", async () => {
    hang();
    await expect(fetcher(50)("m1")).resolves.toEqual({ ok: false });
  });
});

describe("hearing a voice note", () => {
  it("gives up on a call that hangs, and logs no words", async () => {
    hang();
    const transcribe = createTranscription({
      model: createOpenAI({ apiKey: "t" }).transcription("whisper-1"),
      log: logger,
      timeoutMs: 50,
    });
    await expect(transcribe(new Uint8Array([1, 2]))).resolves.toBeNull();
    expect(log.join("")).toContain("transcription failed");
  });
});
