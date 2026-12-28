import { and, eq, gte, lt } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { notificationDeliveries, ownerRequests } from "./schema.js";
import { guard } from "./errors.js";

/** Saves a request as not yet sent, and returns its id. */
export async function saveOwnerRequest(
  db: DbClient,
  phone: string,
  request: string
): Promise<number> {
  return guard("saveOwnerRequest", async () => {
    const [row] = await db
      .insert(ownerRequests)
      .values({ phone, request })
      .returning({ id: ownerRequests.id });
    return row!.id;
  });
}

export async function markOwnerRequestSent(
  db: DbClient,
  id: number
): Promise<void> {
  await guard("markOwnerRequestSent", () =>
    db
      .update(ownerRequests)
      .set({ notifiedAt: new Date() })
      .where(eq(ownerRequests.id, id))
  );
}

/** How many requests of this person reached the owner since then. */
export async function countOwnerRequestsSent(
  db: DbClient,
  phone: string,
  since: Date
): Promise<number> {
  return guard("countOwnerRequestsSent", () =>
    db.$count(
      ownerRequests,
      and(eq(ownerRequests.phone, phone), gte(ownerRequests.notifiedAt, since))
    )
  );
}

/** The key of the one row that says when the team heard of a person's stop. */
export const STOP_NOTICE = "stop-notice";

/** The one row of a person and a key in `notification_deliveries`. */
function delivery(phone: string, key: string) {
  return and(
    eq(notificationDeliveries.recipientPhone, phone),
    eq(notificationDeliveries.dedupeKey, key)
  );
}

/**
 * True when it is this caller's turn: nothing under this key for this person,
 * or only from before `since`. Taking the turn and recording it is one
 * statement.
 */
export async function claimNotice(
  db: DbClient,
  phone: string,
  key: string,
  since: Date
): Promise<boolean> {
  return guard("claimNotice", async () => {
    const now = new Date();
    const rows = await db
      .insert(notificationDeliveries)
      .values({ recipientPhone: phone, dedupeKey: key, sentAt: now })
      .onConflictDoUpdate({
        target: [
          notificationDeliveries.recipientPhone,
          notificationDeliveries.dedupeKey,
        ],
        set: { sentAt: now },
        setWhere: lt(notificationDeliveries.sentAt, since),
      })
      .returning({ phone: notificationDeliveries.recipientPhone });
    return rows.length > 0;
  });
}

/** When the turn under this key was taken, or null. */
export async function noticeSentAt(
  db: DbClient,
  phone: string,
  key: string
): Promise<Date | null> {
  return guard("noticeSentAt", async () => {
    const [row] = await db
      .select({ sentAt: notificationDeliveries.sentAt })
      .from(notificationDeliveries)
      .where(delivery(phone, key));
    return row?.sentAt ?? null;
  });
}

/** The notice reached nobody, so the next one is not held back. */
export async function releaseNotice(
  db: DbClient,
  phone: string,
  key: string
): Promise<void> {
  await guard("releaseNotice", () =>
    db.delete(notificationDeliveries).where(delivery(phone, key))
  );
}
