import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import { getTableName, isTable } from "drizzle-orm";
import * as schema from "../src/schema.js";

const PAGE = new URL("../../../docs/database.md", import.meta.url);

describe("docs/database.md", () => {
  it("has a line for every table, and no table that does not exist", () => {
    const tables = Object.values(schema)
      .filter((value) => isTable(value))
      .map((table) => getTableName(table));
    const listed = [
      ...readFileSync(PAGE, "utf8").matchAll(/^\| `([a-z_]+)` +\|/gm),
    ].map((match) => match[1]);
    expect(listed.sort()).toEqual(tables.sort());
  });
});
