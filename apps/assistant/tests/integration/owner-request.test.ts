/**
 * A request for the owner is saved, the owner is told, and nothing is said to
 * be passed on unless it was.
 */
import { createTeamDirectory } from "@sasha/business-config";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOMER,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

let outside: Outside;
let running: Running;
const quiet = () => new Promise((r) => setTimeout(r, 300));
const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
const replies = (n: number, to = CUSTOMER) =>
  vi.waitFor(() => expect(sentTo(to)).toHaveLength(n), { timeout: 10_000 });
const ownerOf = (name: string) =>
  exampleBusiness(name).team.phonesWithRole("admin")[0]!;
const rows = () =>
  running.database
    .sql`select phone, request, notified_at from owner_requests order by id`;
const ask = (request: string, text?: string) => [
  { tool: "pass_request_to_owner", input: { request } },
  { text: text ?? "Passed on." },
];

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

const BUSINESSES = ["garden-care", "nail-salon", "dentist", "required-only"];
const WORDS = [
  ["he", "תבקשו ממנו לחזור אליי בבקשה", "העברתי את הבקשה."],
  ["en", "please ask them to call me back", "I passed it on."],
] as const;

describe.each(BUSINESSES)("%s", (business) => {
  const speaks = exampleBusiness(business).supportedLangs;
  it.each(WORDS.filter(([lang]) => speaks?.includes(lang) ?? true))(
    "%s: saves the request, tells the owner, then says so",
    async (_lang, text, said) => {
      running = await startAssistant({ business });
      outside.answers = ask("asks for a call back", said);
      await running.say(text);
      await replies(1);
      expect(sentTo(CUSTOMER)).toEqual([said]);
      expect(sentTo(ownerOf(business))).toHaveLength(1);
      expect(sentTo(ownerOf(business))[0]).toContain("asks for a call back");
      const saved = await rows();
      expect(saved).toHaveLength(1);
      expect(saved[0]!["phone"]).toBe(CUSTOMER);
      expect(saved[0]!["notified_at"]).not.toBeNull();
    }
  );
});

describe("when the owner could not be told", () => {
  it.each([
    ["garden-care", WORDS[0][1], "לא הצלחתי להעביר את הבקשה."],
    ["nail-salon", WORDS[1][1], "I couldn't pass your request on."],
    ["dentist", WORDS[0][1], "לא הצלחתי להעביר את הבקשה."],
    ["required-only", WORDS[1][1], "I couldn't pass your request on."],
  ])("%s: says so, and keeps it as not sent", async (business, text, says) => {
    running = await startAssistant({ business });
    const owner = ownerOf(business);
    outside.refuses = [owner];
    outside.answers = ask("wants a quote for the hedge", "I passed it on!");
    await running.say(text);
    await replies(1);
    const reply = sentTo(CUSTOMER)[0]!;
    expect(reply).toContain(says);
    expect(reply).not.toContain("I passed it on!");
    const contact = exampleBusiness(business).contact;
    if (contact) expect(reply).toContain(contact);
    else expect(reply).not.toMatch(/reach|לפנות ישירות|undefined/);
    const saved = await rows();
    expect(saved.map((r) => r["notified_at"])).toEqual([null]);
    const log = running.log.join("");
    expect(log).toContain("owner not told of a request");
    for (const secret of [CUSTOMER, owner, "hedge", text]) {
      expect(log).not.toContain(secret);
    }
  });

  it("has a contact to give for two of the examples and none for two", () => {
    expect(BUSINESSES.map((b) => !!exampleBusiness(b).contact)).toEqual([
      true,
      true,
      false,
      false,
    ]);
  });

  it("says so when there is no owner number at all", async () => {
    const business = exampleBusiness("garden-care");
    running = await startAssistant({
      deps: { business: { ...business, team: createTeamDirectory([]) } },
    });
    outside.answers = ask("wants a quote");
    await running.say(WORDS[1][1]);
    await replies(1);
    expect(sentTo(CUSTOMER)[0]).toContain("I couldn't pass your request on.");
    expect(sentTo(CUSTOMER)[0]).toContain(business.contact);
    expect(outside.sent).toHaveLength(1);
  });

  it("says so when it cannot be saved, and tells nobody", async () => {
    running = await startAssistant();
    await running.database.sql`drop table owner_requests`;
    outside.answers = ask("wants a quote", "I passed it on!");
    await running.say(WORDS[1][1]);
    await replies(1);
    expect(sentTo(CUSTOMER)[0]).toContain("I couldn't pass your request on.");
    expect(sentTo(ownerOf("garden-care"))).toEqual([]);
  });
});

describe("the request itself", () => {
  it("is passed even when the model then fails", async () => {
    running = await startAssistant();
    outside.answers = [ask("call me")[0]!, { status: 400 }];
    await running.say(WORDS[1][1]);
    await replies(1);
    expect(sentTo(CUSTOMER)).toEqual(["I passed your request on."]);
    expect(await rows()).toHaveLength(1);
  });

  it("with no words in it saves nothing and tells nobody", async () => {
    running = await startAssistant();
    outside.answers = [...ask("   ", "Which request?")];
    await running.say("hello");
    await replies(1);
    await quiet();
    expect([await rows(), outside.sent.length]).toEqual([[], 1]);
  });

  it("is not offered to the team", async () => {
    running = await startAssistant();
    const owner = ownerOf("garden-care");
    await running.say("hello", owner);
    await replies(1, owner);
    expect(outside.asked[0]!.tools).not.toContain("pass_request_to_owner");
  });

  it("is offered to a customer", async () => {
    running = await startAssistant();
    await running.say("hello");
    await replies(1);
    expect(outside.asked[0]!.tools).toContain("pass_request_to_owner");
    expect(outside.asked[0]!.system).toContain("pass_request_to_owner");
  });
});
