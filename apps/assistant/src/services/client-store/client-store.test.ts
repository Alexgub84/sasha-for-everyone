import { describe, it, expect } from "vitest";
import { createInMemoryClientStore } from "./in-memory.js";

describe("in-memory client store", () => {
  it("returns null for an unknown phone", async () => {
    const store = createInMemoryClientStore();
    expect(await store.getByPhone("972500000000")).toBeNull();
  });

  it("upsert then getByPhone returns the stored record", async () => {
    const store = createInMemoryClientStore();
    await store.upsert("972500000028", {
      name: "Rina Sela",
      email: "rina@example.com",
    });
    expect(await store.getByPhone("972500000028")).toEqual({
      phone: "972500000028",
      name: "Rina Sela",
      email: "rina@example.com",
    });
  });

  it("a partial update never wipes a previously known field", async () => {
    const store = createInMemoryClientStore();
    await store.upsert("p1", { name: "Rina", email: "rina@example.com" });
    // Email-only update keeps the name.
    await store.upsert("p1", { email: "rina.new@example.com" });
    expect(await store.getByPhone("p1")).toMatchObject({
      name: "Rina",
      email: "rina.new@example.com",
    });
    // Name-only update keeps the (new) email.
    await store.upsert("p1", { name: "Rina Sela" });
    expect(await store.getByPhone("p1")).toMatchObject({
      name: "Rina Sela",
      email: "rina.new@example.com",
    });
  });

  it("ignores empty / whitespace-only values (does not overwrite a known field)", async () => {
    const store = createInMemoryClientStore();
    await store.upsert("p2", { name: "Rina", email: "rina@example.com" });
    await store.upsert("p2", { name: "   ", email: "" });
    expect(await store.getByPhone("p2")).toMatchObject({
      name: "Rina",
      email: "rina@example.com",
    });
  });

  it("does not create a row when there is nothing meaningful to store", async () => {
    const store = createInMemoryClientStore();
    await store.upsert("p3", { name: "  ", email: undefined });
    expect(await store.getByPhone("p3")).toBeNull();
  });

  it("trims stored values", async () => {
    const store = createInMemoryClientStore();
    await store.upsert("p4", { name: "  Rina  ", email: " rina@example.com " });
    expect(await store.getByPhone("p4")).toMatchObject({
      name: "Rina",
      email: "rina@example.com",
    });
  });
});
