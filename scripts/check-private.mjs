// Fails when a personal value appears in a tracked or not yet added file. Prints file, line and
// rule, never the matched text. Names come from the JSON file named by
// CHECK_PRIVATE_TERMS, kept outside the repository.
//   node scripts/check-private.mjs            compare against the allow-list
//   node scripts/check-private.mjs --update   lower or delete allow-list lines
//   node scripts/check-private.mjs --init     write the allow-list from nothing
import { execFileSync } from "node:child_process";
import { existsSync, lstatSync, readFileSync, writeFileSync } from "node:fs";

const TERMS_FILE = process.env.CHECK_PRIVATE_TERMS;
const ALLOW_FILE = "scripts/private-allowlist.tsv";

// Israeli mobile: 972 (with or without "(0)") or 0, then 5X and 7 digits;
// spaces, hyphens or dots allowed.
const PHONE =
  /(?<!\d)(?:\+?972[ .-]?(?:\(0\)[ .-]?)?|0)5(?:[ .-]?\d){8}(?!\d)/g;
// Reserved for invented numbers: 9725000000NN and 05000000NN.
const FAKE_PHONE = /^(?:9720?|0)5000000\d\d$/;
// Meta page, form, phone-number and account ids, and the like.
const META_ID = /(?<!\d)\d{14,17}(?!\d)/g;
// Reserved for invented ids: 1000000000000NN.
const FAKE_META_ID = /^1000000000000\d\d$/;
const readIfPresent = (path) =>
  existsSync(path) ? readFileSync(path, "utf8") : null;
const escape = (term) => term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function nameRules() {
  if (!TERMS_FILE) return null;
  const terms = JSON.parse(readFileSync(TERMS_FILE, "utf8"));
  const build = (key, before, after, flags) => {
    const list = terms[key];
    if (
      !Array.isArray(list) ||
      !list.every((t) => typeof t === "string" && t !== "")
    ) {
      throw new Error(
        `${TERMS_FILE}: "${key}" must be an array of non-empty strings`
      );
    }
    if (list.length === 0) return [];
    return [
      new RegExp(`${before}(?:${list.map(escape).join("|")})${after}`, flags),
    ];
  };
  return [
    ...build("latin", "(?<!\\p{L})", "(?!\\p{L})", "giu"),
    // Anywhere: Hebrew prefix letters attach to the word.
    ...build("hebrew", "", "", "gu"),
    // Also a common substring: at most one prefix letter before, none after.
    ...build("hebrewStandalone", "(?<![א-ת])[ובהלמשכ]?", "(?![א-ת])", "gu"),
  ];
}

/**
 * This repository's own address, from package.json: it holds the account name,
 * which may be a listed name. Only the address is excused, not the name.
 */
function ownAddress() {
  const text = readIfPresent("package.json");
  const url = text === null ? undefined : JSON.parse(text).repository?.url;
  const found = /github\.com\/([\w.-]+\/[\w.-]+?)(?:\.git)?$/.exec(url ?? "");
  if (!found) return null;
  // Both https://github.com/a/b and git@github.com:a/b, with or without .git,
  // and no longer name. Trailing dots end a sentence.
  return new RegExp(
    `(?<![\\w.-])github\\.com[/:]${escape(found[1])}(?:\\.git)?(?!\\.*[\\w-])`,
    "g"
  );
}

/** Every hit as `rule<TAB>path` -> line numbers. */
function scan(names) {
  const own = ownAddress();
  const hits = new Map();
  const files = execFileSync(
    "git",
    ["ls-files", "-z", "--cached", "--others", "--exclude-standard"],
    { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }
  );
  for (const path of files.split("\0")) {
    if (path === "" || /(?:^|\/)package-lock\.json$/.test(path)) continue;
    // The licence names its copyright holder on purpose.
    if (path === "LICENSE") continue;
    // A tracked file may be deleted and not yet staged; links are not followed.
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    const buffer = readFileSync(path);
    if (buffer.includes(0)) continue; // binary
    const text = buffer.toString("utf8");
    const add = (rule, index) => {
      const key = `${rule}\t${path}`;
      if (!hits.has(key)) hits.set(key, []);
      hits.get(key).push(text.slice(0, index).split("\n").length);
    };
    // Blanked to the same length, so line numbers stay true.
    const nameText = own
      ? text.replace(own, (address) => " ".repeat(address.length))
      : text;
    for (const pattern of names ?? []) {
      for (const match of nameText.matchAll(pattern)) add("name", match.index);
    }
    for (const match of text.matchAll(PHONE)) {
      if (!FAKE_PHONE.test(match[0].replace(/\D/g, "")))
        add("phone", match.index);
    }
    for (const match of text.matchAll(META_ID)) {
      if (!FAKE_META_ID.test(match[0])) add("meta-id", match.index);
    }
  }
  return hits;
}

function readAllowList() {
  const allowed = new Map();
  for (const line of (readIfPresent(ALLOW_FILE) ?? "").split("\n")) {
    if (line === "") continue;
    const [rule, path, count] = line.split("\t");
    if (!path || !/^[1-9]\d*$/.test(count ?? "")) {
      throw new Error(`${ALLOW_FILE}: bad line "${line}"`);
    }
    allowed.set(`${rule}\t${path}`, Number(count));
  }
  return allowed;
}

function writeAllowList(counts, flag) {
  const lines = [...counts].map(([key, count]) => `${key}\t${count}\n`).sort();
  writeFileSync(ALLOW_FILE, lines.join(""), { flag });
}

function main(mode) {
  if (mode !== undefined && mode !== "--init" && mode !== "--update") {
    throw new Error(`unknown argument "${mode}"`);
  }
  const names = nameRules();
  if (names === null)
    console.log("name rule skipped: CHECK_PRIVATE_TERMS is not set");
  const hits = scan(names);

  if (mode === "--init") {
    // "wx" refuses an existing file: a risen count must never be re-blessed.
    writeAllowList(
      new Map([...hits].map(([key, lines]) => [key, lines.length])),
      "wx"
    );
  }

  const allowed = readAllowList();
  // A rule that did not run says nothing about its lines: leave them alone.
  const skipped = (key) => names === null && key.startsWith("name\t");

  if (mode === "--update") {
    for (const [key, count] of allowed) {
      if (skipped(key)) continue;
      const lower = Math.min(count, hits.get(key)?.length ?? 0);
      if (lower === 0) allowed.delete(key);
      else allowed.set(key, lower);
    }
    writeAllowList(allowed, "w");
  }

  let failures = 0;
  for (const [key, lines] of [...hits].sort()) {
    const [rule, path] = key.split("\t");
    const limit = allowed.get(key) ?? 0;
    if (lines.length <= limit) continue;
    failures++;
    console.error(`${path}: ${rule} has ${lines.length}, allowed ${limit}`);
    for (const line of lines.sort((a, b) => a - b))
      console.error(`  ${path}:${line}: ${rule}`);
  }
  for (const [key, count] of allowed) {
    const found = hits.get(key)?.length ?? 0;
    if (skipped(key) || found >= count) continue;
    failures++;
    const [rule, path] = key.split("\t");
    console.error(
      `${path}: ${rule} allow-list is stale (${count} listed, ${found} found)`
    );
  }

  if (failures > 0) {
    console.error(
      `check:private failed: ${failures} entr(ies). Remove the new value; for a stale line run "npm run check:private -- --update".`
    );
    process.exitCode = 1;
    return;
  }
  const totals = {};
  for (const [key, lines] of hits) {
    const rule = key.split("\t")[0];
    totals[rule] = (totals[rule] ?? 0) + lines.length;
  }
  console.log(`check:private ok, allow-listed hits: ${JSON.stringify(totals)}`);
}

main(process.argv[2]);
