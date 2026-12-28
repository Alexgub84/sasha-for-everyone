/**
 * The whole system for one test: a database of its own, the fake outside world,
 * and the built programs, used the way WhatsApp and a browser use them.
 */
import { generateKeyPairSync, randomBytes } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import postgres from "postgres";
import { expect, inject, onTestFinished } from "vitest";
import { MADE_UP } from "../outside-world/made-up.js";
import {
  startOutsideWorld,
  type OutsideWorld,
} from "../outside-world/world.js";
import { browser, type Browser } from "./browser.js";
import { createDatabase, databaseUrl, dropDatabase } from "./database.js";
import { remove } from "./guardian.mjs";
import { freePort } from "./net.js";
import {
  guard,
  launch,
  ROOT,
  waitForHealth,
  type Program,
  type Running,
} from "./programs.js";
import { redact } from "./redact.js";
import { waitFor } from "./wait.js";
import { whatsappClient, type WhatsAppClient } from "./whatsapp-client.js";

export interface SystemOptions {
  /** Servers to start, each with a PORT of its own and a /health address. */
  programs?: Program[];
  /** The moment the programs believe it is, as an ISO date. */
  now?: string;
  /** The computer's time zone as the programs see it. */
  timeZone?: string;
  startLimitMs?: number;
}

export interface System {
  world: OutsideWorld;
  /** Sends to the first program's webhook. */
  whatsapp: WhatsAppClient;
  browser: (program?: string) => Browser;
  url: (program?: string) => string;
  rows: (query: string) => Promise<Record<string, unknown>[]>;
  waitFor: typeof waitFor;
  /** Runs a program to its end, such as a scheduled job. */
  runJob: (
    program: Program,
    options?: { now?: string }
  ) => Promise<{ code: number | string; output: string }>;
  /** Stops and removes everything, then fails if something unexpected happened. */
  stop: () => Promise<void>;
  /**
   * Stops the programs and starts them again on the same database, at a later
   * time when `now` is given. What they kept in memory is gone.
   */
  restart: (options?: { now?: string }) => Promise<void>;
  /** What the started programs, not jobs, have written, as they wrote it. */
  output: () => string;
  pids: number[];
  folder: string;
}

/** Made-up settings, shaped like real ones. */
function madeUpSettings(): Record<string, string> {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return {
    ...MADE_UP,
    ANTHROPIC_API_KEY: "made-up-anthropic-key",
    OPENAI_API_KEY: "made-up-openai-key",
    META_APP_SECRET: "made-up-app-secret",
    GOOGLE_SERVICE_ACCOUNT_JSON: Buffer.from(
      JSON.stringify({
        client_email: "assistant@example.iam.gserviceaccount.com",
        private_key: privateKey.export({ type: "pkcs8", format: "pem" }),
      })
    ).toString("base64"),
  };
}

const lastLines = (output: string): string =>
  output.trimEnd().split("\n").slice(-40).join("\n");

export async function startSystem(
  options: SystemOptions = {}
): Promise<System> {
  const { serverUrl, template } = inject("kitDatabase");
  const database = `kit_${randomBytes(6).toString("hex")}`;
  const folder = mkdtempSync(join(tmpdir(), "kit-"));
  const settings = madeUpSettings();
  let offset = options.now ? Date.parse(options.now) - Date.now() : 0;
  const running: Running[] = [];
  const ports = new Map<string, number>();
  const finished: string[] = [];
  const written: string[] = [];

  guard().send({ op: "remove", path: folder });
  const report = join(folder, "kit-report");
  await createDatabase(serverUrl, database, template);
  const url = databaseUrl(serverUrl, database);
  const world = await startOutsideWorld({ now: () => Date.now() + offset });
  const sql = postgres(url, { max: 1, onnotice: () => {} });

  function environment(now?: string): Record<string, string> {
    // Only what Node needs to run on each system; nothing of the developer's.
    const inherited = Object.fromEntries(
      ["PATH", "SystemRoot", "PATHEXT"].flatMap((name) =>
        process.env[name] ? [[name, process.env[name]!]] : []
      )
    );
    return {
      ...inherited,
      ...settings,
      HOME: folder,
      USERPROFILE: folder,
      TMPDIR: folder,
      TEMP: folder,
      TMP: folder,
      NODE_ENV: "production",
      TZ: options.timeZone ?? "UTC",
      DATABASE_URL: url,
      NODE_OPTIONS: `--import ${pathToFileURL(join(ROOT, "tests/kit/preload.mjs")).href}`,
      KIT_OUTSIDE_URL: world.url,
      KIT_ALLOW_HOSTS: new URL(url).hostname,
      KIT_REPORT: report,
      ...(now ? { KIT_NOW: now } : {}),
    };
  }

  const secrets = [...Object.values(settings), new URL(url).password];
  const sent: string[] = [];
  const hide = (text: string): string => redact(text, secrets, sent);
  const logs = (): string =>
    hide(
      [
        ...running.map((p) => `--- ${p.name}\n${lastLines(p.output())}`),
        ...finished,
      ].join("\n")
    );
  /** What a person needs to see why something did not happen. */
  const explain = (): string =>
    [
      "Last calls to the fakes:",
      ...hide(
        world.calls
          .slice(-10)
          .map((c) => `${c.service} ${c.method} ${c.url} ${c.status}`)
          .join("\n") || "none"
      ).split("\n"),
      logs(),
    ].join("\n");
  const explaining: typeof waitFor = (what, check, limitMs) =>
    waitFor(what, check, limitMs).catch((error: Error) => {
      throw new Error(`${hide(error.message)}\n${explain()}`);
    });
  world.whatsapp.waitForMessageTo = (phone, limitMs) =>
    explaining(
      `a WhatsApp message to ${phone}`,
      () => world.whatsapp.sentTo(phone)[0],
      limitMs
    );

  /** The programs that have ended, although nothing told them to. */
  async function dead(): Promise<string[]> {
    const found: string[] = [];
    for (const program of running) {
      // Asked, not only watched: on Windows a program's port closes before the
      // news of its end arrives.
      const answers =
        program.ended() === null &&
        (await fetch(`${urlOf(program.name)}/health`, {
          signal: AbortSignal.timeout(5000),
        }).then(
          (response) => response.ok,
          () => false
        ));
      if (!answers) {
        const how = program.ended() ?? "it no longer answers /health";
        found.push(`${program.name} stopped by itself (${how})`);
      }
    }
    return found;
  }

  async function problems(): Promise<string[]> {
    const found = world.takeProblems();
    if (existsSync(report)) {
      found.push(...readFileSync(report, "utf8").split("\n").filter(Boolean));
    }
    return [...found, ...(await dead())];
  }

  let stopped = false;
  async function teardown(): Promise<void> {
    stopped = true;
    await Promise.all(running.map((program) => program.stop()));
    await sql.end({ timeout: 5 });
    await world.close();
    await dropDatabase(serverUrl, database);
    remove(folder);
  }

  const urlOf = (name?: string): string => {
    const port = ports.get(name ?? options.programs?.[0]?.name ?? "");
    if (!port) throw new Error(`No running program named ${name ?? "at all"}`);
    return `http://127.0.0.1:${port}`;
  };

  /** The date the programs are to believe, when it is not the real one. */
  const clock = (): string | undefined =>
    offset ? new Date(Date.now() + offset).toISOString() : undefined;

  function keepOutput(program: Running): void {
    written.push(program.output());
    finished.push(`--- ${program.name}\n${lastLines(program.output())}`);
  }

  /** Another process can take a free port before the program opens it. */
  async function startProgram(program: Program, now?: string): Promise<void> {
    for (let retries = 2; ; retries--) {
      const port = await freePort();
      const started = launch(program, {
        ...environment(now),
        PORT: String(port),
      });
      running.push(started);
      ports.set(program.name, port);
      try {
        return await waitForHealth(
          started,
          `${urlOf(program.name)}/health`,
          options.startLimitMs ?? 30_000
        );
      } catch (error) {
        const taken =
          started.ended() !== null && started.output().includes("EADDRINUSE");
        if (!taken || retries === 0) throw error;
        keepOutput(running.pop()!);
      }
    }
  }

  async function startPrograms(now?: string): Promise<void> {
    for (const program of options.programs ?? []) {
      await startProgram(program, now);
    }
  }

  try {
    await startPrograms(options.now);
  } catch (error) {
    const output = logs();
    await teardown();
    throw new Error(`${hide((error as Error).message)}\n${output}`);
  }

  const whatsapp = whatsappClient({
    webhookUrl: () => `${urlOf()}/webhook/meta`,
    appSecret: settings["META_APP_SECRET"]!,
    phoneNumberId: MADE_UP.META_PHONE_NUMBER_ID,
    verifyToken: MADE_UP.META_VERIFY_TOKEN,
    fake: world.whatsapp,
    sent: (text) => sent.push(text),
  });
  world.whatsapp.onStatus = whatsapp.reportsStatus;

  const system: System = {
    world,
    whatsapp,
    browser: (name) => browser(() => urlOf(name)),
    url: urlOf,
    rows: async (query) => [...(await sql.unsafe(query))],
    waitFor: explaining,
    async runJob(program, jobOptions) {
      const job = launch(program, environment(jobOptions?.now ?? clock()));
      try {
        await waitFor(
          `the end of ${program.name}`,
          () => job.ended() !== null,
          60_000
        ).catch(async (error: Error) => {
          await job.stop();
          throw new Error(`${error.message}\n${hide(job.output())}`);
        });
        return { code: job.ended()!, output: job.output() };
      } finally {
        finished.push(`--- ${program.name}\n${lastLines(job.output())}`);
      }
    },
    async stop() {
      if (stopped) return;
      const found = await problems();
      const output = logs();
      await teardown();
      if (found.length > 0) {
        throw new Error(
          `Something happened that no test expected:\n- ${hide(found.join("\n- "))}\n${output}`
        );
      }
    },
    async restart(restartOptions) {
      if (restartOptions?.now) {
        offset = Date.parse(restartOptions.now) - Date.now();
      }
      // A program that died is a failure, as at the end: `stop` says so.
      if ((await dead()).length > 0) await system.stop();
      await Promise.all(running.map((program) => program.stop()));
      running.splice(0).forEach(keepOutput);
      await startPrograms(clock());
    },
    output: () =>
      [...written, ...running.map((program) => program.output())].join(""),
    get pids() {
      return running.map((program) => program.child.pid!);
    },
    folder,
  };
  // A test that fails before its own `stop` still leaves nothing behind. A
  // system made in a `beforeAll` hook is outside a test: stop it in `afterAll`.
  if (expect.getState().currentTestName) onTestFinished(() => system.stop());
  return system;
}
