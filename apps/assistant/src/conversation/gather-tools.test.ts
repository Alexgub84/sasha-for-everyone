import { describe, it, expect } from "vitest";
import { z } from "zod";
import type { BotModule } from "../modules/types.js";
import { gatherModuleTools } from "./gather-tools.js";
import { EXAMPLE_TEAM } from "../../tests/helpers/team.js";

describe("gatherModuleTools", () => {
  it("gives a tool factory the words and time of this turn", () => {
    const seen: unknown[] = [];
    const probe: BotModule = {
      id: "probe",
      version: "0.1.0",
      required: true,
      promptOrder: 99,
      channels: ["customer"],
      toolNames: {},
      dataSchema: z.object({}),
      systemPromptFragment: () => null,
      tools: (ctx) => {
        seen.push([ctx.userText, ctx.now]);
        return {};
      },
    };
    const now = new Date();
    gatherModuleTools({
      business: {
        id: "t",
        displayName: { en: "t", he: "t" },
        defaultLang: "he",
        brandVoice: "friendly",
        enabledModules: new Map(),
      },
      team: EXAMPLE_TEAM,
      lang: "he",
      channel: { type: "whatsapp_dm" },
      modules: [probe],
      now,
      userText: "כן",
    });
    expect(seen).toEqual([["כן", now]]);
  });
});
