import { sql } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { contactSuppressions } from "./schema.js";
import { guard } from "./errors.js";

/** Same suffix rule as `findLeads`: the last 9 digits identify a number. */
const PHONE_SUFFIX_DIGITS = 9;

const digitsOf = (phone: string): string => phone.replace(/\D/g, "");

/**
 * Add a number to the do-not-contact list. Digits only; the same digits twice
 * is one row and the first reason is kept. The number must carry its country
 * code: the database refuses any other.
 */
export async function addSuppression(
  db: DbClient,
  phone: string,
  reason: string,
  now: Date = new Date()
): Promise<void> {
  const digits = digitsOf(phone);
  if (digits === "") {
    throw new Error("addSuppression: the phone has no digits");
  }
  await guard("addSuppression", () =>
    db
      .insert(contactSuppressions)
      .values({ phone: digits, reason, createdAt: now })
      .onConflictDoNothing()
  );
}

/** True when any stored number ends with the last 9 digits of `phone`. */
export async function isSuppressed(
  db: DbClient,
  phone: string
): Promise<boolean> {
  const suffix = digitsOf(phone).slice(-PHONE_SUFFIX_DIGITS);
  if (suffix === "") return false;
  return guard("isSuppressed", async () => {
    const rows = await db
      .select({ phone: contactSuppressions.phone })
      .from(contactSuppressions)
      .where(sql`${contactSuppressions.phone} like ${"%" + suffix}`)
      .limit(1);
    return rows.length > 0;
  });
}

/** The person asked to be written to again. Same matching as `isSuppressed`. */
export async function removeSuppression(
  db: DbClient,
  phone: string
): Promise<void> {
  const suffix = digitsOf(phone).slice(-PHONE_SUFFIX_DIGITS);
  if (suffix === "") return;
  await guard("removeSuppression", () =>
    db
      .delete(contactSuppressions)
      .where(sql`${contactSuppressions.phone} like ${"%" + suffix}`)
  );
}
