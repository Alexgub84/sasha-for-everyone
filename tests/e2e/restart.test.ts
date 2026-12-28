/** Starting programs again, and starting them at all on a busy computer. */
import { describe, expect, it } from "vitest";
import { startSystem } from "../kit/system.js";

const message = (call: Promise<unknown>): Promise<string> =>
  call.then(
    () => "",
    (error: Error) => error.message
  );
const times = (text: string, part: string): number =>
  text.split(part).length - 1;

const portTaken = (count: number) => ({
  name: "port-taken",
  entry: "tests/programs/port-taken.mjs",
  env: { TAKEN_TIMES: String(count) },
});

describe("restart", () => {
  it("fails the test when a program had already died", async () => {
    const system = await startSystem({
      programs: [{ name: "stays", entry: "tests/programs/stays.mjs" }],
    });
    process.kill(system.pids[0]!, "SIGKILL");
    await system.waitFor("the program to be gone", () =>
      fetch(`${system.url()}/health`).then(
        () => false,
        () => true
      )
    );

    const shown = await message(system.restart());

    expect(shown).toContain("stays stopped by itself");
    expect(shown).toContain("--- stays");
  });

  it("moves the clock of jobs run afterwards too", async () => {
    const system = await startSystem({ now: "2030-01-07T08:00:00Z" });
    await system.restart({ now: "2031-05-05T10:00:00Z" });

    const job = await system.runJob({
      name: "clock",
      entry: "tests/programs/clock.mjs",
    });

    expect(job.output).toContain("2031-05-05T10:0");
  });
});

describe("a program that dies at start", () => {
  it("is started again when its port was taken, twice at most", async () => {
    const system = await startSystem({ programs: [portTaken(2)] });

    expect((await fetch(`${system.url()}/health`)).ok).toBe(true);
    expect(times(system.output(), "Error: listen EADDRINUSE")).toBe(2);
  });

  it("fails when the port is taken a third time", async () => {
    const shown = await message(startSystem({ programs: [portTaken(3)] }));

    expect(shown).toContain("stopped with code 1 before it was healthy");
    expect(times(shown, "--- port-taken")).toBe(3);
  });

  it("fails at once for any other reason", async () => {
    const shown = await message(
      startSystem({
        programs: [{ name: "dies", entry: "tests/programs/dies.mjs" }],
      })
    );

    expect(shown).toContain("dies stopped with code 3");
    expect(times(shown, "--- dies")).toBe(1);
  });
});
