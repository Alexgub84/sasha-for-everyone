/** Meta sends a message again, also to a server that has restarted since. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "../../src/app.js";
import { parseConfig } from "../../src/config.js";
import { FIXED_MESSAGES } from "../../src/messages.js";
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
const quiet = () => new Promise((r) => setTimeout(r, 400));
const MESSAGE = { type: "text", text: { body: "שלום" } };

beforeEach(() => {
  outside = stubOutside();
});
afterEach(async () => {
  await running.stop();
  vi.unstubAllGlobals();
});

describe("the same message again", () => {
  it("is not answered after a restart", async () => {
    running = await startAssistant();
    await running.receive(MESSAGE, "wamid.kept");
    await vi.waitFor(() => expect(outside.sent).toHaveLength(1));
    // Not yet marked done, it would be answered again at the next start.
    await vi.waitFor(async () => {
      const open = await running.database
        .sql`select 1 from inbound_messages where done_at is null`;
      expect(open).toHaveLength(0);
    });
    await running.app.close();
    const restarted = await buildApp({
      config: parseConfig(ENV),
      business: exampleBusiness("garden-care"),
      database: running.database,
      logStream: { write: () => {} },
    });
    await restarted.inject(
      signedDelivery({
        messages: [
          { from: CUSTOMER, id: "wamid.kept", timestamp: "1", ...MESSAGE },
        ],
      })
    );
    await quiet();
    await restarted.close();
    expect(outside.sent).toHaveLength(1);
    expect(outside.asked).toHaveLength(1);
  });

  it("gets the busy message once while the database is down", async () => {
    running = await startAssistant();
    await running.database.drop();
    await running.receive(MESSAGE, "wamid.down");
    await running.receive(MESSAGE, "wamid.down");
    await quiet();
    expect(outside.sent.map((m) => m.text)).toEqual([FIXED_MESSAGES.busy.he]);
    expect(outside.asked).toHaveLength(0);
  });
});
