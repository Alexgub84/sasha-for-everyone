/** A failure says what happened, and shows nothing private. */
import postgres from "postgres";
import { describe, expect, inject, it } from "vitest";
import { redact } from "../kit/redact.js";
import { startSystem } from "../kit/system.js";

const stays = { name: "stays", entry: "tests/programs/stays.mjs" };
const sample = { name: "sample", entry: "tests/programs/sample.mjs" };
const message = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => "",
    (error: Error) => error.message
  );

describe("a wait that runs out", () => {
  it("shows what was waited for, the last calls and the logs", async () => {
    const system = await startSystem({ programs: [sample] });
    system.world.ai.failNext("refusal");
    system.world.whatsapp.failNext("refusal");
    await system.whatsapp.customerSays("050-000-0001", "my secret wish");

    const shown = await message(
      system.world.whatsapp.waitForMessageTo("050-000-0001", 3000)
    );
    await system.stop().catch(() => {});

    expect(shown).toContain("a WhatsApp message to");
    expect(shown).toMatch(/ai POST https:\/\/api\.anthropic\.com\S+ 200/);
    expect(shown).toContain("--- sample");
    expect(shown).not.toContain("050-000-0001");
  });

  it("hides the message texts the test sent", async () => {
    const system = await startSystem({ programs: [stays] });
    await system.whatsapp.customerSays("050-000-0001", "my secret wish");

    const shown = await message(
      system.waitFor("my secret wish to matter", () => false, 100)
    );
    await system.stop().catch(() => {});

    expect(shown).not.toContain("secret wish");
  });
});

describe("what a failure shows", () => {
  it("has no number, address or key in it", async () => {
    const shown = await message(
      startSystem({
        programs: [{ name: "leaky", entry: "tests/programs/private.mjs" }],
      })
    );

    expect(shown).toContain("leaky stopped with code 3");
    expect(shown).toContain("call [hidden] or [hidden] or [hidden]");
    for (const value of [
      "made-up-",
      "PRIVATE KEY",
      "MII",
      "000-000",
      "000 0003",
      "972500000004",
      "7700 900123",
      "000.0005",
      "dana.cohen",
      "abcdefghij",
      "eyJ",
    ]) {
      expect(shown, value).not.toContain(value);
    }
    // The database password, in the address.
    expect(shown).not.toMatch(
      /postgres(?:ql)?:\/\/[^:@\s/]+:(?!\[hidden\])[^@\s]+@/
    );
  });
});

describe("hiding", () => {
  it.each([
    ["a number split by spaced hyphens", "050 - 000 - 0001"],
    ["a number split by en dashes", "050 \u2013 000 \u2013 0001"],
    ["a number split by underscores", "+972_50_000_0001"],
    ["a number split by non-breaking spaces", "050\u00a0000\u00a00001"],
    ["an address in a link", "dana%40example.com"],
    ["a webhook secret", ["whsec", "abcDEF123456"].join("_")],
    ["a client secret", ["GOCSPX", "abc123DEF456"].join("-")],
    ["basic sign-in", "ZGFuYTpodW50ZXIy"],
    ["a password setting", "hunter2"],
  ])("hides %s", (name, value) => {
    const before = name.startsWith("basic")
      ? "Authorization: Basic "
      : name.startsWith("a password")
        ? "DB_PASSWORD="
        : "value: ";

    expect(redact(`${before}${value} end`, [])).toBe(`${before}[hidden] end`);
  });

  const message = 'first line\nשורה שנייה "כאן"';
  const json = JSON.stringify({ text: message });
  const ascii = json.replace(
    /[\u0080-\uffff]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  );

  it.each([
    ["as it was", message],
    ["in JSON", json],
    ["in JSON with Hebrew escaped", ascii],
  ])("hides a sent message of two lines, %s", (_name, log) => {
    const shown = redact(log, [], [message]);

    expect(shown).toContain("[hidden]");
    expect(shown).not.toMatch(/first|שורה|u05/);
  });

  it.each([
    "2030-01-07 08:00",
    "2030-01-07 - 2030-01-09",
    "07/01/2030 - 09/01/2030",
    "07.01.2030 10:00 - 11:00",
    "price 12000 - 15000",
    "\u20aa1,200 - 1,500",
    "$10,000 - 15000 - 20000",
    "order 12345678, status 200 after 30000 ms",
    "wamid.a1b2c3d4e5f6a1b2c3d4e5f6 event3",
    "Basic settings and Basic understanding",
  ])("leaves %s", (text) => {
    expect(redact(text, [])).toBe(text);
  });
});

describe("what a system leaves and takes", () => {
  it("drops its database when it stops", async () => {
    const system = await startSystem({});
    const [{ name }] = (await system.rows(
      "select current_database() as name"
    )) as [{ name: string }];
    await system.stop();

    const sql = postgres(inject("kitDatabase").serverUrl, { max: 1 });
    const found = await sql`select 1 from pg_database where datname = ${name}`;
    await sql.end();

    expect(found).toHaveLength(0);
  });

  it("fails when a program that was healthy stops by itself", async () => {
    const system = await startSystem({ programs: [stays] });
    await fetch(`${system.url()}/exit`);
    await system.waitFor("the program to be gone", () =>
      fetch(system.url()).then(
        () => false,
        () => true
      )
    );

    await expect(system.stop()).rejects.toThrow(/stays stopped by itself/);
  });

  it("gives a program only the kit's settings, set to production", async () => {
    process.env["DEVELOPER_CANARY"] = "from-the-developer";
    const system = await startSystem({});
    const job = await system.runJob({
      name: "environment",
      entry: "tests/programs/environment.mjs",
    });
    await system.stop();
    delete process.env["DEVELOPER_CANARY"];
    const env = JSON.parse(job.output) as Record<string, string>;

    expect(env["NODE_ENV"]).toBe("production");
    expect(env).not.toHaveProperty("DEVELOPER_CANARY");
    expect(Object.keys(env)).not.toContain("USER");
    expect(env["HOME"]).toBe(system.folder);
  });
});
