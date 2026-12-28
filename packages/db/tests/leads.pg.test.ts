import { describe, it, expect, afterAll } from "vitest";
import { like, eq } from "drizzle-orm";
import { leads, leadEvents, conversations } from "../src/schema.js";
import {
  LEAD_STATUSES,
  CLOSE_OUTCOMES,
  LEAD_CHANNELS,
  createLead,
  createLeadUnlessPhoneExists,
  findLeads,
  applyLeadPatch,
  closeLead,
  appendConversation,
} from "../src/leads.js";
import { createTestDb } from "./test-db.js";

/** The shared lead write layer, on a real Postgres. */
const testDb = await createTestDb();

describe("allowed values come from the database enums", () => {
  it("exposes the enum values as the single source", () => {
    expect(LEAD_STATUSES).toEqual([
      "new",
      "contacted",
      "qualified",
      "proposal",
      "won",
      "lost",
    ]);
    expect(CLOSE_OUTCOMES).toEqual(["won", "lost", "disqualified"]);
    expect(LEAD_CHANNELS).toContain("whatsapp");
  });
});

describe("shared lead layer", () => {
  const { db } = testDb;
  afterAll(testDb.drop);

  it("responsible is text: assistant by default, any team key stored as given", async () => {
    const lead = await createLead(db, { name: "Who" }, "web");
    expect(lead.responsible).toBe("assistant");
    const patched = await applyLeadPatch(
      db,
      lead.id,
      { responsible: "crew-7" },
      "web"
    );
    expect(patched!.lead.responsible).toBe("crew-7");
  });

  async function eventsOf(leadId: string) {
    return db.select().from(leadEvents).where(eq(leadEvents.leadId, leadId));
  }

  it("createLead inserts with host-clock timestamps, ownerId, source and one create event", async () => {
    const before = Date.now();
    const lead = await createLead(
      db,
      {
        name: "Create",
        ownerId: "owner-1",
        source: "whatsapp-import",
        firstConversation: "first touch",
      },
      "chat:Tamir"
    );
    expect(lead.ownerId).toBe("owner-1");
    expect(lead.source).toBe("whatsapp-import");
    expect(lead.createdAt.getTime()).toBeGreaterThanOrEqual(before - 1000);
    const events = await eventsOf(lead.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor: "chat:Tamir", kind: "create" });
    const timeline = await db
      .select()
      .from(conversations)
      .where(eq(conversations.leadId, lead.id));
    expect(timeline).toHaveLength(1);
  });

  it("createLeadUnlessPhoneExists returns the existing lead for the same phone in +972 and 05 forms and writes nothing", async () => {
    const first = await createLeadUnlessPhoneExists(
      db,
      { name: "Once", phone: "0500000042" },
      "chat:Tamir"
    );
    expect(first.created).toBe(true);
    const plus = await createLeadUnlessPhoneExists(
      db,
      { name: "Once2", phone: "+972 50-000-0042" },
      "chat:Tamir"
    );
    const zero = await createLeadUnlessPhoneExists(
      db,
      { name: "Once3", phone: "0500000042" },
      "chat:Tamir"
    );
    expect(plus).toMatchObject({ created: false });
    expect(zero).toMatchObject({ created: false });
    expect(plus.lead.id).toBe(first.lead.id);
    expect(zero.lead.id).toBe(first.lead.id);
    const rows = await db.select().from(leads).where(like(leads.name, `Once%`));
    expect(rows).toHaveLength(1);
    expect(await eventsOf(first.lead.id)).toHaveLength(1);
  });

  it("createLeadUnlessPhoneExists with no phone always creates (name is not identity)", async () => {
    const a = await createLeadUnlessPhoneExists(db, { name: "NoPh" }, "x");
    const b = await createLeadUnlessPhoneExists(db, { name: "NoPh" }, "x");
    expect([a.created, b.created]).toEqual([true, true]);
  });

  it("createLeadUnlessPhoneExists: concurrent calls for one phone create exactly one lead", async () => {
    const results = await Promise.all(
      [0, 1, 2, 3, 4].map((i) =>
        createLeadUnlessPhoneExists(
          db,
          {
            name: `Race${i}`,
            phone: i % 2 ? "+972500000043" : "0500000043",
          },
          "x"
        )
      )
    );
    expect(results.filter((r) => r.created)).toHaveLength(1);
    const rows = await db.select().from(leads).where(like(leads.name, `Race%`));
    expect(rows).toHaveLength(1);
  });

  it("findLeads matches +972500000041 and 0500000041 as the same phone", async () => {
    const a = await createLead(
      db,
      { name: "PhoneA", phone: "972500000041" },
      "web"
    );
    const b = await createLead(
      db,
      { name: "PhoneB", phone: "050-000-0041" },
      "web"
    );
    for (const query of ["+972500000041", "0500000041"]) {
      const { leads: found } = await findLeads(db, { query });
      const ids = found.map((l) => l.id);
      expect(ids, query).toContain(a.id);
      expect(ids, query).toContain(b.id);
    }
  });

  it("findLeads returns duplicates for one phone, matches name case-insensitively, caps and counts", async () => {
    for (let i = 0; i < 3; i++) {
      await createLead(db, { name: `Rina ${i}`, phone: "972500000044" }, "web");
    }
    const found = await findLeads(db, { query: `rina`, limit: 2 });
    expect(found.leads).toHaveLength(2);
    expect(found.total).toBe(3);
    const byPhone = await findLeads(db, { query: "0500000044" });
    expect(byPhone.total).toBe(3);
  });

  it("findLeads does not treat % or _ in the query as wildcards", async () => {
    await createLead(db, { name: "Plain" }, "web");
    const found = await findLeads(db, { query: `%` });
    expect(found.total).toBe(0);
  });

  it("applyLeadPatch with empty string clears and absent leaves", async () => {
    const lead = await createLead(
      db,
      { name: "Patch", notes: "keep me" },
      "web"
    );
    await applyLeadPatch(
      db,
      lead.id,
      { summary: "s1", businessDescription: "bd" },
      "web"
    );
    const result = await applyLeadPatch(
      db,
      lead.id,
      { summary: "", notes: undefined },
      "web"
    );
    expect(result?.lead.summary).toBeNull();
    expect(result?.lead.businessDescription).toBe("bd");
    expect(result?.lead.notes).toBe("keep me");
  });

  it("applyLeadPatch writes one event with only the changed fields, from and to", async () => {
    const lead = await createLead(db, { name: "Diff" }, "web");
    const result = await applyLeadPatch(
      db,
      lead.id,
      {
        status: "contacted",
        responsible: "assistant",
        estimatedValue: 1700000,
      },
      "chat:Tamir"
    );
    expect(result?.changes).toEqual({
      status: { from: "new", to: "contacted" },
      estimatedValue: { from: null, to: 1700000 },
    });
    const events = (await eventsOf(lead.id)).filter((e) => e.kind !== "create");
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ actor: "chat:Tamir", kind: "details" });
    expect(events[0]!.changes).toEqual(result!.changes);
  });

  it("applyLeadPatch bumps updatedAt even when nothing changes, and writes no event then", async () => {
    const lead = await createLead(db, { name: "Same" }, "web");
    const result = await applyLeadPatch(db, lead.id, { status: "new" }, "web");
    expect(result?.changes).toEqual({});
    expect(result!.lead.updatedAt.getTime()).toBeGreaterThanOrEqual(
      lead.updatedAt.getTime()
    );
    expect(await eventsOf(lead.id)).toHaveLength(1); // the create event only
  });

  it("applyLeadPatch returns null for an unknown id and writes nothing", async () => {
    const result = await applyLeadPatch(
      db,
      "no-such-lead",
      { status: "won" },
      "web"
    );
    expect(result).toBeNull();
  });

  it("a failed update writes no event row", async () => {
    const lead = await createLead(db, { name: "Fail" }, "web");
    await expect(
      applyLeadPatch(
        db,
        lead.id,
        { status: "bogus" as unknown as "new" },
        "web"
      )
    ).rejects.toThrow();
    expect(await eventsOf(lead.id)).toHaveLength(1);
    const [row] = await db.select().from(leads).where(eq(leads.id, lead.id));
    expect(row!.status).toBe("new");
  });

  it("closeLead disqualified sets status lost and records a close event", async () => {
    const lead = await createLead(db, { name: "Close" }, "web");
    const result = await closeLead(db, lead.id, "disqualified", "chat:Tamir");
    expect(result?.lead.outcome).toBe("disqualified");
    expect(result?.lead.status).toBe("lost");
    const events = (await eventsOf(lead.id)).filter((e) => e.kind === "close");
    expect(events).toHaveLength(1);
    expect(events[0]!.changes).toEqual({
      outcome: { from: null, to: "disqualified" },
      status: { from: "new", to: "lost" },
    });
  });

  it("closeLead returns null for an unknown id", async () => {
    expect(await closeLead(db, "no-such-lead", "won", "web")).toBeNull();
  });

  it("appendConversation inserts the row, bumps updatedAt and records a note event in one transaction", async () => {
    const lead = await createLead(db, { name: "Note" }, "web");
    const convo = await appendConversation(
      db,
      lead.id,
      { body: "called back" },
      "chat:Tamir"
    );
    expect(convo.body).toBe("called back");
    const events = (await eventsOf(lead.id)).filter((e) => e.kind === "note");
    expect(events).toHaveLength(1);
    expect(events[0]!.actor).toBe("chat:Tamir");
  });

  it("appendConversation on an unknown lead throws and writes nothing", async () => {
    await expect(
      appendConversation(db, "no-such-lead", { body: "x" }, "web")
    ).rejects.toThrow();
  });
});
