// Every term and number here is invented, and built by concatenation where the
// check would otherwise match it: this file is scanned too.
import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import {
  mkdtempSync,
  mkdirSync,
  writeFileSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPT = join(
  dirname(fileURLToPath(import.meta.url)),
  "check-private.mjs"
);
const ALLOW = "scripts/private-allowlist.tsv";
// Git hooks export GIT_DIR and GIT_INDEX_FILE; inherited, they would point the
// temp repos below at the real one. A developer's own terms file must not leak in.
const ENV = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !k.startsWith("GIT_") && k !== "CHECK_PRIVATE_TERMS"
  )
);

const TERMS = JSON.stringify({
  latin: ["Zorblat"],
  hebrew: ["קוקו"],
  hebrewStandalone: ["טוט"],
});
const NAME = "Zorb" + "lat";
const PHONE = "052" + "1234567";

// The terms file lives outside the repository, as in real use.
function repo(t, files, { terms = TERMS } = {}) {
  const root = mkdtempSync(join(tmpdir(), "boundary-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const dir = join(root, "repo");
  // The allow-list is written beside the check, in scripts/.
  mkdirSync(join(dir, "scripts"), { recursive: true });
  assert.equal(
    spawnSync("git", ["init", "-q"], { cwd: dir, env: ENV }).status,
    0
  );
  let env = ENV;
  if (terms !== null) {
    writeFileSync(join(root, "terms.json"), terms);
    env = { ...ENV, CHECK_PRIVATE_TERMS: join(root, "terms.json") };
  }
  const write = (path, content) => {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
    assert.equal(
      spawnSync("git", ["add", "-f", path], { cwd: dir, env: ENV }).status,
      0
    );
  };
  for (const [path, content] of Object.entries(files)) write(path, content);
  const run = (...args) => {
    const r = spawnSync(process.execPath, [SCRIPT, ...args], {
      cwd: dir,
      env,
      encoding: "utf8",
    });
    return { status: r.status, out: r.stdout + r.stderr };
  };
  const allow = () => readFileSync(join(dir, ALLOW), "utf8");
  return { dir, run, write, allow };
}

test("name: file, line and rule are reported, never the matched text", (t) => {
  const { run } = repo(t, {
    "src/a.ts": `ok\n// ${NAME.toUpperCase()} and ${NAME}\n`,
  });
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.out, /src\/a\.ts:2: name/);
  assert.doesNotMatch(r.out, new RegExp(NAME, "i"));
});

test("name: a Latin term inside a longer word does not match", (t) => {
  const { run } = repo(t, { "src/a.ts": `x${NAME} ${NAME}s\n` });
  assert.equal(run().status, 0);
});

test("name: Hebrew anywhere, standalone only with one prefix and no suffix", (t) => {
  const { run, allow } = repo(t, {
    "a.txt": "וכשקוקו\n",
    "b.txt": "טוט לטוט, טוט.\n",
    "c.txt": "טוטים ולטוט אטוט\n",
  });
  assert.equal(run("--init").status, 0);
  assert.equal(allow(), "name\ta.txt\t1\nname\tb.txt\t3\n");
});

test("phone: every Israeli mobile shape is found", (t) => {
  const shapes = [
    PHONE,
    "052-" + "123-4567",
    "052 " + "1234567",
    "97252" + "1234567",
    "+97252" + "1234567",
    "+972 52-" + "123-4567",
  ];
  const { run, allow } = repo(t, { "a.txt": shapes.join("\n") + "\n" });
  assert.equal(run("--init").status, 0);
  assert.equal(allow(), "phone\ta.txt\t6\n");
});

test("phone: the fake range and digit-surrounded runs pass", (t) => {
  const ok = [
    "9725000000" + "07",
    "+9725000000" + "99",
    "05000000" + "42",
    "050000 00" + "42",
  ];
  const { run } = repo(t, {
    "a.txt": `${ok.join("\n")}\n1${PHONE}\n${PHONE}9\n`,
  });
  const r = run();
  assert.equal(r.status, 0, r.out);
});

test("only package-lock.json and binary files are not scanned", (t) => {
  const { run, allow } = repo(t, {
    "package-lock.json": `${NAME} ${PHONE}\n`,
    "apps/x/package-lock.json": NAME,
    "a.bin": Buffer.from(`\0${NAME}`),
    "docs/a.md": NAME,
    "apps/x/src/private/a.ts": NAME,
    "apps/x/CLAUDE.md": NAME,
  });
  assert.equal(run("--init").status, 0);
  assert.equal(
    allow(),
    "name\tapps/x/CLAUDE.md\t1\nname\tapps/x/src/private/a.ts\t1\nname\tdocs/a.md\t1\n"
  );
});

test("a private folder import is not a rule of its own", (t) => {
  const { run } = repo(t, {
    "src/a.ts": 'import x from "./priv' + 'ate/a.js";\n',
  });
  const r = run();
  assert.equal(r.status, 0, r.out);
});

test("allow-list: listed hits pass, a risen count fails", (t) => {
  const { run, write } = repo(t, { "a.txt": `${PHONE}\n` });
  assert.equal(run("--init").status, 0);
  assert.equal(run().status, 0);
  write("a.txt", `${PHONE}\n${PHONE}\n`);
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.out, /a\.txt:2: phone/);
});

test("allow-list: a fallen count is stale until --update lowers or deletes it", (t) => {
  const { run, write, allow } = repo(t, {
    "a.txt": `${PHONE}\n${PHONE}\n`,
    "b.txt": PHONE,
  });
  assert.equal(run("--init").status, 0);
  write("a.txt", `${PHONE}\n`);
  write("b.txt", "clean\n");
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.out, /stale/);
  assert.equal(run("--update").status, 0);
  assert.equal(allow(), "phone\ta.txt\t1\n");
});

test("--update never raises a count or adds a path", (t) => {
  const { run, write, allow } = repo(t, { "a.txt": PHONE });
  assert.equal(run("--init").status, 0);
  write("a.txt", `${PHONE}\n${PHONE}\n`);
  write("b.txt", PHONE);
  assert.equal(run("--update").status, 1);
  assert.equal(allow(), "phone\ta.txt\t1\n");
});

test("--init refuses to overwrite", (t) => {
  const { run, write, allow } = repo(t, { "a.txt": PHONE });
  assert.equal(run("--init").status, 0);
  write("b.txt", PHONE);
  assert.notEqual(run("--init").status, 0);
  assert.equal(allow(), "phone\ta.txt\t1\n");
});

test("CHECK_PRIVATE_TERMS unset: name rule skipped and said, phone rule still runs", (t) => {
  const files = {
    "a.txt": NAME,
    // A terms file inside the repository is never read.
    "private/boundary-terms.json": TERMS,
    [ALLOW]: "name\ta.txt\t1\n",
  };
  const { run, write, allow } = repo(t, files, { terms: null });
  const r = run("--update");
  assert.equal(r.status, 0, r.out);
  assert.match(r.out, /name rule skipped/);
  assert.equal(allow(), "name\ta.txt\t1\n");
  write("b.txt", PHONE);
  assert.equal(run().status, 1);
});

test("CHECK_PRIVATE_TERMS pointing at no file fails instead of skipping", (t) => {
  const { dir } = repo(t, { "a.txt": "x" });
  const r = spawnSync(process.execPath, [SCRIPT], {
    cwd: dir,
    env: { ...ENV, CHECK_PRIVATE_TERMS: join(dir, "nope.json") },
    encoding: "utf8",
  });
  assert.notEqual(r.status, 0);
});

test("a malformed terms file fails instead of skipping", (t) => {
  const { run } = repo(t, { "a.txt": "x" }, { terms: '{"latin":"Zorblat"}' });
  assert.notEqual(run().status, 0);
});

test("the root LICENSE names its holder: skipped by name, nothing else is", (t) => {
  const licensed = repo(t, { LICENSE: `Copyright ${NAME}\n` });
  assert.equal(licensed.run().status, 0);
  licensed.write("docs/LICENSE", `Copyright ${NAME}\n`);
  const r = licensed.run();
  assert.equal(r.status, 1);
  assert.match(r.out, /docs\/LICENSE:1: name/);
  assert.doesNotMatch(r.out, /^LICENSE: /m);
});

// Built by concatenation: this file is scanned too.
const DOTTED = "052" + ".123.4567";
const WITH_TRUNK_ZERO = "+972 " + "(0)52-123-4567";
const META_ID = "1234567" + "8901234";

test("phone: written with dots, or as +972 (0)5", (t) => {
  for (const value of [DOTTED, WITH_TRUNK_ZERO]) {
    const r = repo(t, { "a.txt": `call ${value}\n` }).run();
    assert.equal(r.status, 1, value);
    assert.match(r.out, /a\.txt:1: phone/);
  }
});

test("phone: invented numbers stay allowed in the new spellings", (t) => {
  const { run } = repo(t, {
    "a.txt": `${"050" + ".000.0001"} ${"+972 " + "(0)50-000-0002"}\n`,
  });
  assert.equal(run().status, 0);
});

test("files not yet added to git are scanned, ignored ones are not", (t) => {
  const { dir, run } = repo(t, { ".gitignore": "ignored.txt\n" });
  writeFileSync(join(dir, "ignored.txt"), `${NAME}\n`);
  assert.equal(run().status, 0);
  writeFileSync(join(dir, "new.txt"), `${NAME}\n`);
  const r = run();
  assert.equal(r.status, 1);
  assert.match(r.out, /new\.txt:1: name/);
  assert.doesNotMatch(r.out, /ignored\.txt/);
});

test("meta-id: a run of 14 to 17 digits is refused", (t) => {
  for (const id of [META_ID, META_ID + "567"]) {
    const r = repo(t, { "a.txt": `pageId: "${id}"\n` }).run();
    assert.equal(r.status, 1, id);
    assert.match(r.out, /a\.txt:1: meta-id/);
    assert.ok(!r.out.includes(id));
  }
});

test("meta-id: invented ids, shorter and longer runs pass", (t) => {
  const invented = ["1" + "0".repeat(13) + "1", "1" + "0".repeat(12) + "42"];
  const other = ["1".repeat(13), "1".repeat(18)];
  const { run } = repo(t, { "a.txt": [...invented, ...other].join("\n") });
  assert.equal(run().status, 0);
});

// The address in package.json names the account, which may be a listed name.
const OWN = `github.com/${NAME}/some-repo`;
const PACKAGE = JSON.stringify({
  repository: { type: "git", url: `https://${OWN}.git` },
});

test("own address: the exact address of this repository is not a name hit", (t) => {
  const own = [
    `https://${OWN}`,
    `https://${OWN}.git`,
    `https://${OWN}/actions/runs/1.`,
    `git@${OWN.replace("/", ":")}.git`,
    `See https://${OWN}.`,
  ];
  const r = repo(t, {
    "package.json": PACKAGE,
    "README.md": own.join("\n") + "\n",
  }).run();
  assert.equal(r.status, 0, r.out);
});

test("own address: anything else with the name is still a hit", (t) => {
  const others = [
    NAME,
    `${NAME}/some-repo`,
    `https://github.com/${NAME}`,
    `https://github.com/${NAME}/other-repo`,
    `https://${OWN}-private`,
    `https://${OWN}.wiki`,
    `https://${OWN}.git.evil`,
    `https://${OWN}..evil`,
    `https://not${OWN}`,
    `https://${OWN} ${NAME}`,
  ];
  for (const other of others) {
    const r = repo(t, {
      "package.json": PACKAGE,
      "README.md": `${other}\n`,
    }).run();
    assert.equal(r.status, 1, other.replace(NAME, "<name>"));
    assert.match(r.out, /README\.md:1: name/);
  }
});
