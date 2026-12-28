import { and, inArray, isNull, lt } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { inboundMessages } from "./schema.js";
import { guard } from "./errors.js";

/**
 * Takes a received message for answering. False when it was taken before: the
 * unique id is what stops a second answer, also after a restart. The message is
 * kept until `finishInboundMessages`.
 */
export async function claimInboundMessage(
  db: DbClient,
  messageId: string,
  payload: unknown
): Promise<boolean> {
  return guard("claimInboundMessage", async () => {
    const rows = await db
      .insert(inboundMessages)
      .values({ messageId, payload })
      .onConflictDoNothing()
      .returning({ messageId: inboundMessages.messageId });
    return rows.length > 0;
  });
}

/** Answered: the id stays, the words go. */
export async function finishInboundMessages(
  db: DbClient,
  messageIds: string[]
): Promise<void> {
  if (messageIds.length === 0) return;
  await guard("finishInboundMessages", () =>
    db
      .update(inboundMessages)
      .set({ doneAt: new Date(), payload: null })
      .where(inArray(inboundMessages.messageId, messageIds))
  );
}

/**
 * The messages taken before `before` and never answered, oldest first. Each is
 * returned to one caller, once.
 */
export async function takeUnansweredMessages(
  db: DbClient,
  before: Date
): Promise<{ messageId: string; payload: unknown; receivedAt: Date }[]> {
  return guard("takeUnansweredMessages", async () => {
    const rows = await db
      .update(inboundMessages)
      .set({ retriedAt: new Date() })
      .where(
        and(
          isNull(inboundMessages.doneAt),
          isNull(inboundMessages.retriedAt),
          lt(inboundMessages.receivedAt, before)
        )
      )
      .returning({
        messageId: inboundMessages.messageId,
        payload: inboundMessages.payload,
        receivedAt: inboundMessages.receivedAt,
      });
    return rows.sort((a, b) => +a.receivedAt - +b.receivedAt);
  });
}

export async function deleteInboundMessagesBefore(
  db: DbClient,
  before: Date
): Promise<void> {
  await guard("deleteInboundMessagesBefore", () =>
    db.delete(inboundMessages).where(lt(inboundMessages.receivedAt, before))
  );
}
