/** No line of the check or the start repeats a person's private details. */
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse, stringify } from "yaml";
import { ENV } from "../tests/helpers/outside-world.js";
import { checkStart } from "./check-start.js";

type Node = Record<string, unknown>;

const EXAMPLE = readFileSync(
  new URL("../../../examples/garden-care.yaml", import.meta.url),
  "utf8"
);
const PRIVATE = [
  "972500000099",
  "+972-50-000-0099",
  "dana@private.example",
  "Dana",
  "Dana Levi",
  "דנה לוי",
];
/** Text that names a person, so no line may hold any of these. */
const TRACES = /972500000099|000-0099|private\.example|Dana|דנה/;

const folder = mkdtempSync(join(tmpdir(), "private-values-"));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

const WAYS = {
  BUSINESS_CONFIG_B64: (yaml: string) => Buffer.from(yaml).toString("base64"),
  BUSINESS_CONFIG_PATH: (yaml: string) => {
    const file = join(folder, "business.yaml");
    writeFileSync(file, yaml);
    return file;
  },
};

/** Every object and list of the file, as the way to reach it. */
function places(node: unknown, way: string[] = []): string[][] {
  if (typeof node !== "object" || node === null) return [];
  return [
    way,
    ...Object.entries(node).flatMap(([key, child]) =>
      places(child, [...way, key])
    ),
  ];
}

const at = (root: Node, way: string[]): Node =>
  way.reduce((node, key) => node[key] as Node, root);

/** The example, with `value` written once into every wrong place. */
function* mistakes(value: string): Generator<[string, string]> {
  for (const way of places(parse(EXAMPLE))) {
    const keys = Object.keys(at(parse(EXAMPLE) as Node, way));
    for (const key of [...keys, value]) {
      const settings = parse(EXAMPLE) as Node;
      at(settings, way)[key] = value;
      yield [[...way, key].join("."), stringify(settings)];
    }
  }
  const twice = parse(EXAMPLE) as { team: Node[] };
  for (const member of twice.team) {
    Object.assign(member, { phone: value, email: value, leadKey: value });
  }
  yield ["everyone the same", stringify(twice)];
}

describe.each(Object.entries(WAYS))("a file arriving by %s", (name, pack) => {
  it.each(PRIVATE)("never has %s repeated", (value) => {
    const leaks: string[] = [];
    let refused = 0;
    for (const [where, yaml] of mistakes(value)) {
      const checked = checkStart({ ...ENV, [name]: pack(yaml) });
      if (checked.ok) continue;
      refused += 1;
      for (const line of checked.faults) {
        if (TRACES.test(line)) leaks.push(`${where} -> ${line}`);
      }
    }
    expect(refused).toBeGreaterThan(20);
    expect(leaks).toEqual([]);
  });
});
