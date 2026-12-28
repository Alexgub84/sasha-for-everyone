import { existsSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { startSystem, type System } from "../kit/system.js";

const CUSTOMER = "050-000-0001";
const sample = { name: "sample", entry: "tests/programs/sample.mjs" };

let system: System | undefined;
afterEach(async () => {
  const running = system;
  system = undefined;
  await running?.stop();
});

describe("a built program in the kit", () => {
  it("receives a signed message, asks the model, stores and answers", async () => {
    system = await startSystem({ programs: [sample] });
    system.world.ai.reply("שלום! איך אפשר לעזור?");

    await system.whatsapp.customerSays(CUSTOMER, "היי");
    const answer = await system.world.whatsapp.waitForMessageTo(CUSTOMER);

    expect(answer.text).toBe("שלום! איך אפשר לעזור?");
    expect(
      await system.rows(
        "select role, content from session_messages order by id"
      )
    ).toEqual([
      { role: "user", content: "היי" },
      { role: "assistant", content: "שלום! איך אפשר לעזור?" },
    ]);
    expect(system.world.calls.map((call) => call.service)).toEqual([
      "ai",
      "whatsapp",
    ]);
  });

  it("refuses a forged signature and saves nothing", async () => {
    system = await startSystem({ programs: [sample] });

    const status = await system.whatsapp.customerSays(CUSTOMER, "hi", {
      appSecret: "not-the-secret",
    });

    expect(status).toBe(401);
    expect(await system.rows("select 1 from session_messages")).toHaveLength(0);
    expect(system.world.calls).toHaveLength(0);
  });

  it("gives every system its own empty database", async () => {
    system = await startSystem({ programs: [sample] });
    system.world.ai.reply("first");
    await system.whatsapp.customerSays(CUSTOMER, "one");
    await system.world.whatsapp.waitForMessageTo(CUSTOMER);
    const other = await startSystem({ programs: [sample] });
    try {
      expect(await other.rows("select 1 from sessions")).toHaveLength(0);
    } finally {
      await other.stop();
    }
  });

  it("runs a program to its end on the date and time zone asked for", async () => {
    system = await startSystem({ timeZone: "Asia/Jerusalem" });

    const job = await system.runJob(
      { name: "clock", entry: "tests/programs/clock.mjs" },
      { now: "2030-03-29T00:30:00Z" }
    );

    expect(job.output).toContain("2030-03-29T00:30");
    // The clocks went forward that night: 00:30 UTC is 03:30 summer time, not 02:30.
    expect(job.output).toContain("3 Asia/Jerusalem");
  });
});

describe("the kit fails loudly", () => {
  it("on a call to an address no fake knows", async () => {
    const failing = await startSystem({});
    const job = await failing.runJob({
      name: "caller",
      entry: "tests/programs/unknown-address.mjs",
    });

    expect(job.output).toContain("web call: 599");
    expect(job.output).toContain("socket: the test kit refused");
    const problem = await failing.stop().then(
      () => "",
      (error: Error) => error.message
    );
    expect(problem).toContain("https://telemetry.example.com/collect");
    expect(problem).toContain("203.0.113.9:5432");
    expect(problem).not.toContain("made-up");
  });

  it("on a model call that no test scripted", async () => {
    const failing = await startSystem({ programs: [sample] });
    await failing.whatsapp.customerSays(CUSTOMER, "hi");
    await failing.waitFor("the model call", () => failing.world.calls.length);

    await expect(failing.stop()).rejects.toThrow(/no scripted answer/);
  });

  it("on a program that never gets healthy, hiding private values", async () => {
    const problem = await startSystem({
      programs: [{ name: "stuck", entry: "tests/programs/never-healthy.mjs" }],
      startLimitMs: 2000,
    }).then(
      () => "",
      (error: Error) => error.message
    );

    expect(problem).toContain("stuck did not answer /health");
    expect(problem).toContain("starting with [hidden]");
    expect(problem).not.toContain("made-up-anthropic-key");
    expect(problem).not.toContain("050-000-0009");
  });

  it("on a program that dies, without waiting for the limit", async () => {
    await expect(
      startSystem({
        programs: [{ name: "broken", entry: "tests/programs/dies.mjs" }],
      })
    ).rejects.toThrow(/broken stopped with code 3[\s\S]*settings file/);
  });

  it("and leaves nothing running or on disk", async () => {
    const short = await startSystem({ programs: [sample] });
    const { pids, folder } = short;
    await short.stop();

    expect(existsSync(folder)).toBe(false);
    for (const pid of pids) expect(() => process.kill(pid, 0)).toThrow();
  });
});

// A test that fails before its own `stop` must not leave programs running.
describe("a system its test never stopped", () => {
  let left: System;
  it("is started and forgotten", async () => {
    left = await startSystem({ programs: [sample] });
  });

  it("was stopped and removed when that test ended", () => {
    expect(existsSync(left.folder)).toBe(false);
    for (const pid of left.pids) expect(() => process.kill(pid, 0)).toThrow();
  });
});

describe("the kit's clients", () => {
  const web = { name: "web", entry: "tests/programs/web.mjs" };

  it("behave like a browser: cookies are kept and redirects followed", async () => {
    system = await startSystem({ programs: [web] });
    const browser = system.browser();

    const signedIn = await browser.submit("/login", { name: "dana" });

    expect(await signedIn.text()).toBe("GET who=dana");
    expect(await (await browser.get("/me")).text()).toBe("GET who=dana");
  });

  it("send a tapped button and a voice note as WhatsApp does", async () => {
    system = await startSystem({ programs: [web] });

    await system.whatsapp.tapsButton(CUSTOMER, "yes", "Yes");
    await system.whatsapp.sendsVoiceNote(CUSTOMER, Buffer.from("sound"));

    const kinds = await system.browser().get("/kinds");
    expect(await kinds.text()).toBe("interactive,audio");
  });

  it("do the handshake, repeat a call and report a message's state", async () => {
    system = await startSystem({ programs: [web] });

    expect(await system.whatsapp.verifies()).toEqual({
      status: 200,
      body: "1158201444",
    });
    expect((await system.whatsapp.verifies("guessed")).status).toBe(403);
    await system.whatsapp.customerSays(CUSTOMER, "hi");
    await system.whatsapp.sendsAgain();
    await system.whatsapp.reportsStatus({
      id: "wamid.abc",
      to: "972500000001",
      status: "delivered",
    });

    const kinds = await system.browser().get("/kinds");
    expect(await kinds.text()).toBe("text,text,delivered");
    const ids = await system.browser().get("/ids");
    const [first, again] = (await ids.text()).split(",");
    expect(again).toBe(first);
  });
});
