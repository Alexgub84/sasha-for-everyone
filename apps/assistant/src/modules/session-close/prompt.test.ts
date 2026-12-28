import { describe, it, expect, vi } from "vitest";
import { buildSessionClosePrompt } from "./prompt.js";
import type { BotModuleContext, PinoLike } from "../types.js";
import type { SessionCloseData } from "./schema.js";
import { EXAMPLE_TEAM } from "../../../tests/helpers/team.js";

function ctx(
  data: SessionCloseData,
  lang: "he" | "en"
): BotModuleContext<SessionCloseData> {
  const log: PinoLike = {
    debug: vi.fn(),
    info: vi.fn(),
    warn: vi.fn(),
    error: vi.fn(),
  };
  return {
    data,
    services: {},
    lang,
    channel: { type: "whatsapp_dm" },
    team: EXAMPLE_TEAM,
    log,
  };
}

describe("buildSessionClosePrompt", () => {
  it("returns null when disabled", () => {
    expect(buildSessionClosePrompt(ctx({ enabled: false }, "he"))).toBeNull();
  });

  it("HE: instructs to call end_conversation on farewell", () => {
    const out = buildSessionClosePrompt(ctx({ enabled: true }, "he"))!;
    expect(out).toContain("end_conversation");
    expect(out).toMatch(/ביי|להתראות|תודה/);
  });

  it("EN: instructs to call end_conversation on farewell", () => {
    const out = buildSessionClosePrompt(ctx({ enabled: true }, "en"))!;
    expect(out).toContain("end_conversation");
    expect(out.toLowerCase()).toMatch(/goodbye|bye|talk later|farewell/);
  });

  it("forbids closing on ambiguous/silent messages", () => {
    const out = buildSessionClosePrompt(ctx({ enabled: true }, "he"))!;
    expect(out.toLowerCase()).toMatch(/explicit|רק|בלבד|מפורש/);
  });

  // Without this clause the model improvises a post-tool-result step (recap /
  // second goodbye) which REPLACES the real farewell in the customer reply —
  // or ends the step silent, dropping the farewell entirely.
  it("HE+EN: forbids writing any text after the tool result", () => {
    const he = buildSessionClosePrompt(ctx({ enabled: true }, "he"))!;
    expect(he).toContain("אל תכתבי שום טקסט נוסף");
    const en = buildSessionClosePrompt(ctx({ enabled: true }, "en"))!;
    expect(en).toContain("write NO further text");
  });
});

describe("session-close prompt — no emojis in the farewell examples", () => {
  it("Hebrew and English farewell examples carry no emoji", () => {
    const emoji = /[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}]/u;
    const he = buildSessionClosePrompt(ctx({ enabled: true }, "he"))!;
    const en = buildSessionClosePrompt(ctx({ enabled: true }, "en"))!;
    // The "single emoji / ✓ / 👍 is not a farewell" trigger line describes USER
    // input and stays; only the bot's own example replies must be clean.
    const heExamples = he.split("תגובת פרידה")[1] ?? "";
    const enExamples = en.split("Farewell reply")[1] ?? "";
    expect(heExamples).not.toMatch(emoji);
    expect(enExamples).not.toMatch(emoji);
  });
});
