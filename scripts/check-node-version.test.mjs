// The Node version is named in several places. This refuses a repository where
// one of them names another major than .nvmrc, or .nvmrc goes below 24.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const LOWEST = 24;

const SKIPPED = new Set(["node_modules", "dist", ".git", ".claude"]);
// What people are told. Older versions in the history pages are left alone.
const DOCUMENTS = ["README.md", "CONTRIBUTING.md", "CLAUDE.md"];
// "Node 24", "Node.js v24" and "[Node](https://nodejs.org) 24".
const WRITTEN = /\bNode(?:\.js)?(?:\]\([^)]*\))?\s+v?(\d+)/gi;
const DEPLOY =
  /^(Dockerfile.*|.*\.Dockerfile|(docker-)?compose.*\.ya?ml|railway\.(json|toml)|nixpacks\.toml|fly\.toml|render\.yaml|vercel\.json|\.node-version|\.tool-versions)$/;
// A Node version as a workflow or a deploy file writes it.
const NAMED =
  /(?:\bnode:|\bNODE_VERSION["']?\s*[=:]?\s*["']?|\bnodejs[ _-]?|^)v?(\d+)/;

function filesIn(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED.has(entry.name)) return [];
    const path = join(folder, entry.name);
    return entry.isDirectory() ? filesIn(path) : [path];
  });
}

function problemsIn(root) {
  const read = (file) => readFileSync(join(root, file), "utf8");
  const json = (file) => JSON.parse(read(file));
  const files = filesIn(root).map((path) => path.slice(root.length + 1));
  const problems = [];

  const major = Number(
    read(".nvmrc")
      .trim()
      .match(/^v?(\d+)/)?.[1]
  );
  if (!(major >= LOWEST))
    problems.push(`.nvmrc asks for ${read(".nvmrc").trim()}, below ${LOWEST}`);
  const same = (file, what, found) => {
    if (Number(found) !== major)
      problems.push(`${file}: ${what}, .nvmrc says ${major}`);
  };

  const engines = json("package.json").engines?.node;
  const lock = json("package-lock.json").packages;
  for (const file of files.filter((f) => basename(f) === "package.json")) {
    const manifest = json(file);
    const node = manifest.engines?.node;
    same(
      file,
      `engines.node is ${node}`,
      node?.match(/^\^(\d+)\.\d+\.\d+$/)?.[1]
    );
    if (node !== engines)
      problems.push(`${file}: engines.node is ${node}, the root's ${engines}`);
    const locked = lock[dirname(file) === "." ? "" : dirname(file)];
    if (locked?.engines?.node !== node)
      problems.push(`package-lock.json: ${file} has another engines.node`);
    const types =
      manifest.devDependencies?.["@types/node"] ??
      manifest.dependencies?.["@types/node"];
    if (types !== undefined)
      same(
        file,
        `@types/node is ${types}`,
        types.match(/^(\d+)\.\d+\.\d+$/)?.[1]
      );
  }
  const types = lock["node_modules/@types/node"]?.version;
  same("package-lock.json", `@types/node is ${types}`, types?.split(".")[0]);

  for (const file of DOCUMENTS) {
    const written = [...read(file).matchAll(WRITTEN)];
    if (written.length === 0) problems.push(`${file}: names no Node version`);
    for (const [text, found] of written) same(file, `says "${text}"`, found);
  }

  for (const file of files) {
    const workflow = /^\.github[/\\].*\.ya?ml$/.test(file);
    if (!workflow && !DEPLOY.test(basename(file))) continue;
    const text = read(file);
    for (const line of text.split("\n")) {
      const from = line.match(/node-version-file:\s*["']?([^\s"']+)/);
      if (from && from[1] !== ".nvmrc")
        problems.push(`${file}: the Node version is read from ${from[1]}`);
      const given = line.match(/node-version:\s*(.+)/);
      // "${{ ... }}" holds no number of its own; a list holds several.
      if (given)
        for (const [, found] of given[1].matchAll(/v?(\d+)(?:\.[\dx]+)*/g))
          same(file, `"${line.trim()}"`, found);
      const named = !from && !given && line.match(NAMED);
      // A bare number at the start of a line counts in .node-version only.
      if (named && (/node/i.test(named[0]) || file.endsWith(".node-version")))
        same(file, `"${line.trim()}"`, named[1]);
    }
    const steps = text.match(/uses:\s*actions\/setup-node@/g)?.length ?? 0;
    const asked = text.match(/node-version(-file)?:/g)?.length ?? 0;
    if (steps > asked)
      problems.push(`${file}: a setup-node step names no version`);
  }
  return problems;
}

// A program of ours as an npm script starts it: "node dist/x.js", "tsx src/x.ts".
const STARTED =
  /(?:^|\s)(?:node|tsx)(?:\s+watch)?(?:\s+--\S+)*\s+(?!-)(\S+\.[jt]s)(?=\s|$)/g;

function programsOf(root) {
  const found = filesIn(root)
    .filter((path) => basename(path) === "package.json")
    .flatMap((path) => {
      const { scripts = {} } = JSON.parse(readFileSync(path, "utf8"));
      return Object.values(scripts).flatMap((script) =>
        [...script.matchAll(STARTED)].map(([, file]) =>
          join(
            dirname(path),
            file.replace(/^dist\/(.*)\.js$/, "src/$1.ts")
          ).slice(root.length + 1)
        )
      );
    });
  return [...new Set(found)].sort();
}

// True when requireNode() is the first thing the file does: the first statement
// after the imports, or the first one under `if (... process.argv[1] ...)` for a
// file that other code imports too.
function asksFirst(path) {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const asks = (node) => node?.getText() === "requireNode();";
  const body = source.statements.filter((s) => !ts.isImportDeclaration(s));
  return (
    asks(body[0]) ||
    body.some(
      (s) =>
        ts.isIfStatement(s) &&
        s.expression.getText().includes("process.argv[1]") &&
        asks(s.thenStatement.statements?.[0])
    )
  );
}

const unasked = (root) =>
  programsOf(root).filter((file) => !asksFirst(join(root, file)));

const PACKAGE = { engines: { node: "^24.1.0" } };
const GOOD = {
  ".nvmrc": "24\n",
  "README.md": "You need [Node](https://nodejs.org) 24.\n",
  "CONTRIBUTING.md": "Node 24 (see `.nvmrc`).\n",
  "CLAUDE.md": "Node 24. One test file:\n",
  "package.json": JSON.stringify({
    ...PACKAGE,
    devDependencies: { "@types/node": "24.1.0" },
  }),
  "packages/a/package.json": JSON.stringify(PACKAGE),
  "package-lock.json": JSON.stringify({
    packages: {
      "": PACKAGE,
      "packages/a": PACKAGE,
      "node_modules/@types/node": { version: "24.1.0" },
    },
  }),
  ".github/workflows/ci.yml":
    "- uses: actions/setup-node@abc\n  with:\n    node-version-file: .nvmrc\n",
};

// A throwaway repository: the good one with some files replaced.
function problemsWith(t, changed) {
  const root = mkdtempSync(join(tmpdir(), "node-version-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [file, text] of Object.entries({ ...GOOD, ...changed })) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return problemsIn(root);
}

function refused(t, changed, reason) {
  const found = problemsWith(t, changed);
  assert.ok(
    found.some((problem) => reason.test(problem)),
    `expected ${reason}, got: ${found}`
  );
}

const old = (file) => GOOD[file].replaceAll("24.", "22.");

test("a repository that names one version everywhere is accepted", (t) => {
  assert.deepEqual(problemsWith(t, {}), []);
});

test(".nvmrc below 24 is refused", (t) => {
  refused(t, { ".nvmrc": "22\n" }, /below 24/);
});

test("another version in a manifest or the lockfile is refused", (t) => {
  for (const file of [
    "package.json",
    "packages/a/package.json",
    "package-lock.json",
  ])
    refused(t, { [file]: old(file) }, new RegExp(file));
  refused(t, { "packages/a/package.json": "{}" }, /engines\.node is undefined/);
});

test("another major of @types/node is refused", (t) => {
  const manifest = GOOD["package.json"].replace('"24.1.0"}', '"22.1.0"}');
  refused(t, { "package.json": manifest }, /@types\/node is 22\.1\.0/);
});

test("a workflow that names its own version, or none, is refused", (t) => {
  const file = ".github/workflows/ci.yml";
  for (const [line, reason] of [
    ["node-version: 22", /node-version: 22/],
    ["node-version: [22, 24]", /\[22, 24\]/],
    ["node-version-file: .node", /read from \.node/],
    ["cache: npm", /names no version/],
    ["node-version-file: .nvmrc\n  container: node:22-alpine", /node:22/],
  ])
    refused(
      t,
      { [file]: GOOD[file].replace("node-version-file: .nvmrc", line) },
      reason
    );
});

test("a deploy file with another version is refused", (t) => {
  for (const [file, text] of [
    ["Dockerfile", "FROM node:22-slim\n"],
    ["apps/a/Dockerfile", "ARG NODE_VERSION=22\n"],
    ["nixpacks.toml", 'nixPkgs = ["nodejs_22"]\n'],
    [".tool-versions", "nodejs 22.1.0\n"],
    [".node-version", "22\n"],
  ])
    refused(t, { [file]: text }, /\.nvmrc says 24/);
});

test("a document that names another version, or none, is refused", (t) => {
  for (const file of ["README.md", "CONTRIBUTING.md", "CLAUDE.md"]) {
    refused(t, { [file]: GOOD[file].replace("24", "22") }, new RegExp(file));
    refused(t, { [file]: "Run it.\n" }, /names no Node version/);
  }
});

test("every file asks for the Node in .nvmrc", () => {
  assert.ok(existsSync(join(ROOT, ".nvmrc")), ".nvmrc is gone");
  assert.deepEqual(problemsIn(ROOT), []);
});

test("a program that does not ask for its Node first is found", (t) => {
  const scripts = {
    start: "node dist/index.js",
    cli: "tsx --env-file=.env src/cli.ts",
    guarded: "tsx src/page.ts",
    late: "tsx watch src/late.ts",
    lint: "eslint . && node scripts/check.mjs",
  };
  const root = mkdtempSync(join(tmpdir(), "node-programs-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "src"));
  writeFileSync(join(root, "package.json"), JSON.stringify({ scripts }));
  for (const [file, text] of [
    ["index.ts", 'import "a";\nrequireNode();\nstart();\n'],
    ["cli.ts", "start();\n"],
    ["page.ts", "if (process.argv[1]) {\n  requireNode();\n}\n"],
    ["late.ts", "connect();\nrequireNode();\n"],
  ])
    writeFileSync(join(root, "src", file), text);
  assert.deepEqual(unasked(root), [
    join("src", "cli.ts"),
    join("src", "late.ts"),
  ]);
});

test("every program of ours asks for its Node first", () => {
  assert.ok(programsOf(ROOT).length > 0, "no program found: check STARTED");
  assert.deepEqual(unasked(ROOT), []);
});
