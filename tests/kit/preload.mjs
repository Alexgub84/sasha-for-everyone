// Loaded with `node --import` into every program the kit starts, never into a
// build. It redirects web calls, reports and refuses whatever else would leave
// the computer or escape these rules, and sets the clock.
import childProcess from "node:child_process";
import { AsyncLocalStorage } from "node:async_hooks";
import dgram from "node:dgram";
import { appendFileSync, existsSync } from "node:fs";
import http from "node:http";
import https from "node:https";
import { syncBuiltinESMExports } from "node:module";
import { Socket } from "node:net";
import { dirname } from "node:path";
import workers from "node:worker_threads";
import { intercept, isLocal } from "./redirect.mjs";

const env = process.env;

// Never live: only a program a test started, towards a stand-in on this
// computer, and never where a hosting platform runs it for real.
const outside = env.KIT_OUTSIDE_URL;
if (
  !outside ||
  !isLocal(new URL(outside).hostname) ||
  !env.KIT_REPORT ||
  !existsSync(dirname(env.KIT_REPORT)) ||
  // Each is set by a hosting platform for what it runs.
  ["RAILWAY_ENVIRONMENT_NAME", "DYNO", "FLY_APP_NAME", "RENDER", "VERCEL"].some(
    (name) => env[name]
  )
) {
  throw new Error(
    "The test kit's preload refuses to load: this program was not started by a test."
  );
}

const allowedHosts = new Set((env.KIT_ALLOW_HOSTS ?? "").split(","));
const allowed = new Set((env.KIT_ALLOW ?? "").split(","));
/** Written at once: the program may end right after. The kit reads it. */
const report = (what) => appendFileSync(env.KIT_REPORT, `${what}\n`);

/** Refuses a connection that would leave the computer, unless `passes` says so. */
function guard(passes) {
  const connect = Socket.prototype.connect;
  Socket.prototype.connect = function (...args) {
    const first = Array.isArray(args[0]) ? args[0][0] : args[0];
    const to =
      typeof first === "object"
        ? first
        : typeof first === "number"
          ? { port: first, host: typeof args[1] === "string" ? args[1] : "" }
          : { path: first };
    if (
      to.path ||
      !to.host ||
      isLocal(to.host) ||
      allowedHosts.has(to.host) ||
      passes(to)
    ) {
      return connect.apply(this, args);
    }
    report(`a connection to ${to.host}:${to.port}, which leaves this computer`);
    const error = new Error(
      `the test kit refused a connection to ${to.host}:${to.port}`
    );
    process.nextTick(() => this.destroy(error));
    return this;
  };
}

// Two guards, one on each side of the web redirect.
// Under it: every real connection the redirect did not take. The redirect first
// opens a pretend one that never leaves the process, known by its name lookup.
// The pinned version of @mswjs/interceptors and the kit's tests hold this.
guard((to) => to.lookup?.name === "mockLookup");

intercept(outside);

// Over it: the redirect waits for a first request before it lets a connection
// go, so anything that is not a web call is refused here, as it connects. A web
// call is one made through fetch, http or https.
const web = new AsyncLocalStorage();
const asWeb = (owner, name) => {
  const real = owner[name];
  owner[name] = function (...args) {
    return web.run(true, () => real.apply(this, args));
  };
};
asWeb(globalThis, "fetch");
for (const module of [http, https]) {
  asWeb(module, "request");
  asWeb(module, "get");
}
guard(() => web.getStore() === true);

// What the product does not use, and what would slip past the rules above.
const refuse = (kind, name) => {
  report(`${name}, which no test allowed (allow: ["${kind}"])`);
  throw new Error(`the test kit refused ${name}`);
};

if (!allowed.has("worker")) {
  workers.Worker = class {
    constructor() {
      refuse("worker", "a worker thread");
    }
  };
}

/** An allowed child keeps the kit, also when it is given settings of its own. */
const kit = Object.fromEntries(
  Object.entries(env).filter(([key]) => /^(KIT_|NODE_OPTIONS$)/.test(key))
);
const isOptions = (value) =>
  value !== null && typeof value === "object" && !Array.isArray(value);
for (const name of [
  "spawn",
  "spawnSync",
  "exec",
  "execSync",
  "execFile",
  "execFileSync",
  "fork",
]) {
  const real = childProcess[name];
  childProcess[name] = function (...args) {
    if (!allowed.has("child")) refuse("child", "a child process");
    return real.apply(
      this,
      args.map((arg) =>
        isOptions(arg) && arg.env
          ? { ...arg, env: { ...arg.env, ...kit } }
          : arg
      )
    );
  };
}

if (!allowed.has("udp")) {
  const udp = () => refuse("udp", "a UDP socket");
  dgram.createSocket = udp;
  for (const name of ["bind", "connect", "send"]) {
    dgram.Socket.prototype[name] = udp;
  }
}

// So that `import { spawn } from "node:child_process"` sees all of the above.
syncBuiltinESMExports();

// shortcut: moves Date only, not timers and not the database's own now(), and
// not Intl formatting with no date given. Extend when a test needs one of them.
if (process.env.KIT_NOW) {
  const RealDate = Date;
  const offset = RealDate.parse(process.env.KIT_NOW) - RealDate.now();
  const now = () => RealDate.now() + offset;
  globalThis.Date = new Proxy(RealDate, {
    construct: (target, args, newTarget) =>
      Reflect.construct(target, args.length ? args : [now()], newTarget),
    apply: () => new RealDate(now()).toString(),
    get: (target, key, receiver) =>
      key === "now" ? now : Reflect.get(target, key, receiver),
  });
}
