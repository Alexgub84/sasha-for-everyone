import { describe, it, expect, afterAll } from "vitest";
import { inspect } from "node:util";
import type { DbClient } from "../src/client.js";
import * as inbound from "../src/inbound-messages.js";
import * as requests from "../src/owner-requests.js";
import * as suppressions from "../src/contact-suppressions.js";
import * as leads from "../src/leads.js";
import * as metaLeads from "../src/meta-leads.js";
import * as settings from "../src/settings.js";
import { createTestDb } from "./test-db.js";

/** An error from this package may end in a log: it carries no customer data. */
const NAME = "MarkerName";
const PHONE = "972500000099";
const NOW = new Date();

const broken = await createTestDb({ migrate: false }); // no tables
const closed = await createTestDb();
await closed.sql.end({ timeout: 1 });
afterAll(async () => {
  await broken.drop();
  await closed.drop();
});

const person = { name: NAME, phone: PHONE };
const id = `${NAME}-${PHONE}`;

const CALLS: Record<string, (db: DbClient) => Promise<unknown>> = {
  addSuppression: (db) => suppressions.addSuppression(db, PHONE, NAME),
  isSuppressed: (db) => suppressions.isSuppressed(db, PHONE),
  removeSuppression: (db) => suppressions.removeSuppression(db, PHONE),
  claimInboundMessage: (db) =>
    inbound.claimInboundMessage(db, PHONE, { text: NAME }),
  finishInboundMessages: (db) => inbound.finishInboundMessages(db, [PHONE]),
  takeUnansweredMessages: (db) => inbound.takeUnansweredMessages(db, NOW),
  deleteInboundMessagesBefore: (db) =>
    inbound.deleteInboundMessagesBefore(db, NOW),
  saveOwnerRequest: (db) => requests.saveOwnerRequest(db, PHONE, NAME),
  markOwnerRequestSent: (db) => requests.markOwnerRequestSent(db, 1),
  countOwnerRequestsSent: (db) =>
    requests.countOwnerRequestsSent(db, PHONE, NOW),
  claimNotice: (db) => requests.claimNotice(db, PHONE, NAME, NOW),
  noticeSentAt: (db) => requests.noticeSentAt(db, PHONE, NAME),
  releaseNotice: (db) => requests.releaseNotice(db, PHONE, NAME),
  findLeads: (db) => leads.findLeads(db, { query: `${NAME} ${PHONE}` }),
  createLead: (db) => leads.createLead(db, person, NAME),
  createLeadUnlessPhoneExists: (db) =>
    leads.createLeadUnlessPhoneExists(db, person, NAME),
  applyLeadPatch: (db) =>
    leads.applyLeadPatch(db, id, { notes: NAME, phone: PHONE }, NAME),
  closeLead: (db) => leads.closeLead(db, id, "won", NAME),
  appendConversation: (db) =>
    leads.appendConversation(db, id, { body: NAME }, NAME),
  recordAdReferral: (db) =>
    leads.recordAdReferral(db, id, {
      adId: "ad",
      sourceType: "ad",
      headline: NAME,
      messageId: id,
    }),
  getLatestAdReferral: (db) => leads.getLatestAdReferral(db, id),
  insertReceived: (db) =>
    metaLeads.insertReceived(db, { leadgenId: id, pageId: NAME }),
  getInboxRow: (db) => metaLeads.getInboxRow(db, id),
  recordFetched: (db) =>
    metaLeads.recordFetched(db, id, {
      fieldData: person,
      platform: null,
    }),
  recordIngestFailure: (db) =>
    metaLeads.recordIngestFailure(
      db,
      id,
      { stage: "fetch", code: NAME, message: PHONE },
      NOW
    ),
  recordSaved: (db) =>
    metaLeads.recordSaved(db, id, { leadId: id, leadCreated: true }),
  claimOutreach: (db) => metaLeads.claimOutreach(db, id, NOW, 1000),
  recordOutreach: (db) =>
    metaLeads.recordOutreach(db, id, { status: "failed", error: NAME }),
  findDueForRetry: (db) => metaLeads.findDueForRetry(db, NOW),
  listExhausted: (db) => metaLeads.listExhausted(db),
  hasRecentContact: (db) => metaLeads.hasRecentContact(db, PHONE, NOW),
  findLatestSentByPhone: (db) => metaLeads.findLatestSentByPhone(db, PHONE),
  claimFirstReply: (db) => metaLeads.claimFirstReply(db, id, NOW),
  listMetaLeads: (db) => metaLeads.listMetaLeads(db, { limit: 1, offset: 0 }),
  getFeatureSwitches: (db) => settings.getFeatureSwitches(db),
  setFeatureSwitches: (db) =>
    settings.setFeatureSwitches(db, { aiConversationEnabled: false }),
};

async function seen(run: () => Promise<unknown>): Promise<string> {
  try {
    await run();
  } catch (err) {
    const error = err as Error;
    expect(error.cause).toBeUndefined();
    return (
      inspect(error, { depth: 10, showHidden: true }) + JSON.stringify(error)
    );
  }
  throw new Error("expected a failure");
}

function expectClean(text: string): void {
  expect(text).not.toContain(NAME);
  expect(text).not.toContain(PHONE);
  expect(text).not.toContain(PHONE.slice(-9));
  expect(text).not.toContain("Failed query");
}

describe("errors", () => {
  it("has a case for every exported function", () => {
    const exported = [
      suppressions,
      inbound,
      requests,
      leads,
      metaLeads,
      settings,
    ].flatMap((module) =>
      Object.entries(module)
        .filter(([, value]) => typeof value === "function")
        .map(([name]) => name)
    );
    expect(Object.keys(CALLS).sort()).toEqual(exported.sort());
  });

  it.each(Object.keys(CALLS))(
    "%s, on a database with no tables",
    async (fn) => {
      const text = await seen(() => CALLS[fn]!(broken.db));
      expect(text).toContain(fn);
      expect(text).toContain("42P01");
      expectClean(text);
    }
  );

  it.each(Object.keys(CALLS))("%s, on a closed connection", async (fn) => {
    const text = await seen(() => CALLS[fn]!(closed.db));
    expect(text).toContain(fn);
    expectClean(text);
  });

  it("names the constraint that refused a write", async () => {
    const db = await createTestDb();
    const text = await seen(() =>
      suppressions.addSuppression(db.db, "0500000099", NAME)
    );
    await db.drop();
    expect(text).toContain("23514");
    expect(text).toContain("contact_suppressions_phone_digits");
    expect(text).not.toContain("0500000099");
    expectClean(text);
  });

  it("a refused argument is not repeated", async () => {
    expectClean(
      await seen(() => suppressions.addSuppression(broken.db, NAME, "stop"))
    );
    expectClean(
      await seen(() =>
        settings.setFeatureSwitches(broken.db, {
          aiConversationEnabled: NAME as unknown as boolean,
        })
      )
    );
  });
});
