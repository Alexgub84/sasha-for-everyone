// check-unused refuses code that nothing calls, unless docs/not-yet-used.md
// lists it, and refuses a list line that is no longer true. Each test runs the
// script on a small project of its own.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "check-unused.mjs"
);

const HEAD = "| Name | File | Why it is kept |\n| --- | --- | --- |\n";
const row = (name, file, why = "planned") =>
  `| \`${name}\` | \`${file}\` | ${why} |\n`;

// A library package and an app that starts at index.ts.
const BASE = {
  "packages/lib/package.json": JSON.stringify({
    name: "@x/lib",
    exports: { "./store": { default: "./dist/store.js" } },
  }),
  "packages/lib/src/store.ts": `
    export interface Store { get(): number }
    export function createStore(): Store { return { get: () => 1 }; }
  `,
  "apps/bot/package.json": JSON.stringify({ name: "@x/bot" }),
  "apps/bot/src/index.ts": `
    import { createStore } from "@x/lib/store";
    console.log(createStore().get());
  `,
};

function check(t, files = {}, rows = "") {
  const root = mkdtempSync(join(tmpdir(), "unused-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const all = {
    ...BASE,
    "docs/not-yet-used.md": `# Present, not yet used\n\n${HEAD}${rows}`,
    ...files,
  };
  for (const [path, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  try {
    execFileSync(process.execPath, [SCRIPT], {
      cwd: root,
      encoding: "utf8",
      stdio: "pipe",
    });
    return { status: 0, output: "" };
  } catch (error) {
    return { status: error.status, output: error.stderr };
  }
}

function passes(t, files, rows) {
  const { status, output } = check(t, files, rows);
  assert.equal(status, 0, output);
}

function refused(t, files, rows, ...reasons) {
  const { status, output } = check(t, files, rows);
  assert.equal(status, 1, `expected a refusal, got ${status}: ${output}`);
  for (const reason of reasons) assert.match(output, reason);
  return output;
}

const EXTRA = "apps/bot/src/extra.ts";
const NEVER = { [EXTRA]: "export function neverCalled() {}" };

const STORE = "packages/lib/src/store.ts";
// The store with a method that the app does not call.
const WIDER = {
  [STORE]: `
    export interface Store { get(): number; drop(): void }
    export function createStore(): Store { return { get: () => 1, drop: () => {} }; }
  `,
};

test("a project where everything is called passes", (t) => {
  passes(t);
});

test("a new export nothing calls is refused", (t) => {
  refused(
    t,
    NEVER,
    "",
    /neverCalled/,
    /apps\/bot\/src\/extra\.ts/,
    /use it/,
    /docs\/not-yet-used\.md with a reason/
  );
});

test("a constant and a class nothing calls are refused", (t) => {
  refused(
    t,
    { [EXTRA]: "const a = 1; class B {} export { a as LIMIT, B };" },
    "",
    /LIMIT/,
    /\bB\b/
  );
});

test("an import or a re-export alone is not a call", (t) => {
  refused(
    t,
    {
      ...NEVER,
      "apps/bot/src/barrel.ts": 'export { neverCalled } from "./extra.js";',
      "apps/bot/src/other.ts": 'import { neverCalled } from "./barrel.js";',
    },
    "",
    /neverCalled/
  );
});

test("a function that only calls itself is refused", (t) => {
  refused(
    t,
    { [EXTRA]: "export function again(): void { again(); }" },
    "",
    /again/
  );
});

test("a call from a test is not a call", (t) => {
  const call = 'import { neverCalled } from "./extra.js"; neverCalled();';
  refused(
    t,
    {
      ...NEVER,
      "apps/bot/src/extra.test.ts": call,
      "apps/bot/tests/extra.ts": call.replace("./", "../src/"),
    },
    "",
    /neverCalled/
  );
});

test("a call from a script of the app, or from its own file, counts", (t) => {
  passes(t, {
    ...NEVER,
    "apps/bot/scripts/page.ts":
      'import { neverCalled } from "../src/extra.js"; neverCalled();',
    "apps/bot/src/own.ts": "export const one = 1; console.log({ one });",
  });
});

test("a new interface method nothing calls is refused", (t) => {
  refused(t, WIDER, "", /Store\.drop/, /packages\/lib\/src\/store\.ts/);
});

test("a method that a wrapper only passes on is refused", (t) => {
  refused(
    t,
    {
      ...WIDER,
      "apps/bot/src/wrap.ts": `
        import type { Store } from "@x/lib/store";
        function wrap(inner: Store): Store {
          return { get: () => inner.get(), drop: () => inner.drop() };
        }
        console.log(wrap);
      `,
    },
    "",
    /Store\.drop/
  );
});

test("a call inside a method of the same name of another interface counts", (t) => {
  passes(t, {
    ...WIDER,
    "apps/bot/src/own.ts": `
      import type { Store } from "@x/lib/store";
      interface Box { drop(): void }
      function box(store: Store): Box {
        return { drop: () => store.drop() };
      }
      function empty(b: Box): void { b.drop(); }
      console.log(box, empty);
    `,
  });
});

test("a method reached through Pick or by destructuring counts", (t) => {
  for (const use of [
    'function f(s: Pick<Store, "drop">): void { s.drop(); } console.log(f);',
    "function f({ drop }: Store): void { drop(); } console.log(f);",
    'function f(s: Store): void { s["drop"](); } console.log(f);',
  ])
    passes(t, {
      ...WIDER,
      "apps/bot/src/own.ts": `import type { Store } from "@x/lib/store"; ${use}`,
    });
});

test("a function written as a property of an interface is checked too", (t) => {
  refused(
    t,
    { [EXTRA]: "export type Clock = { now?: () => number; zone: string };" },
    "",
    /Clock\.now/
  );
});

test("a listed export and a listed method pass", (t) => {
  passes(
    t,
    { ...NEVER, ...WIDER },
    row("neverCalled", EXTRA) + row("Store.drop", STORE)
  );
});

test("a listed name that is now called is refused", (t) => {
  refused(t, {}, row("createStore", STORE), /createStore/, /remove its line/);
});

test("a listed name that is gone is refused", (t) => {
  refused(t, {}, row("gone", EXTRA), /gone/, /remove its line/);
});

test("a line without a reason, or listed twice, or not readable is refused", (t) => {
  const line = row("neverCalled", EXTRA);
  refused(t, NEVER, row("neverCalled", EXTRA, " "), /reason/);
  refused(t, NEVER, line + line, /twice/);
  refused(t, NEVER, `${line}| neverCalled | ${EXTRA} | why |\n`, /cannot read/);
});

test("a project with no source files is refused, not passed", (t) => {
  const root = mkdtempSync(join(tmpdir(), "unused-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  assert.throws(
    () =>
      execFileSync(process.execPath, [SCRIPT], { cwd: root, stdio: "pipe" }),
    /no source files/
  );
});
