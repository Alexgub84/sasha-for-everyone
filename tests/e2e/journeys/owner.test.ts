/** "Stop", and a request passed on to the owner. */
import { expect, it } from "vitest";
import type { System } from "../../kit/system.js";
import {
  given,
  OWNERS,
  logged,
  say,
  sentTo,
  startAssistant,
  type Business,
} from "./assistant.js";

const CUSTOMER = "972500000062";

const approve = (system: System, business: Business): void =>
  system.world.whatsapp.approveTemplate(
    "example_owner_update",
    OWNERS[business].templates,
    1
  );

it.each([
  {
    way: "a fixed phrase",
    business: "garden-care",
    wish: "הסר",
    tool: false,
    confirmation: "לא יישלחו אליך יותר הודעות",
    question: "כמה עולה גיזום?",
    answer: "תלוי בגודל הגינה",
  },
  {
    way: "free words, through the tool",
    business: "nail-salon",
    wish: "I'd rather you never wrote to this phone",
    tool: true,
    confirmation: "We will not send you messages on our own any more.",
    question: "How much is a manicure?",
    answer: "It depends on the style.",
  },
] as const)(
  "stops on $way, tells the owner once and still answers ($business)",
  async (journey) => {
    const system = await startAssistant(journey.business);
    const owner = OWNERS[journey.business].phone;
    approve(system, journey.business);
    if (journey.tool) {
      system.world.ai.reply("en");
      system.world.ai.callTool("record_stop_request", {});
      system.world.ai.reply("Done, you are off my list.");
    }

    await say(system, CUSTOMER, journey.wish);

    expect(sentTo(system, CUSTOMER)).toHaveLength(1);
    expect(sentTo(system, CUSTOMER)[0]).toContain(journey.confirmation);
    // A fixed phrase never reaches the model.
    expect(given(system)).toHaveLength(journey.tool ? 3 : 0);
    if (journey.tool) {
      expect(given(system)[1]!.tools).toContain("record_stop_request");
    }
    const list = "select phone, reason from contact_suppressions";
    expect(await system.rows(list)).toEqual([
      { phone: CUSTOMER, reason: "asked in chat" },
    ]);
    expect(sentTo(system, owner)).toHaveLength(1);
    expect(sentTo(system, owner)[0]).toContain(`+${CUSTOMER}`);

    system.world.ai.reply(journey.answer);
    await say(system, CUSTOMER, journey.question);

    expect(sentTo(system, CUSTOMER)).toHaveLength(2);
    expect(sentTo(system, CUSTOMER)[1]).toBe(journey.answer);
    expect(await system.rows(list)).toHaveLength(1);
    expect(sentTo(system, owner)).toHaveLength(1);
  }
);

const REQUEST = "לקבוע שיחה על כתר";

async function asksForTheOwner(system: System): Promise<void> {
  system.world.ai.callTool("pass_request_to_owner", { request: REQUEST });
  system.world.ai.reply("העברתי את זה לאלון");
  await say(system, CUSTOMER, "תבקש מאלון להתקשר אליי בקשר לכתר");
}

const requests = (system: System): Promise<Record<string, unknown>[]> =>
  system.rows(
    "select phone, request, notified_at is not null as told from owner_requests"
  );

it("saves a request and tells the owner (dentist, Hebrew)", async () => {
  const system = await startAssistant("dentist");
  approve(system, "dentist");

  await asksForTheOwner(system);

  expect(given(system)[0]!.tools).toContain("pass_request_to_owner");
  expect(await requests(system)).toEqual([
    { phone: CUSTOMER, request: REQUEST, told: true },
  ]);
  const notices = sentTo(system, OWNERS.dentist.phone);
  expect(notices).toHaveLength(1);
  expect(notices[0]).toContain(`+${CUSTOMER}`);
  expect(notices[0]).toContain(REQUEST);
  expect(sentTo(system, CUSTOMER)).toEqual(["העברתי את זה לאלון"]);
});

it("keeps a request marked as not sent when the notice is refused (dentist, Hebrew)", async () => {
  const system = await startAssistant("dentist");
  // No approved template, and the owner never wrote: WhatsApp refuses both.

  await asksForTheOwner(system);

  expect(await requests(system)).toEqual([
    { phone: CUSTOMER, request: REQUEST, told: false },
  ]);
  expect(sentTo(system, OWNERS.dentist.phone)).toEqual([]);
  // Her own words said it was passed on, so they are not sent.
  expect(sentTo(system, CUSTOMER)).toEqual(["לא הצלחתי להעביר את הבקשה."]);
  await logged(system, "owner not told of a request");
  expect(system.output()).not.toContain(CUSTOMER);
  expect(system.output()).not.toContain("כתר");
});
