/**
 * The whole text she is given, for four businesses, saved beside this file so
 * that every change to it is read by a person. No model is called.
 */
import { readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { loadBusinessConfig } from "@sasha/business-config";
import { buildSystemPrompt } from "../../src/conversation/system-prompt.js";
import { resolveBusinessForRuntime } from "../../src/business-config/resolve.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import { createRequestRecorder } from "../../src/modules/owner-request/index.js";
import { createStopRecorder } from "../../src/modules/stop-request/index.js";

const EXAMPLES = fileURLToPath(
  new URL("../../../../examples/", import.meta.url)
);
const CASES = readdirSync(EXAMPLES)
  .filter((f) => f.endsWith(".yaml"))
  .flatMap((file) => {
    const config = loadBusinessConfig({ path: EXAMPLES + file });
    return (["he", "en"] as const)
      .filter((lang) => config.supportedLangs?.includes(lang) ?? true)
      .map((lang) => ({ name: file.replace(".yaml", ""), lang, config }));
  });

/** What a customer's turn has: the tools to stop and to pass a request on. */
const CUSTOMER_TURN = {
  "stop-request": { recorder: createStopRecorder() },
  "owner-request": { recorder: createRequestRecorder() },
};

const build = ({ config, lang }: (typeof CASES)[number]): string =>
  buildSystemPrompt({
    business: resolveBusinessForRuntime(config),
    team: config.team,
    lang,
    channel: { type: "whatsapp_dm" },
    modules: ALL_MODULES,
    services: CUSTOMER_TURN,
  });

/** Things no business here has: none of them has such a module or setting. */
const NOT_THEIRS =
  /booking|\bbook\b|appointment|meeting|\bschedule|\bleads?\b|\btools?\b|portfolio|case stud|check_availability|book_meeting|gather_|לידים|תיאום פגישות|זימון תורים|קבעי שיחה|קבע שיחה|פגישה|אקבע|הכלים|תיק עבודות|פורטפוליו|מקרי לקוח|הצעת מחיר/i;

describe.each(CASES)("$name in $lang", (one) => {
  const out = build(one);

  it("reads as saved", async () => {
    await expect(`${out}\n`).toMatchFileSnapshot(
      `./instructions/${one.name}.${one.lang}.txt`
    );
  });

  it("speaks only of what the business has", () => {
    // Closing a conversation, stopping and passing a request on are always
    // there: the only tools she has.
    const rest = out.replace(
      /## (?:Session close|A wish to stop|Passing a request)[\s\S]*?(?=\n## )/g,
      ""
    );
    expect(rest.match(NOT_THEIRS)?.[0]).toBeUndefined();
  });

  it("holds the stop and request sections she is given", () => {
    expect(out).toContain("record_stop_request");
    expect(out).toContain("pass_request_to_owner");
  });

  it("has her whole identity in its own language", () => {
    expect(out).toContain(one.lang === "he" ? "## העסק" : "## Identity");
    if (one.lang === "he") {
      expect(out).not.toContain("You are a customer-support assistant");
    }
  });

  it("says one thing about which language to answer in", () => {
    expect(out).not.toMatch(/otherwise match their language/);
  });

  it("asks her to admit not knowing and offer that the owner comes back", () => {
    expect(out).toMatch(
      one.lang === "he" ? /ותציעי? ש/ : /admit it and offer that/
    );
    expect(out).not.toContain("ההוראות המערכת");
  });
});

const REMEMBERS = CASES.filter((c) =>
  c.config.enabledModules.has("customer-memory")
);

it.each(REMEMBERS)("$name in $lang, a returning customer", async (one) => {
  const out = buildSystemPrompt({
    business: resolveBusinessForRuntime(one.config),
    team: one.config.team,
    lang: one.lang,
    channel: { type: "whatsapp_dm" },
    modules: ALL_MODULES,
    services: {
      ...CUSTOMER_TURN,
      "customer-memory": {
        knownCustomer: { name: "רינה", email: "rina@example.com" },
      },
    },
  });
  expect(out).toContain('<data field="customer-name">"רינה"</data>');
  await expect(`${out}\n`).toMatchFileSnapshot(
    `./instructions/${one.name}.${one.lang}.returning.txt`
  );
});

it.each(CASES)("$name in $lang keeps to what the check asked", (one) => {
  const out = build(one);
  expect(out.match(/^## (?:Identity|זהות)$/gm)?.length ?? 0).toBeLessThan(2);
  expect(out).not.toMatch(/event titles|כותרות אירועים|"אני (?:לא )?עובדת"/);
  if (one.name === "dentist") expect(out).not.toContain("אלייך");
  if (one.lang === "he") expect(out).toContain("Gemini");
});

const SAYABLE = ["workAnswer", "redirectGoal", "eventNextStep"];

it.each(CASES)(
  "$name in $lang names only the sayable values the business filled",
  (one) => {
    const filled = SAYABLE.filter((key) =>
      [...one.config.enabledModules.values()].some(
        (data) => (data as Record<string, unknown> | null)?.[key]
      )
    );
    const closing = build(one).split(/^## (?:Before you answer|לפני .*)$/m)[1]!;
    expect(SAYABLE.filter((key) => closing.includes(key))).toEqual(filled);
    if (filled.length === 0) {
      expect(closing).not.toMatch(/wants said|העסק רוצה/);
    }
  }
);

const VALUE = { en: "Come and see.", he: "בואו לראות." };
const FILLS: [string, string][] = [
  ["workAnswer", "persona-identity"],
  ["redirectGoal", "safety-rails"],
  ["eventNextStep", "customer-memory"],
];

it.each([
  [1, "The value marked workAnswer is", "את הערך workAnswer העסק"],
  [
    2,
    "The values marked workAnswer and redirectGoal are",
    "את הערכים workAnswer ו-redirectGoal העסק",
  ],
  [
    3,
    "The values marked workAnswer, redirectGoal and eventNextStep are",
    "את הערכים workAnswer, redirectGoal ו-eventNextStep העסק",
  ],
])("%i filled values are named in the last block", (count, en, he) => {
  for (const lang of ["en", "he"] as const) {
    const one = CASES.find((c) => c.name === "garden-care" && c.lang === lang)!;
    const enabled = new Map(one.config.enabledModules);
    for (const [key, id] of FILLS.slice(0, count)) {
      enabled.set(id, { ...(enabled.get(id) as object), [key]: VALUE });
    }
    const out = build({
      ...one,
      config: { ...one.config, enabledModules: enabled },
    });
    expect(out).toContain(lang === "en" ? en : he);
  }
});
