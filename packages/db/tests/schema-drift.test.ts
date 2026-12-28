import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it, expect } from "vitest";
import * as schema from "../src/schema.js";
import { MIGRATIONS_DIR } from "./test-db.js";

// drizzle-kit ships this entry for require() only.
const { generateDrizzleJson, generateMigration } = createRequire(
  import.meta.url
)("drizzle-kit/api") as typeof import("drizzle-kit/api");

const read = (path: string) =>
  JSON.parse(readFileSync(`${MIGRATIONS_DIR}/meta/${path}`, "utf8"));

describe("schema.ts and the migrations", () => {
  it("agree: run `npm run db:generate` after changing a table", async () => {
    const journal = read("_journal.json") as { entries: { idx: number }[] };
    const last = String(journal.entries.at(-1)!.idx).padStart(4, "0");
    const snapshot = read(`${last}_snapshot.json`);
    const missing = await generateMigration(
      snapshot,
      generateDrizzleJson(schema, snapshot.id)
    );
    expect(missing).toEqual([]);
  });
});
