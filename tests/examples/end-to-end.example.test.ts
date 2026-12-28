/**
 * End to end: a built program, used as WhatsApp uses it. The program here is
 * the kit's small stand-in; the assistant takes its place when it exists.
 */
import { afterEach, expect, it } from "vitest";
import { startSystem, type System } from "../kit/system.js";

let system: System;
afterEach(async () => {
  await system.stop();
});

it("still answers when the model says its limit was reached", async () => {
  system = await startSystem({
    programs: [{ name: "sample", entry: "tests/programs/sample.mjs" }],
  });
  system.world.ai.failNext("limit");
  system.world.ai.reply("Sorry for the wait. How can I help?");

  await system.whatsapp.customerSays("050-000-0001", "Are you there?");
  await system.world.whatsapp.waitForMessageTo("050-000-0001");

  expect(system.world.whatsapp.sentTo("050-000-0001")).toHaveLength(1);
  expect(await system.rows("select 1 from session_messages")).toHaveLength(2);
});
