import { describe, it, expect, afterAll } from "vitest";
import { getTableColumns, getTableName, isTable, sql } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import * as schema from "../src/schema.js";
import { createTestDb } from "./test-db.js";

/** Columns looked up by phone take digits with a country code, nothing else. */
const testDb = await createTestDb();
const { db } = testDb;
afterAll(testDb.drop);

// Kept as a person or an ad form wrote it: the country is not known.
const AS_WRITTEN = ["leads.phone"];

const COLUMNS = Object.values(schema)
  .filter((value) => isTable(value))
  .flatMap((table) =>
    Object.values(getTableColumns(table as PgTable))
      .filter((column) => /phone/.test(column.name))
      .map((column) => [getTableName(table as PgTable), column.name] as const)
  )
  .filter(([table, column]) => !AS_WRITTEN.includes(`${table}.${column}`));

/** The check itself, asked about one value. */
async function accepts(
  table: string,
  column: string,
  value: string
): Promise<boolean> {
  const [check] = await db.execute<{ definition: string }>(sql`
    select pg_get_constraintdef(oid) as definition from pg_constraint
    where conname = ${`${table}_${column}_digits`}`);
  expect(check, `${table}.${column} has no check`).toBeDefined();
  const expression = check!.definition.replace(/^CHECK /, "");
  const [row] = await db.execute<{ ok: boolean }>(
    sql`select ${sql.raw(expression)} as ok
        from (select ${value}::text as ${sql.identifier(column)}) as t`
  );
  return row!.ok;
}

describe("phone columns", () => {
  it("are the ten we know", () => {
    expect(COLUMNS).toHaveLength(10);
  });

  it.each(COLUMNS)("%s.%s", async (table, column) => {
    expect(await accepts(table, column, "972500000021")).toBe(true);
    for (const value of [
      "0500000021",
      "+972500000021",
      "972-50-000-0021",
      "972500000021@c.us",
      "0972500000021",
      "Rina",
      "",
    ]) {
      expect(await accepts(table, column, value), value).toBe(false);
    }
  });

  it("notifications also go to two recipients that are not numbers", async () => {
    for (const value of ["owed", "__telegram__"]) {
      await db
        .insert(schema.notificationDeliveries)
        .values({ recipientPhone: value, dedupeKey: "k" });
    }
  });
});
