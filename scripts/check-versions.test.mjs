// Every dependency is one exact version, and some may not go below a floor. This
// refuses a range, a tag, a git or file reference, and a downgrade past a floor.
// It does not see advisories published later: Dependabot does.
import { test } from "node:test";
import assert from "node:assert/strict";
import {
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

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

// The lowest version allowed. Raise one after an upgrade that closed a fault.
const FLOORS = {
  vitest: "5.1.2",
  ai: "7.1.21",
  "@ai-sdk/anthropic": "4.0.129",
  "@ai-sdk/openai": "4.0.145",
  "@ai-sdk/provider": "4.0.43",
  tsx: "4.23.16",
  "@typescript-eslint/eslint-plugin": "8.79.0",
  "@typescript-eslint/parser": "8.79.0",
  eslint: "10.17.0",
  prettier: "3.10.3",
  "lint-staged": "17.7.1",
};

const SKIPPED = new Set(["node_modules", "dist", ".git", ".claude"]);
const SECTIONS = [
  "dependencies",
  "devDependencies",
  "optionalDependencies",
  "peerDependencies",
];
const EXACT = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/;

function manifestsIn(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    if (SKIPPED.has(entry.name)) return [];
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return manifestsIn(path);
    return basename(path) === "package.json" ? [path] : [];
  });
}

// A pre-release is below the release of the same number.
function below(version, floor) {
  const [, ...a] = version.match(EXACT);
  const [, ...b] = floor.match(EXACT);
  for (let i = 0; i < 3; i++)
    if (a[i] !== b[i]) return Number(a[i]) < Number(b[i]);
  return a[3] !== undefined && b[3] === undefined;
}

function problemsIn(root) {
  const manifests = manifestsIn(root).map((path) => ({
    file: path.slice(root.length + 1),
    ...JSON.parse(readFileSync(path, "utf8")),
  }));
  // Our own packages are named by "*": npm links the folder.
  const own = new Set(
    manifests.filter((m) => m.file !== "package.json").map((m) => m.name)
  );
  return manifests.flatMap((manifest) =>
    SECTIONS.flatMap((section) =>
      Object.entries(manifest[section] ?? {}).flatMap(([name, version]) => {
        const at = `${manifest.file}: ${name} is "${version}"`;
        if (own.has(name) && version === "*") return [];
        if (!EXACT.test(version))
          return [
            `${at}. Write one exact version, as "1.2.3", then run npm install.`,
          ];
        if (Object.hasOwn(FLOORS, name) && below(version, FLOORS[name]))
          return [
            `${at}, below ${FLOORS[name]}. Set ${FLOORS[name]} or later, then run npm install.`,
          ];
        return [];
      })
    )
  );
}

// A throwaway repository: a root manifest and one workspace.
function problemsWith(t, root, workspace = {}) {
  const folder = mkdtempSync(join(tmpdir(), "versions-"));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  mkdirSync(join(folder, "packages/a"), { recursive: true });
  writeFileSync(join(folder, "package.json"), JSON.stringify(root));
  writeFileSync(
    join(folder, "packages/a/package.json"),
    JSON.stringify({ name: "@sasha/a", ...workspace })
  );
  return problemsIn(folder);
}

test("exact versions and our own packages are accepted", (t) => {
  assert.deepEqual(
    problemsWith(
      t,
      { devDependencies: { vitest: "5.1.2", other: "1.0.0-beta.19" } },
      { dependencies: { "@sasha/a": "*" } }
    ),
    []
  );
});

test("a version that is not exact is refused, naming the file", (t) => {
  for (const version of [
    "^1.2.3",
    "~1.2.3",
    ">=1.2.3",
    "1.2.x",
    "1",
    "1.2.3 || 2.0.0",
    "*",
    "latest",
    "git+https://example.com/a.git",
    "file:../a",
    "npm:other@1.2.3",
  ])
    for (const section of SECTIONS) {
      const found = problemsWith(t, {}, { [section]: { other: version } });
      assert.equal(found.length, 1, `${section} ${version}: ${found}`);
      assert.match(found[0], /^packages\/a\/package\.json: other is /);
    }
});

test("a version below its floor is refused", (t) => {
  for (const version of ["2.1.9", "5.1.1", "4.9.9", "5.1.2-beta.1"]) {
    const found = problemsWith(t, { devDependencies: { vitest: version } });
    assert.equal(found.length, 1, `${version}: ${found}`);
    assert.match(found[0], /^package\.json: vitest .*below 5\.1\.2/);
  }
  for (const version of ["5.1.10", "5.2.0", "6.0.0"])
    assert.deepEqual(
      problemsWith(t, { devDependencies: { vitest: version } }),
      []
    );
});

test("no dependency is loose or below its floor", () => {
  assert.deepEqual(problemsIn(ROOT), []);
});
