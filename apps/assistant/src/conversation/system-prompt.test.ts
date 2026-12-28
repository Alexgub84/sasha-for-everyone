import { describe, it, expect } from "vitest";
import { buildSystemPrompt } from "./system-prompt.js";
import { coreIdentityModule } from "../modules/core-identity/index.js";
import { safetyRailsModule } from "../modules/safety-rails/index.js";
import type { ResolvedBusinessConfig } from "../business-config/types.js";
import { createTeamDirectory } from "@sasha/business-config";

const business: ResolvedBusinessConfig = {
  id: "cafe-noir",
  displayName: { en: "Green Gate", he: "שער ירוק" },
  defaultLang: "he",
  brandVoice: "warm-casual",
  enabledModules: new Map(),
};

const modules = [coreIdentityModule, safetyRailsModule];
const team = createTeamDirectory([
  {
    name: { he: "מפעיל", en: "Operator" },
    phone: "972500000007",
    roles: ["admin"],
  },
]);

describe("buildSystemPrompt", () => {
  it("EN snapshot contains identity and safety", () => {
    const prompt = buildSystemPrompt({
      business,
      team,
      lang: "en",
      channel: { type: "whatsapp_dm" },
      modules,
    });
    expect(prompt).toContain("Green Gate");
    expect(prompt).toContain("English");
    expect(prompt).toContain("warm-casual");
    expect(prompt).toContain("Safety rules");
    expect(prompt).toContain("Never make things up");
  });

  it("HE snapshot uses Hebrew name", () => {
    const prompt = buildSystemPrompt({
      business,
      team,
      lang: "he",
      channel: { type: "whatsapp_dm" },
      modules,
    });
    expect(prompt).toContain("שער ירוק");
    expect(prompt).toContain("עונים בעברית");
  });

  it("respects promptOrder — safety before identity", () => {
    const prompt = buildSystemPrompt({
      business,
      team,
      lang: "en",
      channel: { type: "whatsapp_dm" },
      modules,
    });
    const identityPos = prompt.indexOf("Identity");
    const safetyPos = prompt.indexOf("Safety rules");
    expect(safetyPos).toBeLessThan(identityPos);
  });

  it("required modules appear even when not in enabledModules", () => {
    const bizNoModules: ResolvedBusinessConfig = {
      ...business,
      enabledModules: new Map(),
    };
    const prompt = buildSystemPrompt({
      business: bizNoModules,
      team,
      lang: "en",
      channel: { type: "whatsapp_dm" },
      modules,
    });
    expect(prompt).toContain("Green Gate");
    expect(prompt).toContain("Safety rules");
  });
});
