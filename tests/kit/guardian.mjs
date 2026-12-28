// One small process that outlives the test run. It starts the test database,
// knows the programs and folders of the run, and as soon as its pipe to the
// runner closes it ends and removes them: after a normal end, Ctrl+C, a closed
// terminal or a killed runner alike.
import { execFileSync, spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import {
  appendFileSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

const SELF = fileURLToPath(import.meta.url);
const windows = process.platform === "win32";

/** The runner's side. */
export function startGuardian() {
  const child = spawn(process.execPath, [SELF, "guard"], {
    // Out of the terminal's process group, so Ctrl+C does not reach it.
    detached: true,
    stdio: ["pipe", "pipe", "ignore"],
    windowsHide: true,
  });
  const replies = createInterface({ input: child.stdout });
  // Idle, it must not keep the runner alive.
  const idle = () => {
    child.unref();
    child.stdin.unref?.();
    child.stdout.unref?.();
  };
  idle();
  const send = (message) => child.stdin.write(`${JSON.stringify(message)}\n`);
  return {
    send,
    /** For a message that is answered. */
    ask(message) {
      child.ref();
      child.stdout.ref?.();
      return new Promise((resolve, reject) => {
        replies.once("line", (line) => {
          idle();
          const reply = JSON.parse(line);
          if (reply.error) reject(new Error(reply.error));
          else resolve(reply);
        });
        send(message);
      });
    },
    /** Returns when everything is ended and removed. */
    end() {
      child.ref();
      return new Promise((resolve) => {
        child.once("exit", resolve);
        child.stdin.end();
      });
    },
  };
}

// The guardian's side.

function freePort() {
  return new Promise((resolve) => {
    const server = createServer();
    server.listen(0, "127.0.0.1", () => {
      const { port } = server.address();
      server.close(() => resolve(port));
    });
  });
}

async function startPostgres(cleanups) {
  const platform = windows ? "windows" : process.platform;
  const { initdb, pg_ctl } = await import(
    `@embedded-postgres/${platform}-${process.arch}`
  );
  const folder = mkdtempSync(join(tmpdir(), "kit-postgres-"));
  const data = join(folder, "data");
  const log = join(folder, "log");
  cleanups.push(() => {
    spawnSync(pg_ctl, ["-D", data, "-m", "immediate", "-w", "stop"], {
      stdio: "ignore",
    });
    remove(folder);
  });
  const password = randomBytes(12).toString("hex");
  writeFileSync(join(folder, "password"), `${password}\n`);
  execFileSync(
    initdb,
    [
      "-D",
      data,
      "-U",
      "postgres",
      "--auth=scram-sha-256",
      `--pwfile=${join(folder, "password")}`,
      "--encoding=UTF8",
      "--locale=C",
    ],
    { stdio: "ignore" }
  );
  const port = await freePort();
  appendFileSync(
    join(data, "postgresql.conf"),
    `port = ${port}\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\nfsync = off\n`
  );
  // No pipes: on Windows the server would keep them open and the call hang.
  const started = spawnSync(
    pg_ctl,
    ["-D", data, "-l", log, "-w", "-t", "120", "start"],
    { stdio: "ignore" }
  );
  if (started.status !== 0) {
    throw new Error(
      `The test database did not start:\n${readFileSync(log, "utf8")}`
    );
  }
  return `postgresql://postgres:${password}@127.0.0.1:${port}/postgres`;
}

const pause = new Int32Array(new SharedArrayBuffer(4));

/**
 * Removes a folder, also one that is still in use for a moment: Windows refuses
 * while any process stands in it, and a database's processes are gone a moment
 * after `pg_ctl stop` returns. `rmSync` has `maxRetries` for this, but on
 * Windows it gives up at once (seen on Node 22), so we ask again ourselves.
 */
export function remove(path) {
  const until = Date.now() + 30_000;
  for (;;) {
    try {
      rmSync(path, { recursive: true, force: true });
      return;
    } catch (error) {
      const inUse = ["EBUSY", "EPERM", "ENOTEMPTY"].includes(error.code);
      if (!inUse || Date.now() > until) throw error;
      Atomics.wait(pause, 0, 0, 100);
    }
  }
}

/**
 * A program and whatever it started. `alone` matters on Windows only: then only
 * the process itself, because it has a guardian of its own to leave running.
 */
function end(alone, pid) {
  if (windows) {
    const tree = alone ? [] : ["/t"];
    spawnSync("taskkill", ["/pid", String(pid), ...tree, "/f"], {
      stdio: "ignore",
    });
    return;
  }
  for (const target of [-pid, pid]) {
    try {
      process.kill(target, "SIGKILL");
    } catch {
      // Already gone.
    }
  }
}

function guard() {
  for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) {
    process.on(signal, () => {});
  }
  // The runner may be gone when an answer is written.
  process.stdout.on("error", () => {});
  const programs = new Map();
  const folders = new Set();
  const databases = [];
  let work = Promise.resolve();

  const handle = async ({ op, pid, path, alone }) => {
    if (op === "watch") programs.set(pid, alone);
    if (op === "forget") programs.delete(pid);
    if (op === "remove") folders.add(path);
    if (op !== "postgres") return;
    try {
      const url = await startPostgres(databases);
      process.stdout.write(`${JSON.stringify({ url })}\n`);
    } catch (error) {
      process.stdout.write(`${JSON.stringify({ error: error.message })}\n`);
    }
  };

  const lines = createInterface({ input: process.stdin });
  lines.on("line", (line) => {
    work = work.then(() => handle(JSON.parse(line)));
  });
  lines.on("close", async () => {
    await work;
    programs.forEach(end);
    for (const stop of databases) stop();
    folders.forEach(remove);
    process.exit(0);
  });
}

if (process.argv[1] === SELF && process.argv[2] === "guard") guard();
