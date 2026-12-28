import {
  getTableName,
  inArray,
  eq,
  not,
  or,
  sql,
  type SQL,
  type SQLWrapper,
} from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";
import type { DbClient } from "./client.js";
import { guard } from "./errors.js";
import * as schema from "./schema.js";

/**
 * How one person is erased. Every table of the schema says it here: a new one
 * does not compile, and fails the tests, until it does.
 */

type Schema = typeof schema;
type TableKey = {
  [K in keyof Schema]: Schema[K] extends PgTable ? K : never;
}[keyof Schema];

type Rule =
  /** The rows of this person. */
  | { where: (phone: string) => SQL }
  | { holdsNoPerson: true }
  | { keptBecause: string };

/** Same rule as the lead lookups: the last 9 digits identify a number. */
const suffixOf = (phone: string): string => phone.slice(-9);

const digitsLike = (column: SQLWrapper, phone: string): SQL =>
  sql`regexp_replace(${column}, '\\D', '', 'g') like ${"%" + suffixOf(phone)}`;

/** True when a text or number anywhere inside the JSON holds the number. */
const jsonHolds = (json: SQLWrapper, phone: string): SQL =>
  sql`exists (select 1 from jsonb_path_query(${json}, '$.**') as v
    where jsonb_typeof(v) in ('string', 'number')
      and regexp_replace(v #>> '{}', '[ ()+.-]', '', 'g') like ${"%" + suffixOf(phone) + "%"})`;

const sessionsOf = (phone: string): SQL =>
  sql`(select ${schema.sessions.key} from ${schema.sessions} where ${eq(schema.sessions.phoneNumber, phone)})`;

const leadsOf = (phone: string): SQL =>
  sql`(select ${schema.leads.id} from ${schema.leads} where ${digitsLike(schema.leads.phone, phone)})`;

/**
 * In the order of deletion: what points at a row, or is found through it, comes
 * before it.
 */
export const PERSON_DATA: Record<TableKey, Rule> = {
  sessionMessages: {
    where: (p) => inArray(schema.sessionMessages.sessionKey, sessionsOf(p)),
  },
  aiCalls: { where: (p) => inArray(schema.aiCalls.sessionKey, sessionsOf(p)) },
  sessions: { where: (p) => eq(schema.sessions.phoneNumber, p) },
  leadEvents: {
    where: (p) => inArray(schema.leadEvents.leadId, leadsOf(p)),
  },
  conversations: {
    where: (p) => inArray(schema.conversations.leadId, leadsOf(p)),
  },
  leadAdReferrals: {
    where: (p) => inArray(schema.leadAdReferrals.leadId, leadsOf(p)),
  },
  metaLeadInbox: {
    where: (p) =>
      or(
        inArray(schema.metaLeadInbox.leadId, leadsOf(p)),
        jsonHolds(schema.metaLeadInbox.fieldData, p)
      )!,
  },
  leads: { where: (p) => digitsLike(schema.leads.phone, p) },
  clients: { where: (p) => eq(schema.clients.phone, p) },
  ownerRequests: { where: (p) => eq(schema.ownerRequests.phone, p) },
  notificationDeliveries: {
    // A key can name the person although the message goes to somebody else.
    where: (p) =>
      or(
        eq(schema.notificationDeliveries.recipientPhone, p),
        digitsLike(schema.notificationDeliveries.dedupeKey, p)
      )!,
  },
  operatorCustomerMode: {
    where: (p) => eq(schema.operatorCustomerMode.operatorPhone, p),
  },
  taskDigestSubscriptions: {
    where: (p) => eq(schema.taskDigestSubscriptions.recipientPhone, p),
  },
  tasks: {
    where: (p) =>
      or(eq(schema.tasks.createdByPhone, p), eq(schema.tasks.ownerPhone, p))!,
  },
  inboundMessages: {
    where: (p) => sql`${schema.inboundMessages.payload} ->> 'from' = ${p}`,
  },
  eventSignups: { where: (p) => eq(schema.eventSignups.phone, p) },
  contactSuppressions: {
    keptBecause: "without it the person could be written to again",
  },
  businessSettings: {
    keptBecause:
      "saved versions are never changed; a current team member is refused",
  },
  eventDates: { keptBecause: "names who edited it, not a customer" },
  instructionOverrides: { keptBecause: "names who edited it, not a customer" },
  instructionOverrideHistory: {
    keptBecause: "names who edited it, not a customer",
  },
  instructionDefaults: { holdsNoPerson: true },
  settings: { holdsNoPerson: true },
  shoppingItems: { holdsNoPerson: true },
};

export interface ErasedRows {
  table: string;
  rows: number;
}

/**
 * Erases the person with this number (digits, with the country code) from every
 * table, in one transaction. Without `confirm` it only counts.
 */
export async function erasePerson(
  db: DbClient,
  phone: string,
  { confirm }: { confirm: boolean }
): Promise<ErasedRows[]> {
  return guard("erasePerson", () =>
    db.transaction(async (tx) => {
      const erased: ErasedRows[] = [];

      // A lead that stays can still have the number in its record of changes,
      // as the one it had before. Only that detail is taken out.
      const { leadEvents } = schema;
      const oldNumber = sql`${jsonHolds(sql`${leadEvents.changes} -> 'phone'`, phone)} and ${not(inArray(leadEvents.leadId, leadsOf(phone)))}`;
      const changed = await tx.$count(leadEvents, oldNumber);
      if (confirm && changed > 0) {
        await tx
          .update(leadEvents)
          .set({ changes: sql`${leadEvents.changes} - 'phone'` })
          .where(oldNumber);
      }

      for (const [key, rule] of Object.entries(PERSON_DATA)) {
        if (!("where" in rule)) continue;
        const table = schema[key as TableKey] as PgTable;
        const where = rule.where(phone);
        const rows = await tx.$count(table, where);
        if (confirm && rows > 0) await tx.delete(table).where(where);
        erased.push({ table: getTableName(table), rows });
      }
      erased.push({
        table: "lead_events of other leads, the old number only",
        rows: changed,
      });
      return erased;
    })
  );
}
