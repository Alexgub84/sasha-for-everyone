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
const STOP_NOTICE = "stop-notice";

/**
 * True when the team may be told that this person asked to stop: not told since
 * `since`. Taking the turn and recording it is one statement.
 */
export async function claimStopNotice(
  db: DbClient,
  phone: string,
  since: Date
): Promise<boolean> {
  return guard("claimStopNotice", async () => {
    const now = new Date();
    const rows = await db
      .insert(notificationDeliveries)
      .values({ recipientPhone: phone, dedupeKey: STOP_NOTICE, sentAt: now })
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

/** The notice reached nobody, so the next one is not held back. */
export async function releaseStopNotice(
  db: DbClient,
  phone: string
): Promise<void> {
  await guard("releaseStopNotice", () =>
    db
      .delete(notificationDeliveries)
      .where(
        and(
          eq(notificationDeliveries.recipientPhone, phone),
          eq(notificationDeliveries.dedupeKey, STOP_NOTICE)
        )
      )
  );
}
