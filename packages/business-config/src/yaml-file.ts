/**
 * Reads the yaml text of a settings file. Every fault is said in our own words
 * with a line number: the library's messages and warnings quote the file, which
 * holds names and phone numbers.
 */
import { LineCounter, parseDocument, visit, type Document } from "yaml";

export class YamlFault extends Error {}

const FAULTS: Record<string, string> = {
  MULTIPLE_DOCS:
    "there is more than one document in the file. Remove the line with --- and keep one set of settings",
  DUPLICATE_KEY: "the same setting is written twice. Remove one of them",
  TAB_AS_INDENT: "a tab is used to indent. Use spaces",
  BAD_INDENT: "a line is indented wrongly. Line it up with the lines around it",
  MISSING_CHAR: "a quote, bracket, colon or comma is missing",
  RESOURCE_EXHAUSTION:
    "the settings are nested too deeply. Remove the extra [ ] or { }",
  TAG_RESOLVE_FAILED:
    "a value starting with ! is read as an instruction. Put the text in quotes",
  BAD_ALIAS:
    "a value starting with * or & is read as a reference. Put the text in quotes",
};

const OTHER_FAULT =
  "it cannot be read. Look for a missing quote or bracket, or a wrong indent";

function fault(line: number | undefined, what: string): YamlFault {
  const where = line === undefined ? "The file" : `In line ${line}`;
  return new YamlFault(`${where}: ${what}. Example: phone: "972500000001"`);
}

/** The line of the first `*name` that no earlier `&name` defines. */
function danglingAlias(
  document: Document,
  lines: LineCounter
): number | undefined {
  let line: number | undefined;
  visit(document, {
    Alias(_key, node) {
      if (node.resolve(document) || !node.range) return undefined;
      line = lines.linePos(node.range[0]).line;
      return visit.BREAK;
    },
  });
  return line;
}

export function readYaml(text: string): unknown {
  const lineCounter = new LineCounter();
  // logLevel "error": the library must not print warnings of its own.
  const document = parseDocument(text, {
    lineCounter,
    prettyErrors: false,
    logLevel: "error",
  });
  const first = document.errors[0] ?? document.warnings[0];
  if (first) {
    throw fault(
      lineCounter.linePos(first.pos[0]).line,
      FAULTS[first.code] ?? OTHER_FAULT
    );
  }
  const dangling = danglingAlias(document, lineCounter);
  if (dangling !== undefined) throw fault(dangling, FAULTS.BAD_ALIAS);
  try {
    return document.toJS();
  } catch {
    // What is left after the checks above: a reference repeated too often.
    throw fault(undefined, FAULTS.BAD_ALIAS);
  }
}
