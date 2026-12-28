/** The list the built assistant runs, and the one switch on it. */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  activeFor,
  ALL_MODULES,
  everyModule,
} from "../../../apps/assistant/src/modules/index.js";
import { ROOT, type Program } from "../../kit/programs.js";
import { startSystem, type System } from "../../kit/system.js";
import {
  assistantProgram,
  given,
  logged,
  say,
  sentTo,
  settled,
  startAssistant,
  type Business,
} from "./assistant.js";

const CUSTOMER = "972500000061";
const SILENCED = "972500000099";

const withSample = (
  block: string | null,
  env: Record<string, string> = { SAMPLE_KEY: "made-up" }
): Program => ({
  ...assistantProgram("garden-care", {
    ...(block
      ? {
          settings: (yaml) =>
            yaml.replace(/^modules:\r?\n/m, `modules:\n  sample: ${block}\n`),
        }
      : {}),
    env,
  }),
  entry: "tests/programs/with-sample.mjs",
});

const delivery = (system: System): Promise<Response> =>
  fetch(`${system.url()}/webhook/sample`, {
    method: "POST",
    headers: { "content-type": "application/json", "x-sample": "signed" },
    body: JSON.stringify({ to: CUSTOMER }),
  });

/** How many rows every table of the database holds. */
async function tableRows(system: System): Promise<Record<string, number>> {
  const tables = await system.rows(
    "select table_name from information_schema.tables where table_schema = 'public'"
  );
  const counts: Record<string, number> = {};
  for (const { table_name } of tables) {
    const [row] = await system.rows(
      `select count(*)::int as n from "${String(table_name)}"`
    );
    counts[String(table_name)] = row!["n"] as number;
  }
  return counts;
}

const suppressed = async (system: System): Promise<unknown[]> =>
  (await system.rows("select phone from contact_suppressions order by 1")).map(
    (row) => row["phone"]
  );

describe("a module added to the built assistant", () => {
  it("is used while it is on", async () => {
    const system = await startSystem({ programs: [withSample("{}")] });
    system.world.ai.reply("Hello.");
    await say(system, CUSTOMER, "שלום");

    expect(given(system)[0]!.tools).toContain("sample_tool");
    expect(given(system)[0]!.instructions).toContain("## Sample");
    await system.waitFor("the turn hook", async () =>
      (await suppressed(system)).includes(CUSTOMER)
    );
    expect((await delivery(system)).status).toBe(200);
    await fetch(`${system.url()}/sample/jobs`, { method: "POST" });
    expect(await suppressed(system)).toEqual([
      CUSTOMER,
      "972500000097",
      "972500000098",
    ]);
    expect(sentTo(system, CUSTOMER)).toEqual(["Hello.", "From sample"]);

    await say(system, SILENCED, "שלום");
    expect(given(system)).toHaveLength(1);
    expect(sentTo(system, SILENCED)).toEqual([]);

    const thrown = await fetch(`${system.url()}/sample/throws`);
    expect([thrown.status, await thrown.json()]).toEqual([500, { ok: false }]);
    await settled(system);
    await logged(system, "request failed");
    expect(system.output()).not.toMatch(/Dana|972500000021/);
  });

  it("adds nothing while it is off", async () => {
    const system = await startSystem({
      programs: [withSample("{ enabled: false }")],
    });
    const before = await tableRows(system);
    expect((await delivery(system)).status).toBe(200);
    expect((await fetch(`${system.url()}/sample/throws`)).status).toBe(404);
    expect(system.world.calls).toEqual([]);
    expect(await tableRows(system)).toEqual(before);
    await logged(system, "delivery for a module that is off");

    system.world.ai.reply("Hello.");
    await say(system, SILENCED, "שלום");
    expect(given(system)[0]!.tools).not.toContain("sample_tool");
    expect(given(system)[0]!.instructions).not.toContain("## Sample");
    expect(await suppressed(system)).toEqual([]);
  });

  it("ends the start when it is on without its setting", async () => {
    const system = await startSystem();
    const { code, output } = await system.runJob(withSample("{}", {}));
    expect(code).toBe(1);
    expect(output).toContain("sample is on, but SAMPLE_KEY is not set");
  });

  it("writes no private value when it drops a failure", async () => {
    const system = await startSystem();
    const { code, output } = await system.runJob(
      withSample("{}", { SAMPLE_KEY: "made-up", SAMPLE_CRASH: "1" })
    );
    expect(code).toBe(1);
    expect(output).toContain("unhandled failure");
    expect(output).not.toMatch(/Dana|972500000021/);
  });
});

/** The stop and the request to the owner are not offered to the team. */
const CUSTOMERS_ONLY = ["record_stop_request", "pass_request_to_owner"];

describe("the built assistant", () => {
  it.each([
    ["garden-care", "972500000001"],
    ["nail-salon", "972500000031"],
    ["required-only", "972500000041"],
    ["dentist", "972500000051"],
  ])("offers %s the tools of its modules that are on", async (name, owner) => {
    const business = name as Business;
    const yaml = readFileSync(join(ROOT, `examples/${name}.yaml`), "utf8");
    const enabledModules = new Map(
      everyModule(ALL_MODULES)
        .filter((e) => new RegExp(`^  ${e.module.id}:`, "m").test(yaml))
        .map((e) => [e.module.id, {}])
    );
    const expected = activeFor(ALL_MODULES, { enabledModules }, "customer")
      .flatMap((e) => e.module.toolNames.customer ?? [])
      .sort();

    const system = await startAssistant(business);
    system.world.ai.reply("בסדר");
    system.world.ai.reply("בסדר");
    await say(system, CUSTOMER, "שלום");
    await say(system, owner, "שלום");

    const tools = given(system).map((call) => [...call.tools].sort());
    expect(tools).toEqual([
      expected,
      expected.filter((tool) => !CUSTOMERS_ONLY.includes(tool)),
    ]);
  });

  it("has every folder of src/modules in its list", () => {
    const folders = readdirSync(join(ROOT, "apps/assistant/src/modules"), {
      withFileTypes: true,
    })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name);
    expect(everyModule(ALL_MODULES).map((e) => e.module.id)).toEqual(
      expect.arrayContaining(folders)
    );
  });

  it("is built without the sample", () => {
    const dist = join(ROOT, "apps/assistant/dist");
    const naming = readdirSync(dist, { recursive: true, encoding: "utf8" })
      .filter((file) => file.endsWith(".js"))
      .filter((file) =>
        /with-sample|sample_tool|webhook\/sample|SAMPLE_KEY/.test(
          readFileSync(join(dist, file), "utf8")
        )
      );
    expect(naming).toEqual([]);
  });
});
