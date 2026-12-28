import { describe, it, expect } from "vitest";
import { z } from "zod";
import { buildTurnContext, appendTurnContext } from "./turn-context.js";
import type { BotModule } from "../modules/types.js";
import type { ResolvedBusinessConfig } from "../business-config/types.js";
import type { AiMessage } from "../services/ai/types.js";
import { createTeamDirectory } from "@sasha/business-config";

const business = {
  id: "biz",
  displayName: "Biz",
  defaultLang: "he",
  brandVoice: "warm",
  enabledModules: new Map<string, unknown>([
    ["clock", { tz: "Asia/Jerusalem" }],
  ]),
} as unknown as ResolvedBusinessConfig;

const team = createTeamDirectory([
  {
    name: { he: "מפעיל", en: "Operator" },
    phone: "972500000007",
    roles: ["admin"],
  },
]);

const clockModule: BotModule<{ tz: string }> = {
  id: "clock",
  version: "1",
  promptOrder: 500,
  channels: ["customer"],
  toolNames: {},
  dataSchema: z.object({ tz: z.string() }),
  systemPromptFragment: () => "stable prompt",
  turnContext: (ctx) =>
    ctx.now ? `now=${ctx.now.toISOString()} tz=${ctx.data.tz}` : null,
};

const silentModule: BotModule<unknown> = {
  id: "silent",
  version: "1",
  promptOrder: 100,
  channels: ["customer"],
  toolNames: {},
  required: true,
  dataSchema: z.unknown(),
  systemPromptFragment: () => "x",
};

describe("buildTurnContext", () => {
  it("collects turnContext fragments from enabled modules only", () => {
    const now = new Date("2026-06-11T16:02:00.000Z");
    const out = buildTurnContext({
      business,
      team,
      lang: "he",
      channel: { type: "whatsapp_dm" },
      modules: [silentModule, clockModule],
      now,
    });
    expect(out).toBe("now=2026-06-11T16:02:00.000Z tz=Asia/Jerusalem");
  });

  it("returns null when no module contributes", () => {
    const out = buildTurnContext({
      business,
      team,
      lang: "he",
      channel: { type: "whatsapp_dm" },
      modules: [silentModule],
      now: new Date(),
    });
    expect(out).toBeNull();
  });
});

describe("appendTurnContext", () => {
  const history: AiMessage[] = [
    { role: "user", content: "<user_message>hi</user_message>" },
    { role: "assistant", content: "hello" },
    { role: "user", content: "<user_message>book me</user_message>" },
  ];

  it("appends a <turn_context> block to the LAST user message only, without mutating input", () => {
    const out = appendTurnContext(history, "now=19:02");
    expect(out).toHaveLength(3);
    expect(out[0]!.content).toBe("<user_message>hi</user_message>");
    expect(out[1]!.content).toBe("hello");
    expect(out[2]!.content).toBe(
      "<user_message>book me</user_message>\n<turn_context>now=19:02</turn_context>"
    );
    expect(history[2]!.content).toBe("<user_message>book me</user_message>");
  });

  it("is a no-op for a null context or when the last message is not a user turn", () => {
    expect(appendTurnContext(history, null)).toEqual(history);
    const endsAssistant: AiMessage[] = [
      { role: "user", content: "a" },
      { role: "assistant", content: "b" },
    ];
    expect(appendTurnContext(endsAssistant, "ctx")).toEqual(endsAssistant);
  });
});
