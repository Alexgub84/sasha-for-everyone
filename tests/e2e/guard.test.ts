/** Nothing gets out of a program under test unseen, and nothing runs live. */
import { spawnSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { ROOT, type Program } from "../kit/programs.js";
import { startSystem } from "../kit/system.js";

type Allow = NonNullable<Program["allow"]>;

/** What the probe printed, and what `stop` then complained about. */
async function probe(action: string, allow: Allow = []) {
  const system = await startSystem({});
  const job = await system.runJob({
    name: "probe",
    entry: "tests/programs/probe.mjs",
    args: [action],
    allow,
  });
  const problem = await system.stop().then(
    () => "",
    (error: Error) => error.message.split("\n--- ")[0]!
  );
  return { output: job.output, problem };
}

describe("nothing gets out unseen", () => {
  it.each([
    ["worker", "a worker thread"],
    ["child", "a child process"],
    ["udp", "a UDP socket"],
  ])("a %s fails the test by name", async (action, name) => {
    const { output, problem } = await probe(action);

    expect(output).toContain(`the test kit refused ${name}`);
    expect(problem).toContain(name);
  });

  it.each(["worker", "child", "udp"] as const)(
    "a %s passes when the test allows it",
    async (action) => {
      const { output } = await probe(action, [action]);

      expect(output).not.toContain("refused a");
    }
  );

  it.each(["tcp", "tls", "http2"])(
    "a %s connection away is reported, bytes sent or not",
    async (action) => {
      expect((await probe(action)).problem).toContain("203.0.113.9:443");
    }
  );

  it.each(["udp-bind", "udp-connect", "udp-send"])(
    "%s on a socket made by hand fails the test by name",
    async (action) => {
      expect((await probe(action)).problem).toContain("a UDP socket");
    }
  );

  it("a connection written to inside a web call's response is reported", async () => {
    expect((await probe("in-response")).problem).toContain("203.0.113.9:443");
  });

  it("also in an allowed child given settings of its own", async () => {
    const { problem } = await probe("child-tcp", ["child"]);

    expect(problem).toContain("203.0.113.9:443");
  });

  it("lets web calls on any port and this computer through", async () => {
    const web = await probe("web");
    const local = await probe("local");

    expect(web.output).toMatch(/web \d{3}\nweb \d{3}\nhttps \d{3}/);
    expect(local.output).toContain("local hello");
    expect(web.problem).not.toContain("leaves this computer");
    expect(local.problem).toBe("");
  });
});

describe("never live", () => {
  const load = (env: Record<string, string>) =>
    spawnSync(
      process.execPath,
      [
        "--import",
        pathToFileURL(`${ROOT}/tests/kit/preload.mjs`).href,
        "-e",
        "console.log('ran')",
      ],
      { env: { PATH: process.env["PATH"], ...env }, encoding: "utf8" }
    );
  const test = {
    KIT_OUTSIDE_URL: "http://127.0.0.1:9",
    KIT_REPORT: "unused",
  };

  it.each<[string, Record<string, string>]>([
    ["no kit around it", { NODE_ENV: "production" }],
    [
      "an outside world elsewhere",
      { ...test, KIT_OUTSIDE_URL: "http://a.example" },
    ],
    [
      "a hosting platform's live settings",
      { ...test, RAILWAY_ENVIRONMENT_NAME: "production" },
    ],
    ["a Heroku dyno", { ...test, DYNO: "web.1" }],
    ["a Fly app", { ...test, FLY_APP_NAME: "made-up" }],
    ["a Render service", { ...test, RENDER: "true" }],
    ["a Vercel deployment", { ...test, VERCEL: "1" }],
    [
      "a report in a folder that is not there",
      { ...test, KIT_REPORT: "/no-such-folder/report" },
    ],
  ])("the preload refuses to load with %s", (_name, env) => {
    const run = load(env);

    expect(run.status).not.toBe(0);
    expect(run.stdout).not.toContain("ran");
    expect(run.stderr).toContain("refuses to load");
  });

  it("is in no build output and no production dependency", () => {
    const built = [
      "packages/business-config",
      "packages/db",
      "apps/assistant",
    ].flatMap((name) => {
      const dist = `${ROOT}/${name}/dist`;
      return readdirSync(dist, { recursive: true, encoding: "utf8" })
        .filter((file) => file.endsWith(".js"))
        .map((file) => readFileSync(`${dist}/${file}`, "utf8"));
    });
    expect(built.length).toBeGreaterThan(5);
    expect(built.join("\n")).not.toMatch(
      /tests\/kit|outside-world|KIT_[A-Z]|mswjs|embedded-postgres/
    );
    const lock = JSON.parse(
      readFileSync(`${ROOT}/package-lock.json`, "utf8")
    ) as { packages: Record<string, { dev?: boolean }> };
    for (const name of [
      "@mswjs/interceptors",
      "embedded-postgres",
      "googleapis",
    ]) {
      expect(lock.packages[`node_modules/${name}`]?.dev, name).toBe(true);
    }
  });
});
