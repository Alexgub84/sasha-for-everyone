/** `npm run check:settings`: the built program, which starts nothing. */
import { createServer, type AddressInfo } from "node:net";
import { expect, it } from "vitest";
import { startSystem } from "../../kit/system.js";
import { assistantProgram, type AssistantOptions } from "./assistant.js";

async function check(options: AssistantOptions) {
  let connections = 0;
  const database = createServer((socket) => {
    connections += 1;
    socket.destroy();
  });
  await new Promise<void>((done) => database.listen(0, "127.0.0.1", done));
  const { port } = database.address() as AddressInfo;
  const system = await startSystem({});
  try {
    const program = assistantProgram("garden-care", {
      ...options,
      env: {
        DATABASE_URL: `postgresql://name:hidden@127.0.0.1:${port}/nothing`,
        ...options.env,
      },
    });
    const result = await system.runJob({
      ...program,
      name: "check-settings",
      entry: "apps/assistant/dist/check-settings.js",
    });
    expect(system.world.calls).toEqual([]);
    expect(connections).toBe(0);
    return result;
  } finally {
    database.close();
    await system.stop();
  }
}

it("says in one sentence that right settings are right", async () => {
  const { code, output } = await check({});
  expect(output).toMatch(/^The settings are right.*\.\r?\n$/);
  expect(code).toBe(0);
});

it("lists every fault, one line each, and exits with 1", async () => {
  const { code, output } = await check({
    settings: (yaml) =>
      yaml.replace(/^timezone: .*$/m, 'timezone: "Mars/Olympus"'),
    env: { META_APP_SECRET: "", AI_API_KEY: "hidden value" },
  });
  expect(code).toBe(1);
  for (const name of ["timezone", "META_APP_SECRET", "AI_API_KEY"]) {
    expect(output).toMatch(new RegExp(`- ${name}: .*Example: `));
  }
  expect(output).not.toContain("hidden");
});
