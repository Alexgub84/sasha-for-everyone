/** Starts built programs as their own processes, with a clean environment. */
import { spawn, type ChildProcess } from "node:child_process";
import { fileURLToPath } from "node:url";
import { startGuardian } from "./guardian.mjs";
import { waitFor } from "./wait.js";

export const ROOT = fileURLToPath(new URL("../..", import.meta.url));

export interface Program {
  name: string;
  /** The built file, from the repository root. */
  entry: string;
  args?: string[];
  env?: Record<string, string>;
  /** What this program may use although the product does not. */
  allow?: ("worker" | "child" | "udp")[];
}

export interface Running {
  name: string;
  child: ChildProcess;
  output: () => string;
  /** The exit code, or the signal's name, once the process has ended. */
  ended: () => number | string | null;
  stop: () => Promise<void>;
}

let guardian: ReturnType<typeof startGuardian> | undefined;
/** One for each test process: it ends what the process leaves behind. */
export function guard(): ReturnType<typeof startGuardian> {
  return (guardian ??= startGuardian());
}

export function launch(program: Program, env: Record<string, string>): Running {
  const child = spawn(
    process.execPath,
    [program.entry, ...(program.args ?? [])],
    {
      cwd: ROOT,
      env: { ...env, KIT_ALLOW: (program.allow ?? []).join(), ...program.env },
      stdio: ["ignore", "pipe", "pipe"],
      // A group of its own, so that whatever it starts ends with it.
      detached: process.platform !== "win32",
    }
  );
  if (child.pid) guard().send({ op: "watch", pid: child.pid });
  let output = "";
  const collect = (chunk: Buffer): void => {
    output += chunk.toString("utf8");
  };
  child.stdout?.on("data", collect);
  child.stderr?.on("data", collect);
  let ended: number | string | null = null;
  const closed = new Promise<void>((resolve) => {
    child.once("close", (code, signal) => {
      ended = code ?? signal;
      guard().send({ op: "forget", pid: child.pid });
      resolve();
    });
  });
  return {
    name: program.name,
    child,
    output: () => output,
    ended: () => ended,
    async stop() {
      child.kill("SIGTERM");
      const force = setTimeout(() => child.kill("SIGKILL"), 5000);
      await closed;
      clearTimeout(force);
    },
  };
}

export async function waitForHealth(
  running: Running,
  url: string,
  limitMs: number
): Promise<void> {
  await waitFor(
    `${running.name} did not answer /health, so a healthy start`,
    async () => {
      if (running.ended() !== null) {
        throw new Error(
          `${running.name} stopped with code ${running.ended()} before it was healthy.`
        );
      }
      return fetch(url, { signal: AbortSignal.timeout(1000) }).then(
        (response) => response.ok,
        () => false
      );
    },
    limitMs
  ).catch((error: Error) => {
    if (running.ended() !== null) throw error;
    throw new Error(`${running.name} did not answer /health in ${limitMs} ms.`);
  });
}
