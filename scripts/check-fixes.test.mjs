// Every page in docs/fixes says which test stops its fault coming back. This
// refuses a page with a line missing, or whose test is gone or switched off. It
// does not see that a test's assertions were weakened: review does that.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

const FIELDS = [
  "Issue",
  "What was wrong",
  "What changes for a customer or the owner",
  "The rule that now holds",
  "What stops it coming back",
  "What was not checked",
];
// `path/to/test.ts` :: "exact test name", several separated by , or ;
const PAIR = /`([^`]+)` :: "(.*?)"(?=\s*(?:[,;]\s*`|\.?\s*$))/g;
const OFF = /\b(skip|todo|only|skipIf|runIf)\b/;

// "- Label: value", where the value may go on in indented lines.
function fieldsOf(text) {
  const fields = new Map();
  let label;
  for (const line of text.split("\n")) {
    const start = line.match(/^- ([^:]+):(.*)$/);
    if (start) {
      label = start[1];
      fields.set(label, start[2].trim());
    } else if (label && /^\s+\S/.test(line)) {
      fields.set(label, `${fields.get(label)} ${line.trim()}`.trim());
    } else label = undefined;
  }
  return fields;
}

// { skip: true } and its like, as an argument of it() or describe().
function optionsSwitchOff(call) {
  return call.arguments.some(
    (arg) =>
      ts.isObjectLiteralExpression(arg) &&
      arg.properties.some(
        (p) =>
          p.name &&
          OFF.test(p.name.getText()) &&
          p.initializer?.kind !== ts.SyntaxKind.FalseKeyword
      )
  );
}

// True when the file has a plain it() or test() of this name, in no suite that
// is switched off. The file is parsed, so a comment or a string does not count.
function runs(path, name) {
  const source = ts.createSourceFile(
    path,
    readFileSync(path, "utf8"),
    ts.ScriptTarget.Latest,
    true
  );
  const find = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText();
      const first = node.arguments[0];
      if (
        (callee === "it" || callee === "test") &&
        first &&
        ts.isStringLiteralLike(first) &&
        first.text === name &&
        !optionsSwitchOff(node)
      )
        return true;
      if (
        /^(describe|suite)\b/.test(callee) &&
        (OFF.test(callee) || optionsSwitchOff(node))
      )
        return false;
    }
    return ts.forEachChild(node, find) ?? false;
  };
  // forEachChild stops at the first true value and passes over false.
  return Boolean(find(source));
}

function problemsOnPage(root, text) {
  const fields = fieldsOf(text);
  const missing = FIELDS.filter((label) => !fields.get(label));
  const problems = missing.map(
    (label) => `no "${label}" line, or an empty one`
  );
  const guard = fields.get("What stops it coming back");
  if (!guard) return problems;

  const pairs = [...guard.matchAll(PAIR)];
  const rest = guard.replace(PAIR, "").replace(/[\s,;.]/g, "");
  if (pairs.length === 0 || rest)
    problems.push(`guard is not \`file\` :: "test name": ${guard}`);
  for (const [, file, name] of pairs) {
    const path = join(root, file);
    if (!existsSync(path) || !statSync(path).isFile())
      problems.push(`${file} does not exist`);
    else if (!runs(path, name))
      problems.push(`${file} has no running test "${name}"`);
  }
  return problems;
}

function problemsIn(root) {
  const folder = join(root, "docs/fixes");
  return readdirSync(folder)
    .filter((file) => file !== "README.md" && !file.startsWith("."))
    .flatMap((file) =>
      problemsOnPage(root, readFileSync(join(folder, file), "utf8")).map(
        (problem) => `${file}: ${problem}`
      )
    );
}

const GOOD = {
  Issue: "#1",
  "What was wrong": "a reply was sent twice",
  "What changes for a customer or the owner": "one reply",
  "The rule that now holds": "one message, one reply",
  "What stops it coming back": '`tests/a.test.ts` :: "answers once"',
  "What was not checked": "a real number",
};
const GUARD = "What stops it coming back";
const SOURCE = 'it("answers once", () => {});\n';

function page(fields) {
  const lines = Object.entries(fields).map(([k, v]) => `- ${k}: ${v}`);
  return `# A reply was sent twice\n\n${lines.join("\n")}\n`;
}

// A throwaway repository with one fix page and one test file.
function refusals(t, { fields = GOOD, text = page(fields), source = SOURCE }) {
  const root = mkdtempSync(join(tmpdir(), "fixes-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "docs/fixes"), { recursive: true });
  mkdirSync(join(root, "tests"));
  writeFileSync(join(root, "docs/fixes/README.md"), "# The format\n");
  writeFileSync(join(root, "docs/fixes/1-twice.md"), text);
  writeFileSync(join(root, "tests/a.test.ts"), source);
  return problemsIn(root);
}

function refused(t, options, reason) {
  const found = refusals(t, options);
  assert.equal(found.length, 1, `expected one refusal, got: ${found}`);
  assert.match(found[0], /^1-twice\.md: /);
  assert.match(found[0], reason);
}

test("a complete page with a test that runs is accepted", (t) => {
  assert.deepEqual(refusals(t, {}), []);
});

test("a value may continue on the next lines", (t) => {
  const text = page(GOOD).replace(`${GUARD}: `, `${GUARD}:\n  `);
  assert.deepEqual(refusals(t, { text }), []);
});

test("a missing line is refused", (t) => {
  const { "What was not checked": _, ...fields } = GOOD;
  refused(t, { fields }, /What was not checked/);
});

test("an empty line is refused", (t) => {
  refused(t, { fields: { ...GOOD, "What was wrong": "" } }, /What was wrong/);
});

test("a guard that is not a file and a test name is refused", (t) => {
  for (const guard of [
    "a test somewhere",
    `${GOOD[GUARD]}, and \`tests/a.test.ts\``,
  ])
    refused(t, { fields: { ...GOOD, [GUARD]: guard } }, /guard/);
});

test("a guard file that does not exist is refused", (t) => {
  const fields = { ...GOOD, [GUARD]: '`tests/gone.test.ts` :: "answers once"' };
  refused(t, { fields }, /tests\/gone\.test\.ts does not exist/);
});

test("every pair on the guard line is checked", (t) => {
  const guard = `${GOOD[GUARD]}; \`tests/a.test.ts\` :: "another"`;
  refused(t, { fields: { ...GOOD, [GUARD]: guard } }, /"another"/);
});

test("a test name that is not in the file is refused", (t) => {
  for (const source of [
    'it("answers twice", () => {});',
    '// it("answers once", () => {});',
    'const name = "answers once";',
    'describe("answers once", () => {});',
  ])
    refused(t, { source }, /no running test "answers once"/);
});

test("a test that is switched off is refused", (t) => {
  for (const source of [
    'it.skip("answers once", () => {});',
    'test.todo("answers once");',
    'it.only("answers once", () => {});',
    'it.skipIf(true)("answers once", () => {});',
    'test("answers once", { skip: true }, () => {});',
    'describe.skip("replies", () => { it("answers once", () => {}); });',
    'describe.skipIf(true)("replies", () => { it("answers once", () => {}); });',
    'describe("replies", { todo: true }, () => { it("answers once", () => {}); });',
  ])
    refused(t, { source }, /no running test "answers once"/);
});

test("a test inside a suite, with quotes in its name, is found", (t) => {
  const fields = {
    ...GOOD,
    [GUARD]: '`tests/a.test.ts` :: "says "stop" once"',
  };
  const source = `describe("replies", () => { test('says "stop" once', () => {}); });`;
  assert.deepEqual(refusals(t, { fields, source }), []);
});

test("the template in docs/fixes/README.md is accepted once filled in", (t) => {
  const readme = readFileSync(join(ROOT, "docs/fixes/README.md"), "utf8");
  const template = readme.split("```")[1].replace(/^\w*\n/, "");
  const text = template
    .replace('`path/to/test.ts` :: "exact test name"', GOOD[GUARD])
    .replace(/:$/gm, ": filled in");
  assert.deepEqual(refusals(t, { text }), []);
});

test("every page in docs/fixes is complete and its tests are there", () => {
  assert.ok(existsSync(join(ROOT, "docs/fixes")), "docs/fixes is gone");
  assert.deepEqual(problemsIn(ROOT), []);
});
