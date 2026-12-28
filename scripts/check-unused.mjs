// Fails when the code exports something, or declares a method on an exported
// interface, that no code calls and docs/not-yet-used.md does not list, and
// when a line of that list is no longer true. Run from the repository's top.
//
// Read: apps/*/src and packages/*/src. A call also counts from apps/*/scripts.
// A test is never a caller. Nothing built is read: the packages' own names are
// pointed back at their source.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join, relative, sep } from "node:path";
import ts from "typescript";

const ROOT = process.cwd();
const LIST = "docs/not-yet-used.md";

const readText = (path) => readFileSync(join(ROOT, path), "utf8");
const short = (path) => relative(ROOT, path).split(sep).join("/");
const by = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

function folders(path) {
  if (!existsSync(join(ROOT, path))) return [];
  return readdirSync(join(ROOT, path), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${path}/${entry.name}`)
    .sort(by);
}

function sources(folder) {
  if (!existsSync(join(ROOT, folder))) return [];
  return readdirSync(join(ROOT, folder), { recursive: true })
    .map((file) => join(ROOT, folder, file))
    .filter((file) => /(?<!\.d|\.test)\.tsx?$/.test(file))
    .sort(by);
}

// "@x/lib/store" -> packages/lib/src/store.ts, from the exports that point into
// dist, so that the answer does not depend on a build.
function paths(packages) {
  const map = {};
  for (const folder of packages) {
    const manifest = join(folder, "package.json");
    if (!existsSync(join(ROOT, manifest))) continue;
    const { name, exports = {} } = JSON.parse(readText(manifest));
    for (const [key, value] of Object.entries(exports)) {
      const target = typeof value === "string" ? value : value.default;
      map[name + key.slice(1)] = [
        join(ROOT, folder, target.replace("./dist/", "src/")).replace(
          /\.js$/,
          ".ts"
        ),
      ];
    }
  }
  return map;
}

const packages = folders("packages");
const apps = folders("apps");
const checked = [...packages, ...apps].flatMap((f) => sources(`${f}/src`));
const callers = [...checked, ...apps.flatMap((f) => sources(`${f}/scripts`))];
if (checked.length === 0) {
  console.error(`check-unused: no source files under ${ROOT}`);
  process.exit(1);
}

const program = ts.createProgram(callers, {
  target: ts.ScriptTarget.ES2022,
  module: ts.ModuleKind.NodeNext,
  moduleResolution: ts.ModuleResolutionKind.NodeNext,
  strict: true,
  skipLibCheck: true,
  noEmit: true,
  resolveJsonModule: true,
  baseUrl: ROOT,
  paths: paths(packages),
});
const checker = program.getTypeChecker();

const target = (symbol) =>
  symbol.flags & ts.SymbolFlags.Alias
    ? checker.getAliasedSymbol(symbol)
    : symbol;

// declaration node -> the name it goes by in the list and in the message
const wanted = new Map();

function addMethods(name, type, file) {
  for (const property of checker.getPropertiesOfType(type)) {
    for (const declaration of property.declarations ?? []) {
      if (declaration.getSourceFile() !== file) continue;
      const kind = checker.getTypeOfSymbolAtLocation(property, declaration);
      if (kind.getNonNullableType().getCallSignatures().length === 0) continue;
      wanted.set(declaration, `${name}.${property.name}`);
    }
  }
}

for (const path of checked) {
  const file = program.getSourceFile(path);
  const module = checker.getSymbolAtLocation(file);
  if (!module) continue;
  for (const exported of checker.getExportsOfModule(module)) {
    const symbol = target(exported);
    for (const declaration of symbol.declarations ?? []) {
      // A re-export is checked where the thing is written.
      if (declaration.getSourceFile() !== file) continue;
      if (
        ts.isFunctionDeclaration(declaration) ||
        ts.isClassDeclaration(declaration) ||
        ts.isEnumDeclaration(declaration) ||
        ts.isVariableDeclaration(declaration) ||
        ts.isBindingElement(declaration) ||
        ts.isExportAssignment(declaration)
      )
        wanted.set(declaration, exported.name);
      else if (
        ts.isInterfaceDeclaration(declaration) ||
        ts.isTypeAliasDeclaration(declaration)
      )
        addMethods(
          exported.name,
          checker.getDeclaredTypeOfSymbol(symbol),
          file
        );
    }
  }
}

// The method `name` of the interface that this object or class is written as.
function implemented(node) {
  const name = node.name?.getText();
  const holder = node.parent;
  if (!name) return [];
  let types = [];
  if (ts.isObjectLiteralExpression(holder))
    types = [checker.getContextualType(holder)];
  else if (ts.isClassLike(holder))
    types = (holder.heritageClauses ?? [])
      .flatMap((clause) => [...clause.types])
      .map((type) => checker.getTypeAtLocation(type));
  return types.flatMap((type) => {
    const property = type && checker.getNonNullableType(type).getProperty(name);
    return property?.declarations ?? [];
  });
}

// A use inside the thing itself is no call: a function that calls itself, or a
// wrapper whose `send` only passes on to another `send` of the same interface.
function insideItself(node, declaration) {
  for (let at = node; at; at = at.parent) {
    if (at === declaration) return true;
    if (
      (ts.isPropertyAssignment(at) ||
        ts.isMethodDeclaration(at) ||
        ts.isPropertyDeclaration(at)) &&
      implemented(at).includes(declaration)
    )
      return true;
  }
  return false;
}

const called = new Set();

function use(node, symbol) {
  if (!symbol) return;
  for (const declaration of target(symbol).declarations ?? [])
    if (wanted.has(declaration) && !insideItself(node, declaration))
      called.add(declaration);
}

function visit(node) {
  // Naming a thing to pass it along is not calling it.
  if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) return;
  if (ts.isIdentifier(node)) {
    const parent = node.parent;
    if (ts.isShorthandPropertyAssignment(parent) && parent.name === node)
      use(node, checker.getShorthandAssignmentValueSymbol(parent));
    else if (!(parent.name === node && wanted.has(parent)))
      use(node, checker.getSymbolAtLocation(node));
    // const { send } = store
    if (ts.isBindingElement(parent) && ts.isObjectBindingPattern(parent.parent))
      if ((parent.propertyName ?? parent.name) === node)
        use(
          node,
          checker.getTypeAtLocation(parent.parent).getProperty(node.text)
        );
  }
  // store["send"]
  if (
    ts.isElementAccessExpression(node) &&
    ts.isStringLiteralLike(node.argumentExpression)
  )
    use(
      node,
      checker
        .getTypeAtLocation(node.expression)
        .getProperty(node.argumentExpression.text)
    );
  ts.forEachChild(node, visit);
}

for (const path of callers) visit(program.getSourceFile(path));

const unused = new Map();
for (const [declaration, name] of wanted) {
  if (called.has(declaration)) continue;
  const file = short(declaration.getSourceFile().fileName);
  unused.set(`${name}\t${file}`, { name, file });
}

// Every table row of the page: | `name` | `file` | why |
const listed = new Map();
const problems = [];
const page = existsSync(join(ROOT, LIST)) ? readText(LIST) : "";
for (const line of page.split("\n")) {
  if (!line.startsWith("|")) continue;
  if (/^\|\s*(Name\s*\||:?-)/.test(line)) continue;
  const row = line.match(/^\|\s*`([^`]+)`\s*\|\s*`([^`]+)`\s*\|(.*)\|\s*$/);
  if (!row) {
    problems.push(`${LIST}: cannot read the line ${line}`);
    continue;
  }
  const [, name, file, why] = row;
  const key = `${name}\t${file}`;
  if (listed.has(key)) problems.push(`${LIST}: ${name} is listed twice`);
  if (!why.trim()) problems.push(`${LIST}: ${name} has no reason`);
  listed.set(key, { name, file });
}

for (const [key, { name, file }] of [...unused].sort(([a], [b]) => by(a, b)))
  if (!listed.has(key))
    problems.push(
      `${file}: nothing calls ${name}. Either use it, or add it to ${LIST} with a reason.`
    );
for (const [key, { name, file }] of listed)
  if (!unused.has(key))
    problems.push(
      `${LIST}: ${name} (${file}) is called now, or is gone: remove its line.`
    );

if (problems.length > 0) {
  console.error(problems.join("\n"));
  console.error(`check-unused failed: ${problems.length} problem(s).`);
  process.exit(1);
}
console.log(`check-unused ok, listed as not yet used: ${listed.size}`);
