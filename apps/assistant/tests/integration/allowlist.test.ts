/** A trial copy writes only to the listed numbers, and says nothing else did. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { parseConfig } from "../../src/config.js";
import { withRecipientAllowlist } from "../../src/services/channel/with-allowlist.js";
import {
  CUSTOMER,
  ENV,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

let outside: Outside;
let running: Running | undefined;
const owner = exampleBusiness("garden-care").team.phonesWithRole("admin")[0]!;
const texts = () => outside.sent.map((m) => m.text);
const replies = (n: number) =>
  vi.waitFor(() => expect(outside.sent).toHaveLength(n), { timeout: 10_000 });

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  running = undefined;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const trial = () => startAssistant({ env: { ALLOWED_RECIPIENTS: CUSTOMER } });

it("a dropped send is never a success, for any kind of send", async () => {
  const sent = vi.fn();
  const channel = withRecipientAllowlist(
    { sendMessage: sent, sendOwnerNotice: sent, sendCustomerNotice: sent },
    [CUSTOMER],
    { info() {}, warn() {}, error() {}, debug() {} }
  );
  const chat = "972500000099@c.us";
  const opts = { templateName: "t", params: [], lang: "en" as const };
  for (const result of [
    await channel.sendMessage(chat, "a"),
    await channel.sendOwnerNotice(chat, "a"),
    await channel.sendCustomerNotice(chat, "a", opts),
  ]) {
    expect(result).toEqual({
      success: false,
      error: "not on the allowed recipients list",
    });
  }
  expect(sent).not.toHaveBeenCalled();
});

it("a request to an owner who is not listed is not called passed on", async () => {
  running = await trial();
  outside.answers = [
    { tool: "pass_request_to_owner", input: { request: "call me" } },
    { text: "I passed it on to the owner." },
  ];
  await running.say("please ask them to call me back");
  await replies(1);
  expect(texts()[0]).toContain("I couldn't pass your request on.");
  const rows = await running.database
    .sql`select notified_at from owner_requests`;
  expect(rows.map((r) => r["notified_at"])).toEqual([null]);
  expect(running.log.join("")).toContain("owner not told of a request");
});

it("a stop notice to an owner who is not listed is logged as not sent", async () => {
  running = await trial();
  await running.say("stop");
  await replies(1);
  expect(outside.sent.map((m) => m.to)).not.toContain(owner);
  expect(running.log.join("")).toContain("owner not told of a stop request");
});

it("a reply to a customer who is not listed is logged as not sent", async () => {
  running = await trial();
  await running.say("hello there, are you open?", "972500000099");
  await vi.waitFor(() =>
    expect(running!.log.join("")).toContain("reply was not sent")
  );
  expect(outside.sent).toEqual([]);
});

describe("the setting", () => {
  it.each([
    "+972-500000093",
    "972 50 000 0093",
    "0500000093",
    "972500000093@c.us",
    "972500000001,owner",
  ])("%s is refused at start, by name and never by value", (value) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(() => parseConfig({ ...ENV, ALLOWED_RECIPIENTS: value })).toThrow(
      /ALLOWED_RECIPIENTS.*digits only/s
    );
    try {
      parseConfig({ ...ENV, ALLOWED_RECIPIENTS: value });
    } catch (err) {
      expect(String(err)).not.toMatch(/500000093|0500000093/);
    }
  });

  it.each([",", " , , "])(
    "with only separators (%s) is refused, not read as no restriction",
    (value) => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect(() => parseConfig({ ...ENV, ALLOWED_RECIPIENTS: value })).toThrow(
        /ALLOWED_RECIPIENTS.*no number/s
      );
    }
  );

  it("takes numbers with spaces around the commas", () => {
    const config = parseConfig({
      ...ENV,
      ALLOWED_RECIPIENTS: " 972500000093 ,972500000001,",
    });
    expect(config.ALLOWED_RECIPIENTS).toEqual(["972500000093", "972500000001"]);
  });
});
