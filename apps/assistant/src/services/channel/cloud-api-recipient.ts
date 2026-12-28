import type { CloudApiWebhook } from "./cloud-api-types.js";

export interface RecipientFilterResult {
  /** The payload with only the changes addressed to the expected number. */
  payload: CloudApiWebhook;
  /** How many changes were dropped as not ours. */
  dropped: number;
}

/**
 * Keeps only the changes addressed to our phone number. One WhatsApp account
 * holds several numbers and Meta sends the events of all of them to every app
 * subscribed to it, so without this another number's customer would be
 * answered. An empty expected id keeps nothing.
 */
export function filterToPhoneNumberId(
  payload: CloudApiWebhook,
  expectedPhoneNumberId: string
): RecipientFilterResult {
  let dropped = 0;

  const entry = payload.entry.map((e) => ({
    ...e,
    changes: e.changes.filter((change) => {
      const id = change.value.metadata.phone_number_id;
      const ours =
        expectedPhoneNumberId.length > 0 && id === expectedPhoneNumberId;
      if (!ours) dropped += 1;
      return ours;
    }),
  }));

  return { payload: { ...payload, entry }, dropped };
}
