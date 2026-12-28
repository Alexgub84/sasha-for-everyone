/**
 * What she is told about passing things on, about knowing who writes and about
 * the language, for four businesses in both languages.
 */
import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "../../src/conversation/system-prompt.js";
import { resolveBusinessForRuntime } from "../../src/business-config/resolve.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import { createRequestRecorder } from "../../src/modules/owner-request/index.js";
import { createStopRecorder } from "../../src/modules/stop-request/index.js";
import { exampleBusiness } from "../helpers/outside-world.js";

const CASES = ["garden-care", "nail-salon", "dentist", "required-only"].flatMap(
  (business) => (["he", "en"] as const).map((lang) => ({ business, lang }))
);

describe.each(CASES)("$business in $lang", ({ business, lang }) => {
  const config = exampleBusiness(business);
  const out = buildSystemPrompt({
    business: resolveBusinessForRuntime(config),
    team: config.team,
    lang,
    channel: { type: "whatsapp_dm" },
    modules: ALL_MODULES,
    services: {
      "owner-request": { recorder: createRequestRecorder() },
      "stop-request": { recorder: createStopRecorder() },
    },
  });
  const he = lang === "he";

  it("may say passed on only after the tool succeeded", () => {
    expect(out).toContain("pass_request_to_owner");
    expect(out).toMatch(
      he ? /רק אחרי שהכלי .* הצליח/ : /only after the tool .*succeeded/
    );
    expect(out).not.toMatch(
      /Let me have someone get back|say you will pass it on|ויחזרו אליך|שתעבירי את הבקשה|שתעביר את הבקשה/
    );
  });

  it("never claims to know who is writing", () => {
    expect(out).toMatch(
      he
        ? /אסור לומר ש(את יודעת|אתה יודע) לזהות או לבדוק/
        : /Never say you can recognise or check who/
    );
    expect(out).not.toMatch(
      /I know how to recognise|I know the real|for me to know it's|לזהות את הבעלים|שאני מזהה/
    );
  });

  it("takes a request to delete the number as a wish to stop", () => {
    expect(out).toContain(he ? "למחוק את המספר" : "delete their number");
  });

  it("has no rule about language that fights the per-message one", () => {
    expect(out).not.toMatch(
      /Reply only in \w+ for the entire conversation|לאורך כל השיחה/
    );
  });
});
