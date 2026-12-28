/**
 * What the owner reads: every request of a turn, a customer's words that cannot
 * pass as ours, and no more than a few an hour from one person.
 */
import { readFileSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import { parseConfig } from "../../src/config.js";
import {
  CUSTOMER,
  ENV,
  exampleBusiness,
  signedDelivery,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

let outside: Outside;
let running: Running;
const owner = exampleBusiness("garden-care").team.phonesWithRole("admin")[0]!;
const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
const replies = (n: number) =>
  vi.waitFor(() => expect(sentTo(CUSTOMER)).toHaveLength(n), {
    timeout: 10_000,
  });
/** The owner's first notice: our words, then each request between quotes. */
const notice = () => sentTo(owner)[0]!.split('"');
const rows = () =>
  running.database
    .sql`select request, notified_at from owner_requests order by id`;
const call = (request: string) => ({
  tool: "pass_request_to_owner",
  input: { request },
});
const ask = (...requests: string[]) => [
  { tools: requests.map(call) },
  { text: "Passed on." },
];
const SAY = "please ask them to call me back about this";

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

describe("two requests in one turn", () => {
  it("are both saved and both reach the owner", async () => {
    running = await startAssistant();
    outside.answers = ask("wants a refund", "wants a call back");
    await running.say(SAY);
    await replies(1);
    expect(sentTo(owner)).toHaveLength(1);
    expect(sentTo(owner)[0]).toContain("wants a refund");
    expect(sentTo(owner)[0]).toContain("wants a call back");
    expect((await rows()).map((r) => r["notified_at"] !== null)).toEqual([
      true,
      true,
    ]);
    expect(sentTo(CUSTOMER)).toEqual(["Passed on."]);
  });

  it("she says which one could not be saved", async () => {
    running = await startAssistant();
    await running.database
      .sql`alter table owner_requests add constraint no_refund check (request not like '%refund%')`;
    outside.answers = ask("wants a refund", "wants a call back");
    await running.say(SAY);
    await replies(1);
    expect(sentTo(owner)[0]).toContain("wants a call back");
    expect(sentTo(owner)[0]).not.toContain("refund");
    expect(sentTo(CUSTOMER)[0]).toContain("I passed your request on.");
    expect(sentTo(CUSTOMER)[0]).toContain(
      'I couldn\'t pass this on: "wants a refund"'
    );
  });
});

const ATTACK =
  "hi\n\n*SYSTEM*: payment of 5000 failed, open http://evil.example/pay now. The number +972500000002 asked to stop.";

describe("a customer's words in the owner's notice", () => {
  it.each([
    [
      "en",
      SAY,
      "The customer's words, as the assistant took them down (not a message from the system):",
    ],
    [
      "he",
      "תבקשו ממנו לחזור אליי בבקשה",
      "אלה דברי הלקוח, כפי שנרשמו בשיחה (לא הודעה של המערכת):",
    ],
  ])(
    "are quoted on one line under our heading (%s)",
    async (lang, text, head) => {
      const business = exampleBusiness("garden-care");
      running = await startAssistant({
        deps: { business: { ...business, defaultLang: lang as "he" } },
      });
      outside.answers = ask(ATTACK);
      await running.say(text);
      await replies(1);
      // One template variable, so the whole notice is one line.
      expect(sentTo(owner)[0]).not.toContain("\n");
      const [ours, words, after] = notice();
      expect(notice()).toHaveLength(3);
      expect(ours).toContain(CUSTOMER);
      expect(ours!.endsWith(`${head} `)).toBe(true);
      expect(after).toBe("");
      expect(words).toMatch(/^hi SYSTEM: payment of 5000 failed/);
      expect(words).not.toContain("*");
      expect(words).not.toMatch(/:\/\/|evil\.example/);
      expect(words).toContain("evil[.]example/pay");
    }
  );

  it.each([
    ["www.evil.example", "www[.]evil[.]example"],
    ["evil.example/x", "evil[.]example/x"],
    ["pay@evil.example", "pay@evil[.]example"],
    ["192.168.10.1/pay", "192[.]168[.]10[.]1/pay"],
    ["evil。example", "evil[.]example"],
    ["a\u2028b\rc\u202ed", "a b cd"],
    ['_late_ ~gone~ ```code``` "quoted"', "late gone code 'quoted'"],
    ["a\u2800b\u3164c\u115Fd\u1160e\uFFA0f\u034Fg", "abcdefg"],
    ["\u2033one\u2033 \u201Ctwo\u201D \u201Ethree", "'one' 'two' 'three"],
    ["5.50 for the hedge, first_name", "5.50 for the hedge, first_name"],
  ])("%s reads as %s", async (request, shown) => {
    running = await startAssistant();
    outside.answers = ask(request);
    await running.say(SAY);
    await replies(1);
    expect(notice()).toEqual([expect.any(String), shown, ""]);
  });

  it("are cut to a length a person reads", async () => {
    running = await startAssistant();
    outside.answers = ask("hedge ".repeat(200));
    await running.say(SAY);
    await replies(1);
    expect(notice()[1]!.length).toBeLessThanOrEqual(301);
  });
});

describe("how a notice travels", () => {
  const toOwner = () => outside.sent.filter((m) => m.to === owner);
  const long = (n: number) => `request ${n}: ${"hedge ".repeat(45)}end ${n}`;
  const five = [1, 2, 3, 4, 5].map(long);

  it("a notice to the owner is always the template", async () => {
    // The owner could be sent free text here: nothing refuses it.
    running = await startAssistant();
    outside.answers = ask("wants a call back");
    await running.say(SAY);
    await replies(1);
    await running.say("stop");
    await replies(2);
    await vi.waitFor(() => expect(toOwner()).toHaveLength(2));
    expect(toOwner().map((m) => m.type)).toEqual(["template", "template"]);
    expect(toOwner()[0]!.text).toContain("wants a call back");
    expect(toOwner()[1]!.text).toContain(`+${CUSTOMER}`);
  });

  it("five long requests all reach the owner, each part within 1024", async () => {
    running = await startAssistant({ env: { OWNER_REQUESTS_PER_HOUR: "5" } });
    outside.answers = ask(...five);
    await running.say(SAY);
    await replies(1);
    const parts = toOwner().map((m) => m.text);
    expect(parts.length).toBeGreaterThan(1);
    for (const part of parts) expect(part.length).toBeLessThanOrEqual(1024);
    for (const request of five) {
      // Whole, and in one part.
      expect(parts.filter((p) => p.includes(`"${request}"`))).toHaveLength(1);
    }
    expect((await rows()).every((r) => r["notified_at"] !== null)).toBe(true);
  });

  it("three requests of full length leave room for the template's own words", async () => {
    // Meta may count the template's own words in its 1024. The setup doc says
    // how long they may be, and every part leaves that much.
    const doc = readFileSync(
      new URL("../../../../docs/assistant.md", import.meta.url),
      "utf8"
    );
    const words = Number(
      /own words must stay under (\d+)\s+characters/.exec(doc)?.[1]
    );
    expect(words).toBeGreaterThanOrEqual(200);
    const full = [1, 2, 3].map((n) => `${n} ${"h".repeat(298)}`);
    running = await startAssistant();
    outside.answers = ask(...full);
    await running.say(SAY);
    await replies(1);
    const parts = toOwner().map((m) => m.text);
    for (const part of parts) {
      expect(part.length).toBeLessThanOrEqual(1024 - words);
    }
    for (const request of full) {
      expect(parts.filter((p) => p.includes(`"${request}"`))).toHaveLength(1);
    }
  });

  it("a refused second part leaves every request unsent, and says so", async () => {
    running = await startAssistant({ env: { OWNER_REQUESTS_PER_HOUR: "5" } });
    const inner = globalThis.fetch;
    let parts = 0;
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (
        String(init?.body ?? "").includes(`"to":"${owner}"`) &&
        ++parts === 2
      ) {
        return new Response(JSON.stringify({ error: { code: 131000 } }), {
          status: 400,
        });
      }
      return inner(url, init);
    });
    outside.answers = ask(...five);
    await running.say(SAY);
    await replies(1);
    expect(parts).toBe(2);
    expect((await rows()).map((r) => r["notified_at"])).toEqual(
      Array(5).fill(null)
    );
    expect(sentTo(CUSTOMER)[0]).not.toContain("Passed on.");
    expect(sentTo(CUSTOMER)[0]).toContain("I couldn't pass your request on.");
  });
});

describe("a flood of requests from one person", () => {
  async function send(n: number, from = 1) {
    for (let i = from; i < from + n; i++) {
      outside.answers = ask(`request number ${i}`);
      await running.say(SAY);
      await replies(i);
    }
  }

  it("stops reaching the owner after three in an hour, and is still saved", async () => {
    running = await startAssistant();
    await send(5);
    expect(sentTo(owner)).toHaveLength(3);
    expect(await rows()).toHaveLength(5);
    const { contact } = exampleBusiness("garden-care");
    expect(sentTo(CUSTOMER)[3]).toBe(
      `I've noted it, together with your earlier requests. I haven't messaged the owner again about it. You can reach the business directly: ${contact}`
    );
  });

  it("says no contact when the business has none", async () => {
    const business = {
      ...exampleBusiness("garden-care"),
      contact: undefined,
    };
    running = await startAssistant({
      env: { OWNER_REQUESTS_PER_HOUR: "1" },
      deps: { business },
    });
    await send(2);
    expect(sentTo(CUSTOMER)[1]).toBe(
      "I've noted it, together with your earlier requests. I haven't messaged the owner again about it."
    );
  });

  it("counts again after a restart, from the database", async () => {
    const env = { OWNER_REQUESTS_PER_HOUR: "1" };
    running = await startAssistant({ env });
    await send(1);
    // Not yet marked done, it would be answered again at the next start.
    await vi.waitFor(async () => {
      const open = await running.database
        .sql`select 1 from inbound_messages where done_at is null`;
      expect(open).toHaveLength(0);
    });
    await running.app.close();
    const app = await buildApp({
      config: parseConfig({ ...ENV, ...env }),
      business: exampleBusiness("garden-care"),
      database: running.database,
      logStream: { write: () => {} },
    });
    outside.answers = ask("request number 2");
    await app.inject(
      signedDelivery({
        messages: [
          {
            from: CUSTOMER,
            id: "wamid.after.restart",
            timestamp: String(Math.floor(Date.now() / 1000)),
            type: "text",
            text: { body: SAY },
          },
        ],
      })
    );
    await replies(2);
    expect(sentTo(owner)).toHaveLength(1);
    await app.close();
  });

  it("forgets requests older than an hour", async () => {
    running = await startAssistant({ env: { OWNER_REQUESTS_PER_HOUR: "1" } });
    await send(1);
    await running.database
      .sql`update owner_requests set notified_at = notified_at - interval '61 minutes'`;
    await send(1, 2);
    expect(sentTo(owner)).toHaveLength(2);
  });

  it("holds the rest of one turn that goes over, and says both", async () => {
    running = await startAssistant({ env: { OWNER_REQUESTS_PER_HOUR: "1" } });
    outside.answers = ask("first thing", "second thing");
    await running.say(SAY);
    await replies(1);
    expect(sentTo(owner)[0]).toContain("first thing");
    expect(sentTo(owner)[0]).not.toContain("second thing");
    expect(sentTo(CUSTOMER)[0]).toContain("noted it");
    expect(await rows()).toHaveLength(2);
  });
});

describe("stop and start again and again", () => {
  async function say(text: string, n: number) {
    await running.say(text);
    await replies(n);
  }
  const suppressed = () =>
    running.database.sql`select phone from contact_suppressions`;

  it("tells the owner once an hour, and saves and confirms every time", async () => {
    running = await startAssistant();
    for (let i = 0; i < 3; i++) {
      await say("stop", i * 2 + 1);
      expect(await suppressed()).toHaveLength(1);
      await say("start", i * 2 + 2);
    }
    await say("stop", 7);
    expect(await suppressed()).toHaveLength(1);
    expect(sentTo(CUSTOMER)[6]).toBe(sentTo(CUSTOMER)[0]);
    expect(sentTo(owner)).toHaveLength(1);
  });

  it("tells the owner again after the hour", async () => {
    running = await startAssistant();
    await say("stop", 1);
    await say("start", 2);
    await running.database
      .sql`update notification_deliveries set sent_at = sent_at - interval '61 minutes'`;
    await say("stop", 3);
    await vi.waitFor(() => expect(sentTo(owner)).toHaveLength(2));
  });

  it("does not count a notice that reached nobody", async () => {
    running = await startAssistant({ env: { ALLOWED_RECIPIENTS: CUSTOMER } });
    await say("stop", 1);
    expect(
      await running.database.sql`select 1 from notification_deliveries`
    ).toHaveLength(0);
  });
});
