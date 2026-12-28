/** Integration: our real code with a real Postgres. */
import { addSuppression, isSuppressed } from "@sasha/db/contact-suppressions";
import { afterAll, beforeAll, expect, it } from "vitest";
import { testDatabase } from "../kit/test-database.js";

let database: Awaited<ReturnType<typeof testDatabase>>;
beforeAll(async () => {
  database = await testDatabase();
});
afterAll(async () => {
  await database.drop();
});

it("knows a person who asked to stop, however the number is typed", async () => {
  await addSuppression(database.db, "972500000001", "asked to stop");

  expect(await isSuppressed(database.db, "050-000-0001")).toBe(true);
  expect(await isSuppressed(database.db, "050-000-0002")).toBe(false);
});
