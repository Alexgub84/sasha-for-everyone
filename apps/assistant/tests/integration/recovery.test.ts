/** A message taken but not answered, because the program stopped. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { claimInboundMessage } from "@sasha/db/inbound-messages";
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
let log: string[];
const quiet = () => new Promise((r) => setTimeout(r, 400));

beforeEach(() => {
  outside = stubOutside();
  log = [];
});
afterEach(async () => {
  await running.stop();
  vi.unstubAllGlobals();
});

async function restart() {
  const app = await buildApp({
    config: parseConfig({ ...ENV, INBOUND_DEBOUNCE_MS: "100" }),
    business: exampleBusiness("garden-care"),
    database: running.database,
    logStream: { write: (line) => void log.push(line) },
  });
  await app.ready();
  return app;
}

/** The program stops while the model is still thinking. */
async function stopMidAnswer(...texts: string[]) {
  running = await startAssistant({ env: { INBOUND_DEBOUNCE_MS: "100" } });
  outside.answers = [{ hang: true }];
  for (const text of texts) {
    await running.say(text);
  }
  await vi.waitFor(() => expect(outside.asked).toHaveLength(1));
  await running.app.close();
}

const rows = () =>
  running.database
    .sql`select message_id, payload, done_at from inbound_messages`;

describe("a message left unanswered", () => {
  it("is answered at the next start, once", async () => {
    await stopMidAnswer("מתי אתם פתוחים", "ביום שישי");
    const second = await restart();
    await vi.waitFor(() => expect(outside.sent).toHaveLength(1), {
      timeout: 10_000,
    });
    expect(outside.asked.at(-1)!.last).toContain("ביום שישי");
    expect(outside.asked.at(-1)!.all).toContain("מתי אתם פתוחים");
    await vi.waitFor(async () => {
      const kept = await rows();
      expect(kept.filter((r) => r["done_at"] === null)).toEqual([]);
      expect(kept.map((r) => r["payload"])).toEqual([null, null]);
    });
    await second.close();
    const third = await restart();
    await quiet();
    await third.close();
    expect(outside.sent).toHaveLength(1);
  });

  it("is only logged when it is old", async () => {
    await stopMidAnswer("מתי אתם פתוחים");
    await running.database
      .sql`update inbound_messages set received_at = received_at - interval '3 hours'`;
    const second = await restart();
    await vi.waitFor(() => expect(log.join("")).toContain("too old to answer"));
    await quiet();
    await second.close();
    expect(outside.sent).toEqual([]);
    expect((await rows())[0]!["payload"]).toBeNull();
    expect(log.join("")).not.toContain("פתוחים");
    expect(log.join("")).not.toContain(CUSTOMER);
  });

  it("keeps no words of a message that was answered", async () => {
    running = await startAssistant();
    await running.say("שלום");
    await running.receive({ type: "image" });
    await vi.waitFor(async () => {
      const kept = await rows();
      expect(kept).toHaveLength(2);
      expect(kept.map((r) => r["payload"])).toEqual([null, null]);
      expect(kept.every((r) => r["done_at"] !== null)).toBe(true);
    });
  });

  it("loses ids that are older than the days they are kept", async () => {
    running = await startAssistant();
    await running.database
      .sql`insert into inbound_messages (message_id, received_at) values ('old', now() - interval '15 days'), ('newer', now() - interval '13 days')`;
    const second = await restart();
    await vi.waitFor(async () =>
      expect((await rows()).map((r) => r["message_id"])).toEqual(["newer"])
    );
    await second.close();
  });
});

describe("the history after a restart", () => {
  const history = () =>
    running.database
      .sql`select role, content from session_messages order by id`;

  it("holds the person's line once", async () => {
    await stopMidAnswer("when are you open on Friday?");
    const second = await restart();
    await vi.waitFor(() => expect(outside.sent).toHaveLength(1), {
      timeout: 10_000,
    });
    await quiet();
    expect((await history()).map((r) => r["role"])).toEqual([
      "user",
      "assistant",
    ]);
    await second.close();
  });

  it("sends the saved reply when only the mark was missing", async () => {
    running = await startAssistant();
    await running.say("when are you open on Friday?");
    await vi.waitFor(async () => {
      expect((await rows())[0]!["done_at"]).not.toBeNull();
    });
    await running.app.close();
    const payload = JSON.stringify({
      kind: "text",
      messageId: (await rows())[0]!["message_id"] as string,
      from: CUSTOMER,
      text: "when are you open on Friday?",
      timestamp: Date.now() - 1000,
    });
    await running.database.sql`
      update inbound_messages
      set done_at = null, payload = ${payload}::text::jsonb`;
    const second = await restart();
    await vi.waitFor(() => expect(outside.sent).toHaveLength(2), {
      timeout: 10_000,
    });
    await quiet();
    expect(outside.asked).toHaveLength(1);
    expect(await history()).toHaveLength(2);
    await second.close();
  });
});

/** Waits until that many queries of this database stand before a lock. */
const waiting = (n: number) =>
  vi.waitFor(
    async () => {
      const [row] = await running.database.sql`select count(*)::int as n
        from pg_stat_activity
        where wait_event_type = 'Lock' and datname = current_database()`;
      expect(row!["n"]).toBe(n);
    },
    { timeout: 10_000 }
  );

it.each([
  {
    slow: "taking the old messages",
    lock: "select * from inbound_messages for update",
    reads: false,
  },
  {
    slow: "reading the settings",
    lock: "lock table business_settings in access exclusive mode",
    reads: true,
  },
])(
  "answers a message that arrives during recovery after the old ones, with $slow slow",
  async ({ lock, reads }) => {
    running = await startAssistant();
    await running.app.close();
    const old = ["first", "second", "third", "fourth"];
    for (const [i, text] of old.entries()) {
      await claimInboundMessage(running.database.db, `wamid.old.${i}`, {
        kind: "text",
        from: CUSTOMER,
        messageId: `wamid.old.${i}`,
        timestamp: Date.now(),
        text,
      });
    }
    const app = await buildApp({
      config: parseConfig({ ...ENV, INBOUND_DEBOUNCE_MS: "500" }),
      business: exampleBusiness("garden-care"),
      database: running.database,
      logStream: { write: (line) => void log.push(line) },
    });
    const holder = await running.database.sql.reserve();
    await holder`begin`;
    await holder.unsafe(lock);
    await app.ready();
    await waiting(1);
    const live = app
      .inject(
        signedDelivery({
          messages: [
            {
              from: CUSTOMER,
              id: "wamid.live",
              timestamp: String(Math.floor(Date.now() / 1000)),
              type: "text",
              text: { body: "newest" },
            },
          ],
        })
      )
      .then((response) => response.statusCode);
    if (reads) await waiting(2);
    else {
      await vi.waitFor(async () => expect(await rows()).toHaveLength(5), {
        timeout: 10_000,
      });
      // A read asked after the message's own: its own is back by now.
      await app.inject({ method: "GET", url: "/health" });
    }
    await holder`commit`;
    holder.release();
    expect(await live).toBe(200);
    // After the pause that gathers messages, and the answer to them.
    await vi.waitFor(
      async () => {
        expect((await rows()).filter((r) => r["done_at"] === null)).toEqual([]);
      },
      { timeout: 10_000 }
    );
    await app.close();
    // The person's words only: ours around them are not theirs.
    const [, words] = outside.asked[0]!.last.match(
      /<user_message>([^<]*)<\/user_message>/
    )!;
    expect(words!.split("\n")).toEqual([...old, "newest"]);
    expect(outside.asked).toHaveLength(1);
  },
  30_000
);

it("reads the settings once for all the messages it takes up", async () => {
  await stopMidAnswer("first");
  for (const text of ["second", "third"]) {
    await claimInboundMessage(running.database.db, `wamid.old.${text}`, {
      kind: "text",
      from: CUSTOMER,
      messageId: `wamid.old.${text}`,
      timestamp: Date.now(),
      text,
    });
  }
  const app = await buildApp({
    config: parseConfig({ ...ENV, INBOUND_DEBOUNCE_MS: "100" }),
    business: exampleBusiness("garden-care"),
    database: running.database,
    logStream: { write: (line) => void log.push(line) },
  });
  const select = vi.spyOn(running.database.db, "select");
  await app.ready();
  await vi.waitFor(() => expect(outside.sent).toHaveLength(1), {
    timeout: 10_000,
  });
  const reads = select.mock.calls.filter(
    ([fields]) => fields && "version" in fields
  );
  expect(reads).toHaveLength(1);
  await app.close();
});
