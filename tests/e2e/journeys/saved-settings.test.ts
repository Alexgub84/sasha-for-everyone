/** The built programs once a database holds the settings. */
import { expect, it } from "vitest";
import { startSystem } from "../../kit/system.js";
import { assistantProgram, say, sentTo } from "./assistant.js";

const CUSTOMER = "972500000061";

const versions = async (system: {
  rows: (query: string) => Promise<Record<string, unknown>[]>;
}) =>
  (await system.rows("select version from business_settings order by 1")).map(
    (row) => row["version"]
  );

it("replaces the saved settings only when --confirm is given", async () => {
  const system = await startSystem({
    programs: [assistantProgram("garden-care")],
  });
  const changed = assistantProgram("garden-care", {
    settings: (yaml) => yaml.replace(/^brandName: .*$/m, 'brandName: "Other"'),
  });
  const replace = (args: string[]) =>
    system.runJob({
      ...changed,
      name: "replace-settings",
      entry: "apps/assistant/dist/replace-settings.js",
      args,
    });

  const listed = await replace([]);
  expect([listed.code, await versions(system)]).toEqual([0, [1]]);
  expect(listed.output).toContain("- brandName");
  expect(listed.output).toContain("Nothing was written");
  expect(listed.output).not.toContain("Other");

  const written = await replace(["--confirm"]);
  expect(written.output).toContain("Saved as version 2.");
  expect([written.code, await versions(system)]).toEqual([0, [1, 2]]);
});

it.each([
  ["missing", { BUSINESS_CONFIG_PATH: "no/such-file.yaml" }],
  ["wrong", { BUSINESS_CONFIG_B64: Buffer.from("id: 1").toString("base64") }],
])(
  "starts and answers from the database with its settings file %s",
  async (_how, env) => {
    const program = assistantProgram("garden-care");
    const system = await startSystem({ programs: [program] });
    Object.assign(program.env!, env);
    await system.restart();

    system.world.ai.reply("Hello.");
    await say(system, CUSTOMER, "שלום");
    expect(sentTo(system, CUSTOMER)).toEqual(["Hello."]);
    expect(await versions(system)).toEqual([1]);
  }
);

it("tells settings:replace on a database without tables to migrate", async () => {
  const system = await startSystem({});
  await system.rows("drop schema public cascade");
  await system.rows("create schema public");
  const result = await system.runJob({
    ...assistantProgram("garden-care"),
    name: "replace-settings",
    entry: "apps/assistant/dist/replace-settings.js",
  });
  expect(result.output).toMatch(/database has no tables.*npm run db:migrate/);
  expect(result.code).toBe(1);
});
