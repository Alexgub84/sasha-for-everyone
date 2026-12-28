/**
 * Unit tests for the instance router — resolveInstance().
 *
 * Covers the full decision matrix:
 *   1. Sticky: session already bound → always return the bound instance
 *   2. Trigger keyword: fresh session (main) matches keyword → bind to that instance
 *   3. Fallback: fresh session, no keyword match → stays on main
 *   4. Exit keyword: default /exit and custom exitKeyword → revert to main
 *   5. Multiple instances: keyword uniqueness across instances
 *   6. Unknown instanceId in session (demo removed) → falls back to main
 *   7. Two different senders are independently bound
 */
import { describe, it, expect, beforeEach } from "vitest";
import { resolveInstance } from "./instance-router.js";
import { createInMemorySessionStore } from "../services/session/in-memory.js";
import { createInMemoryLifecycleEmitter } from "../services/lifecycle-events/in-memory.js";
import type { BotInstance, InstanceId } from "../instances/types.js";
import type { ResolvedBusinessConfig } from "../business-config/types.js";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeBusiness(id: string): ResolvedBusinessConfig {
  return {
    id,
    displayName: { en: id, he: id },
    defaultLang: "en",
    brandVoice: "professional",
    enabledModules: new Map(),
  };
}

function baseInstance(business: ResolvedBusinessConfig): BotInstance {
  const log = { debug() {}, info() {}, warn() {}, error() {} };
  return {
    id: "main",
    business,
    modules: [],
    lifecycleEmitter: createInMemoryLifecycleEmitter({ log }),
    sessionKeyPrefix: "main",
  };
}

function makeInstance(
  id: string,
  trigger?: string,
  exitKeyword?: string
): BotInstance {
  const base = baseInstance(makeBusiness(id));
  return {
    ...base,
    id,
    sessionKeyPrefix: id,
    triggerKeyword: trigger,
    exitKeyword,
  };
}

const PHONE = "972500000029";
const CHAT_ID = "972500000029@c.us";

async function route(args: {
  text: string;
  phone?: string;
  chatId?: string;
  instances: Record<InstanceId, BotInstance>;
  store: ReturnType<typeof createInMemorySessionStore>;
}): Promise<BotInstance> {
  const phone = args.phone ?? PHONE;
  const chatId = args.chatId ?? CHAT_ID;
  const session = await args.store.getOrCreate({ phoneNumber: phone, chatId });
  return resolveInstance(args.text, session.key, session.instanceId, {
    instances: args.instances,
    sessionStore: args.store,
  });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe("resolveInstance — routing matrix", () => {
  let store: ReturnType<typeof createInMemorySessionStore>;
  let main: BotInstance;
  let clinic: BotInstance;
  let bakery: BotInstance;
  let instances: Record<InstanceId, BotInstance>;

  beforeEach(() => {
    store = createInMemorySessionStore({ idleTtlMinutes: 60 });
    main = makeInstance("main");
    clinic = makeInstance("clinic", "clinic");
    bakery = makeInstance("bakery", "bakery", "/bye");
    instances = { main, clinic, bakery };
  });

  // ─── Fallback ─────────────────────────────────────────────────────────────

  it("falls back to 'main' when no keyword matches on a fresh session", async () => {
    const result = await route({ text: "hello there", instances, store });
    expect(result.id).toBe("main");
  });

  // ─── Trigger keywords ─────────────────────────────────────────────────────

  it("routes to 'clinic' when trigger keyword matches on a fresh session", async () => {
    const result = await route({ text: "clinic", instances, store });
    expect(result.id).toBe("clinic");
  });

  it("routes to 'bakery' when trigger keyword matches on a fresh session", async () => {
    const result = await route({ text: "bakery", instances, store });
    expect(result.id).toBe("bakery");
  });

  it("trigger matching is case-insensitive", async () => {
    const result = await route({ text: "CLINIC", instances, store });
    expect(result.id).toBe("clinic");
  });

  it("partial text containing keyword does NOT match — trigger must be the whole trimmed text", async () => {
    const result = await route({ text: "clinicc please", instances, store });
    expect(result.id).toBe("main");
  });

  // ─── Sticky binding ───────────────────────────────────────────────────────

  it("session stays in clinic after initial binding", async () => {
    await route({ text: "clinic", instances, store }); // bind

    const session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    const result = await resolveInstance(
      "what are your hours?",
      session.key,
      session.instanceId,
      {
        instances,
        sessionStore: store,
      }
    );
    expect(result.id).toBe("clinic");
  });

  it("does NOT re-evaluate keyword once bound — bakery text while in clinic stays in clinic", async () => {
    await route({ text: "clinic", instances, store });

    const session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    const result = await resolveInstance(
      "bakery",
      session.key,
      session.instanceId,
      {
        instances,
        sessionStore: store,
      }
    );
    expect(result.id).toBe("clinic");
  });

  // ─── Exit keywords ────────────────────────────────────────────────────────

  it("default /exit reverts session from clinic back to main", async () => {
    await route({ text: "clinic", instances, store });

    const session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    const result = await resolveInstance(
      "/exit",
      session.key,
      session.instanceId,
      {
        instances,
        sessionStore: store,
      }
    );
    expect(result.id).toBe("main");
  });

  it("custom /bye exit on bakery reverts session back to main", async () => {
    await route({ text: "bakery", instances, store });

    const session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    const result = await resolveInstance(
      "/bye",
      session.key,
      session.instanceId,
      {
        instances,
        sessionStore: store,
      }
    );
    expect(result.id).toBe("main");
  });

  it("after /exit the next message can bind to a different instance", async () => {
    await route({ text: "clinic", instances, store });

    let session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    await resolveInstance("/exit", session.key, session.instanceId, {
      instances,
      sessionStore: store,
    });

    session = await store.getOrCreate({ phoneNumber: PHONE, chatId: CHAT_ID });
    const result = await resolveInstance(
      "bakery",
      session.key,
      session.instanceId,
      {
        instances,
        sessionStore: store,
      }
    );
    expect(result.id).toBe("bakery");
  });

  it("/exit from main stays on main (no-op)", async () => {
    const session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    const result = await resolveInstance(
      "/exit",
      session.key,
      session.instanceId,
      {
        instances,
        sessionStore: store,
      }
    );
    expect(result.id).toBe("main");
  });

  // ─── Multi-user isolation ─────────────────────────────────────────────────

  it("two different senders are independently bound", async () => {
    await route({
      text: "clinic",
      phone: "111111111111",
      chatId: "111111111111@c.us",
      instances,
      store,
    });
    await route({
      text: "bakery",
      phone: "222222222222",
      chatId: "222222222222@c.us",
      instances,
      store,
    });

    const sessionA = await store.getOrCreate({
      phoneNumber: "111111111111",
      chatId: "111111111111@c.us",
    });
    const sessionB = await store.getOrCreate({
      phoneNumber: "222222222222",
      chatId: "222222222222@c.us",
    });

    const resultA = await resolveInstance(
      "hi",
      sessionA.key,
      sessionA.instanceId,
      { instances, sessionStore: store }
    );
    const resultB = await resolveInstance(
      "hi",
      sessionB.key,
      sessionB.instanceId,
      { instances, sessionStore: store }
    );

    expect(resultA.id).toBe("clinic");
    expect(resultB.id).toBe("bakery");
  });

  // ─── Unknown instanceId (stale/removed demo) ─────────────────────────────

  it("if session's instanceId is unknown (demo removed), falls back to 'main' gracefully", async () => {
    // Bind to clinic, then resolve with clinic removed from the registry
    await route({ text: "clinic", instances, store });

    const session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    const result = await resolveInstance(
      "hello",
      session.key,
      session.instanceId,
      {
        instances: { main }, // clinic removed
        sessionStore: store,
      }
    );
    expect(result.id).toBe("main");
  });

  it("heals the stored lane to 'main' when the session names a lane that no longer exists", async () => {
    await route({ text: "clinic", instances, store });
    const before = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    expect(before.instanceId).toBe("clinic");

    await resolveInstance("hello", before.key, before.instanceId, {
      instances: { main }, // clinic removed
      sessionStore: store,
    });

    const after = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    expect(after.instanceId).toBe("main");
  });

  it("does NOT rewrite the stored lane of a registered non-main binding", async () => {
    await route({ text: "clinic", instances, store });
    const session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    await resolveInstance("hello", session.key, session.instanceId, {
      instances,
      sessionStore: store,
    });
    const after = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    expect(after.instanceId).toBe("clinic");
  });

  it("does NOT write when the session is already on 'main'", async () => {
    const session = await store.getOrCreate({
      phoneNumber: PHONE,
      chatId: CHAT_ID,
    });
    const calls: string[] = [];
    const spy = {
      ...store,
      setInstanceId: async (k: string, i: string) => {
        calls.push(`${k}:${i}`);
        return store.setInstanceId(k, i);
      },
    };
    await resolveInstance("hello", session.key, "main", {
      instances: { main },
      sessionStore: spy,
    });
    expect(calls).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Owner phone gate — highest priority, beats stickiness & keywords.
// The owner instance has no triggerKeyword; it is reachable ONLY by sender
// phone. Customers can never land on it; the owner can never land off it.
// ---------------------------------------------------------------------------

const OWNER_PHONE = "972500000008";

function makeOwnerInstance(): BotInstance {
  const base = baseInstance(makeBusiness("owner"));
  return {
    ...base,
    id: "owner",
    sessionKeyPrefix: "owner",
    ownerPhones: [OWNER_PHONE],
  };
}

describe("resolveInstance — owner phone gate", () => {
  let store: ReturnType<typeof createInMemorySessionStore>;
  let main: BotInstance;
  let clinic: BotInstance;
  let owner: BotInstance;
  let instances: Record<InstanceId, BotInstance>;

  beforeEach(() => {
    store = createInMemorySessionStore({ idleTtlMinutes: 60 });
    main = makeInstance("main");
    clinic = makeInstance("clinic", "clinic");
    owner = makeOwnerInstance();
    instances = { main, clinic, owner };
  });

  it("routes the owner number to the owner instance on a fresh session", async () => {
    const session = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    const result = await resolveInstance(
      "hi",
      session.key,
      session.instanceId,
      { instances, sessionStore: store },
      OWNER_PHONE
    );
    expect(result.id).toBe("owner");
  });

  it("a customer number never reaches the owner instance", async () => {
    const session = await store.getOrCreate({
      phoneNumber: "972500000029",
      chatId: "972500000029@c.us",
    });
    const result = await resolveInstance(
      "hi",
      session.key,
      session.instanceId,
      { instances, sessionStore: store },
      "972500000029"
    );
    expect(result.id).toBe("main");
  });

  it("matches the owner even when the phone carries the @c.us suffix", async () => {
    const session = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    const result = await resolveInstance(
      "hi",
      session.key,
      session.instanceId,
      { instances, sessionStore: store },
      `${OWNER_PHONE}@c.us`
    );
    expect(result.id).toBe("owner");
  });

  it("owner phone overrides a sticky binding to another instance", async () => {
    const session = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    // Pretend the row was somehow bound to clinic.
    await store.setInstanceId(session.key, "clinic");
    const reloaded = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    const result = await resolveInstance(
      "hi",
      reloaded.key,
      reloaded.instanceId,
      { instances, sessionStore: store },
      OWNER_PHONE
    );
    expect(result.id).toBe("owner");
  });

  it("a non-owner phone bound to the owner instance is reverted to main (defense)", async () => {
    const session = await store.getOrCreate({
      phoneNumber: "972500000029",
      chatId: "972500000029@c.us",
    });
    await store.setInstanceId(session.key, "owner");
    const reloaded = await store.getOrCreate({
      phoneNumber: "972500000029",
      chatId: "972500000029@c.us",
    });
    const result = await resolveInstance(
      "hi",
      reloaded.key,
      reloaded.instanceId,
      { instances, sessionStore: store },
      "972500000029"
    );
    expect(result.id).toBe("main");
  });

  // ─── Customer-mode bypass (/customer on) ──────────────────────────────────
  // When the handler reports ownerCustomerMode, the owner phone gate is
  // skipped so the operator flows through routing like a real customer.

  it("ownerCustomerMode routes the owner number to main on a fresh session", async () => {
    const session = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    const result = await resolveInstance(
      "hi",
      session.key,
      session.instanceId,
      { instances, sessionStore: store, ownerCustomerMode: true },
      OWNER_PHONE
    );
    expect(result.id).toBe("main");
  });

  it("ownerCustomerMode reverts an owner-bound session to main and persists the binding", async () => {
    // Bind the owner normally first (phone gate).
    const session = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    await resolveInstance(
      "hi",
      session.key,
      session.instanceId,
      { instances, sessionStore: store },
      OWNER_PHONE
    );

    // Customer mode turns on: the sticky "owner" binding must drop to main.
    const bound = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    expect(bound.instanceId).toBe("owner");
    const result = await resolveInstance(
      "hi",
      bound.key,
      bound.instanceId,
      { instances, sessionStore: store, ownerCustomerMode: true },
      OWNER_PHONE
    );
    expect(result.id).toBe("main");
    const after = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    expect(after.instanceId).toBe("main");
  });

  it("ownerCustomerMode lets the owner bind to a demo via trigger keyword like a customer", async () => {
    const session = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    const result = await resolveInstance(
      "clinic",
      session.key,
      session.instanceId,
      { instances, sessionStore: store, ownerCustomerMode: true },
      OWNER_PHONE
    );
    expect(result.id).toBe("clinic");
  });

  it("ownerCustomerMode false (or absent) keeps the default — owner still gated to owner instance", async () => {
    const session = await store.getOrCreate({
      phoneNumber: OWNER_PHONE,
      chatId: `${OWNER_PHONE}@c.us`,
    });
    const result = await resolveInstance(
      "hi",
      session.key,
      session.instanceId,
      { instances, sessionStore: store, ownerCustomerMode: false },
      OWNER_PHONE
    );
    expect(result.id).toBe("owner");
  });
});
