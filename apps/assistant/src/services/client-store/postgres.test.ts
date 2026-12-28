import { describe, it, expect, beforeAll, beforeEach, afterAll } from "vitest";
import { clients } from "@sasha/db/schema";
import { createPostgresClientStoreFromUrl } from "./postgres.js";
import {
  createTestDb,
  type TestDb,
} from "../../../../../packages/db/tests/test-db.js";

describe("postgresClientStore", () => {
  let testDb: TestDb;
  let db: TestDb["db"];
  let DATABASE_URL: string;

  beforeAll(async () => {
    testDb = await createTestDb();
    ({ db, url: DATABASE_URL } = testDb);
  });

  beforeEach(async () => {
    await db.delete(clients);
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  it("returns null for an unknown phone", async () => {
    const store = createPostgresClientStoreFromUrl(DATABASE_URL);
    expect(await store.getByPhone("972500000000")).toBeNull();
    await store.close();
  });

  it("upsert inserts a new row and getByPhone reads it back", async () => {
    const store = createPostgresClientStoreFromUrl(DATABASE_URL);
    await store.upsert("972500000028", {
      name: "Rina Sela",
      email: "rina@example.com",
    });
    expect(await store.getByPhone("972500000028")).toEqual({
      phone: "972500000028",
      name: "Rina Sela",
      email: "rina@example.com",
    });
    await store.close();
  });

  it("a partial update never wipes a previously known field", async () => {
    const store = createPostgresClientStoreFromUrl(DATABASE_URL);
    await store.upsert("972500000021", {
      name: "Rina",
      email: "rina@example.com",
    });
    await store.upsert("972500000021", { email: "rina.new@example.com" });
    expect(await store.getByPhone("972500000021")).toMatchObject({
      name: "Rina",
      email: "rina.new@example.com",
    });
    await store.upsert("972500000021", { name: "Rina Sela" });
    expect(await store.getByPhone("972500000021")).toMatchObject({
      name: "Rina Sela",
      email: "rina.new@example.com",
    });
    await store.close();
  });

  it("empty / whitespace values do not overwrite a known field", async () => {
    const store = createPostgresClientStoreFromUrl(DATABASE_URL);
    await store.upsert("972500000022", {
      name: "Rina",
      email: "rina@example.com",
    });
    await store.upsert("972500000022", { name: "   ", email: "" });
    expect(await store.getByPhone("972500000022")).toMatchObject({
      name: "Rina",
      email: "rina@example.com",
    });
    await store.close();
  });

  it("does not create a row when there is nothing meaningful to store", async () => {
    const store = createPostgresClientStoreFromUrl(DATABASE_URL);
    await store.upsert("972500000023", { name: "  " });
    expect(await store.getByPhone("972500000023")).toBeNull();
    const rows = await db.select().from(clients);
    expect(rows).toHaveLength(0);
    await store.close();
  });

  it("advances updated_at on a subsequent update", async () => {
    const store = createPostgresClientStoreFromUrl(DATABASE_URL);
    await store.upsert("972500000024", { name: "Rina" });
    const [first] = await db.select().from(clients);
    const before = first!.updatedAt.getTime();
    await new Promise((r) => setTimeout(r, 20));
    await store.upsert("972500000024", { email: "rina@example.com" });
    const [second] = await db.select().from(clients);
    expect(second!.updatedAt.getTime()).toBeGreaterThan(before);
    await store.close();
  });
});
