/** A wish to stop said in free words. No real model: it is scripted here. */
import { addSuppression, isSuppressed } from "@sasha/db/contact-suppressions";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { FIXED_MESSAGES } from "../../src/messages.js";
import { ALL_MODULES } from "../../src/modules/index.js";
import { optOutCommand } from "../../src/services/opt-out.js";
import {
  startAssistant,
  stubOutside,
  type Outside,
  type Running,
} from "../helpers/outside-world.js";
import {
  NOT_STOP_WISHES,
  STOP_WISHES,
} from "../../src/modules/stop-request/phrases.js";

const TOOL = "record_stop_request";
let outside: Outside;
let running: Running;
let next = 60;
const person = () => `9725000000${next++}`;
const sentTo = (n: string) =>
  outside.sent.filter((m) => m.to === n).map((m) => m.text);
const answered = (n: string) =>
  vi.waitFor(() => expect(sentTo(n)).not.toHaveLength(0), { timeout: 10_000 });
const stopped = (n: string) => isSuppressed(running.database.db, n);

beforeAll(async () => {
  outside = stubOutside();
  running = await startAssistant({ env: { RATE_LIMIT_GLOBAL_MAX: "1000" } });
});
afterAll(async () => {
  await running.stop();
  vi.unstubAllGlobals();
});

describe("a wish to stop in free words", () => {
  it.each(STOP_WISHES)("%s is recorded and confirmed", async (text) => {
    const from = person();
    const free = optOutCommand(text) === null;
    if (free) {
      outside.answers = [{ tool: TOOL }, { text: "Sure, all done!" }];
    }
    await running.say(text, from);
    await answered(from);
    expect(await stopped(from)).toBe(true);
    const stop = FIXED_MESSAGES.stopped;
    expect([stop.he, stop.en]).toContain(sentTo(from)[0]);
    expect(sentTo(from)).toHaveLength(1);
    if (free) {
      expect(outside.asked.at(-1)!.tools).toContain(TOOL);
      expect(outside.asked.at(-1)!.system).toContain(TOOL);
    }
    next = next > 99 ? 60 : next;
  });

  it.each(NOT_STOP_WISHES)("%s is not taken for one", async (text) => {
    const from = `9725000000${next++}`;
    outside.answers = [];
    await running.say(text, from);
    await answered(from);
    expect(optOutCommand(text)).toBeNull();
    expect(await stopped(from)).toBe(false);
  });

  it("is never called done when it could not be saved", async () => {
    const from = "972500000024";
    outside.answers = [
      {
        tool: TOOL,
        before: async () => {
          await running.database
            .sql`alter table contact_suppressions add constraint closed check (false) not valid`;
        },
      },
      { text: "Done, you will get no more messages." },
    ];
    await running.say("I'd rather you left me be", from);
    await answered(from);
    expect(sentTo(from)).toEqual([FIXED_MESSAGES.stopNotSaved.en]);
    await running.database
      .sql`alter table contact_suppressions drop constraint closed`;
  });

  it("is confirmed once", async () => {
    const from = "972500000025";
    await addSuppression(running.database.db, from, "test");
    outside.answers = [{ tool: TOOL }, { text: "Done!" }];
    await running.say("honestly, leave me alone", from);
    await new Promise((r) => setTimeout(r, 500));
    expect(sentTo(from)).toEqual([]);
  });

  it("is not offered to the team", async () => {
    await running.say("שלום", "972500000002");
    await answered("972500000002");
    expect(outside.asked.at(-1)!.tools).not.toContain(TOOL);
  });

  it("has every phrase as a conversation to try on a real model", () => {
    const module = ALL_MODULES.find((m) => m.id === "stop-request");
    const scenarios = module?.qualityScenarios ?? [];
    expect(scenarios).toHaveLength(STOP_WISHES.length + NOT_STOP_WISHES.length);
  });
});
