/** A dead database, a model that hangs and a wrong setting at start. */
import postgres from "postgres";
import { expect, inject, it } from "vitest";
import { startSystem, type System } from "../../kit/system.js";
import {
  assistantProgram,
  conversation,
  customerWords,
  given,
  logged,
  say,
  sentTo,
  settled,
  startAssistant,
} from "./assistant.js";

const CUSTOMER = "972500000065";

/**
 * A real outage of this system's database alone: the server refuses new
 * connections to it and ends the open ones.
 */
async function outage(system: System): Promise<() => Promise<void>> {
  const [{ name }] = (await system.rows(
    "select current_database() as name"
  )) as [{ name: string }];
  const server = async (statement: string): Promise<void> => {
    const sql = postgres(inject("kitDatabase").serverUrl, { max: 1 });
    await sql.unsafe(statement).finally(() => sql.end({ timeout: 5 }));
  };
  await server(`alter database ${name} allow_connections false`);
  await server(
    `select pg_terminate_backend(pid) from pg_stat_activity where datname = '${name}'`
  );
  return () => server(`alter database ${name} allow_connections true`);
}

const health = async (system: System): Promise<number> =>
  (await fetch(`${system.url()}/health`)).status;

it("says it once when the database falls, and carries on when it is back (salon, English)", async () => {
  const system = await startAssistant("nail-salon");
  system.world.ai.reply("en");
  system.world.ai.reply("First answer.");
  system.world.ai.reply("Third answer.");
  await say(system, CUSTOMER, "Do you have a slot?");

  const restore = await outage(system);
  expect(await health(system)).toBe(503);
  expect(
    await system.whatsapp.customerSays(CUSTOMER, "A private thing of mine")
  ).toBe(200);
  await system.waitFor(
    "the busy message",
    () => sentTo(system, CUSTOMER).length === 2
  );
  expect(sentTo(system, CUSTOMER)[1]).toBe(
    "Sorry, I can't answer right now. Please write again in a few minutes."
  );
  // Meta got its 200, but may deliver again all the same.
  expect(await system.whatsapp.sendsAgain()).toBe(200);
  expect(given(system)).toHaveLength(2);

  await restore();
  await system.waitFor(
    "the database to be back",
    async () => (await health(system)) === 200
  );
  await say(system, CUSTOMER, "Are you there?");

  expect(sentTo(system, CUSTOMER)).toHaveLength(3);
  expect(sentTo(system, CUSTOMER)[2]).toBe("Third answer.");
  expect((await conversation(system)).map((r) => r["content"])).toEqual([
    "Do you have a slot?",
    "First answer.",
    "Are you there?",
    "Third answer.",
  ]);
  expect(JSON.stringify(given(system).at(-1))).not.toContain("private thing");
  await logged(system, "message not taken");
  const log = system.output();
  for (const private_ of [CUSTOMER, "private thing", "First answer"]) {
    expect(log, private_).not.toContain(private_);
  }
  expect(log).not.toMatch(/postgres(ql)?:\/\//);
});

it("gives up on a model that hangs, and answers the next message (dentist, Hebrew)", async () => {
  const system = await startAssistant("dentist", {
    settings: (yaml) =>
      `${yaml}\nmodelTimeLimits: { perCallSeconds: 1, totalSeconds: 1 }\n`,
  });
  system.world.ai.failNext({ slowMs: 600_000 });

  await say(system, CUSTOMER, "יש תור מחר?");

  expect(sentTo(system, CUSTOMER)).toEqual([
    "סליחה, אין כרגע אפשרות לענות. אפשר לכתוב שוב בעוד כמה דקות.",
  ]);
  await logged(system, '"reason":"timeout"');
  expect(await system.rows("select 1 from ai_calls")).toEqual([]);

  system.world.ai.reply("יש מחר בעשר");
  await system.whatsapp.customerSays(CUSTOMER, "אז?");
  await settled(system);

  expect(sentTo(system, CUSTOMER)[1]).toBe("יש מחר בעשר");
  // The question that got no answer is still part of the conversation. The
  // model's client puts two messages in a row from one side into one.
  const asked = given(system).at(-1)!.messages;
  expect(asked.map((m) => customerWords(m.text))).toEqual(["יש תור מחר?\nאז?"]);
  expect((await conversation(system)).map((r) => r["content"])).toEqual([
    "יש תור מחר?",
    "אז?",
    "יש מחר בעשר",
  ]);
});

it.each([
  {
    wrong: "a time zone that does not exist",
    program: assistantProgram("nail-salon", {
      settings: (yaml) =>
        yaml.replace(/^timezone: .*$/m, 'timezone: "Mars/Olympus"'),
    }),
    said: /timezone: .*Example: timezone: "Asia\/Jerusalem"/,
  },
  {
    wrong: "an empty secret",
    program: assistantProgram("garden-care", {
      env: { META_APP_SECRET: "" },
    }),
    said: /META_APP_SECRET: .*Example: the App Secret of your Meta app/,
  },
])(
  "stops at start on $wrong and names the field with an example",
  async (journey) => {
    const system = await startSystem({});

    const { code, output } = await system.runJob(journey.program);

    expect(code).toBe(1);
    expect(output).toMatch(journey.said);
    expect(system.world.calls).toEqual([]);
    expect(await system.rows("select 1 from inbound_messages")).toEqual([]);
  }
);

it("a start with two wrong settings names both and ends", async () => {
  const system = await startSystem({});
  try {
    const { code, output } = await system.runJob(
      assistantProgram("garden-care", {
        settings: (yaml) =>
          yaml.replace(/^timezone: .*$/m, 'timezone: "Mars/Olympus"'),
        env: { AI_API_KEY: "hidden value" },
      })
    );
    expect(code).toBe(1);
    for (const name of ["timezone", "AI_API_KEY"]) {
      expect(output).toMatch(new RegExp(`- ${name}: .*Example: `));
    }
    expect(output).not.toContain("hidden");
  } finally {
    await system.stop();
  }
});
