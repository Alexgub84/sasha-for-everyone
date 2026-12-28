/**
 * At the reply limit of a conversation: the customer is told, the owner hears
 * once, silence for an hour, then a new conversation.
 */
import { isSuppressed } from "@sasha/db/contact-suppressions";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  CUSTOMER,
  exampleBusiness,
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";

const TOLD =
  "This conversation has reached its limit for now, and I let the business owner know. Please write again in an hour.";
const NOT_TOLD =
  "This conversation has reached its limit for now. It was not passed on to the business. Please write again in an hour.";

const business = exampleBusiness("garden-care");
const owner = business.team.phonesWithRole("admin")[0]!;
let outside: Outside;
let running: Running;

const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
/** Every message taken in has been dealt with, so silence can be judged. */
const settled = () =>
  vi.waitFor(
    async () => {
      const open = await running.database
        .sql`select 1 from inbound_messages where done_at is null`;
      expect(open).toHaveLength(0);
    },
    { timeout: 10_000 }
  );
async function say(text: string, from?: string): Promise<void> {
  await running.say(text, from);
  await settled();
}
const minutesPass = (n: number) =>
  running.database
    .sql`update notification_deliveries set sent_at = sent_at - make_interval(mins => ${n})`;
const kept = (content: string) =>
  running.database
    .sql`select conversation_id from session_messages where content = ${content}`;
const start = async () => {
  running = await startAssistant({ env: { AI_MAX_TURNS_PER_SESSION: "1" } });
};

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running?.stop();
  vi.unstubAllGlobals();
});

describe("the reply limit of a conversation", () => {
  it("at the turn limit the owner is told once and the conversation reopens after the pause", async () => {
    await start();
    await say("hello there");
    await say("and the second thing");
    expect(sentTo(CUSTOMER)[1]).toBe(TOLD);
    expect(sentTo(owner)).toHaveLength(1);
    expect(sentTo(owner)[0]).toContain(`+${CUSTOMER}`);
    // By the approved template only: free text does not reach a quiet owner.
    expect(
      outside.sent.filter((m) => m.to === owner).map((m) => m.type)
    ).toEqual(["template"]);

    await say("are you still there");
    await minutesPass(59);
    await say("hello again please");
    expect(sentTo(CUSTOMER)).toHaveLength(2);
    expect(sentTo(owner)).toHaveLength(1);
    expect(outside.asked).toHaveLength(1);
    expect(await kept("are you still there")).toHaveLength(1);

    await minutesPass(2);
    await say("what about tomorrow");
    expect(sentTo(CUSTOMER)[2]).toBe("Happy to help.");
    expect(outside.asked).toHaveLength(2);
    expect(outside.asked[1]!.all).not.toContain("are you still there");
    const [before] = await kept("hello there");
    const [after] = await kept("what about tomorrow");
    expect(after!["conversation_id"]).not.toBe(before!["conversation_id"]);
  });

  it("still saves and confirms stop inside the pause", async () => {
    await start();
    await say("hello there");
    await say("and the second thing");
    await say("stop");
    expect(await isSuppressed(running.database.db, CUSTOMER)).toBe(true);
    expect(sentTo(CUSTOMER)).toHaveLength(3);
    expect(sentTo(CUSTOMER)[2]).toContain("We will not send you messages");
  });

  it("never says the owner was told when the notice was refused, and tries again silently", async () => {
    await start();
    await say("hello there");
    outside.refuses.push(owner);
    await say("and the second thing");
    expect(sentTo(CUSTOMER)[1]).toBe(
      `${NOT_TOLD} You can reach the business directly: ${business.contact}`
    );
    expect(sentTo(owner)).toHaveLength(0);

    outside.refuses.length = 0;
    await say("are you still there");
    await say("hello again please");
    expect(sentTo(CUSTOMER)).toHaveLength(2);
    expect(sentTo(owner)).toHaveLength(1);
  });

  it("gives a team member the pause and no notice", async () => {
    await start();
    await say("hello there", owner);
    await say("and the second thing", owner);
    await say("are you still there", owner);
    expect(sentTo(owner)).toHaveLength(2);
    expect(sentTo(owner)[1]).toContain(NOT_TOLD);
    expect(outside.sent.filter((m) => m.type === "template")).toHaveLength(0);
  });
});
