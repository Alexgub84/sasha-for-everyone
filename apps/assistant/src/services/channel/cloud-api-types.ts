import { z } from "zod";
import type { AdReferral } from "../../conversation/types.js";

/**
 * What Meta posts to the webhook: one delivery carries messages from people or
 * receipts for what we sent.
 * https://developers.facebook.com/docs/whatsapp/cloud-api/webhooks/payload-examples
 */
/** A file may carry words the person wrote under it. */
const captioned = z.object({ caption: z.string().optional() }).optional();

const cloudApiMessageSchema = z.object({
  from: z.string().min(1),
  id: z.string().min(1),
  // Seconds since the epoch, as a string. We work in milliseconds.
  timestamp: z.string(),
  type: z.string(),
  text: z.object({ body: z.string() }).optional(),
  interactive: z
    .object({
      type: z.string(),
      button_reply: z.object({ id: z.string(), title: z.string() }).optional(),
      list_reply: z
        .object({
          id: z.string(),
          title: z.string(),
          description: z.string().optional(),
        })
        .optional(),
    })
    .optional(),
  image: captioned,
  video: captioned,
  document: captioned,
  // A voice note is an id, fetched through meta-media.ts.
  audio: z
    .object({
      id: z.string().min(1),
      mime_type: z.string().optional(),
      voice: z.boolean().optional(),
    })
    .optional(),
  // Present when the sender swipe-replied to a specific message: `id` is the
  // id of the quoted message.
  context: z
    .object({
      from: z.string().optional(),
      id: z.string().min(1),
    })
    .optional(),
  // Click to WhatsApp ad. Deliberately unvalidated here: a strict
  // nested object would reject the customer's whole message over a bad ad
  // field. The extractor validates it with `adReferralSchema` instead.
  referral: z.unknown().optional(),
});

/** Longest ad text kept (external data; truncated, never rejected). */
const MAX_AD_FIELD = 200;
const MAX_CLID = 500;

const adReferralSchema = z.object({
  source_id: z.string().min(1),
  source_type: z.string().min(1),
  headline: z.string().optional(),
  ctwa_clid: z.string().optional(),
});

const cloudApiStatusSchema = z.object({
  id: z.string(),
  status: z.string(),
  timestamp: z.string().optional(),
  recipient_id: z.string().optional(),
  errors: z
    .array(
      z.object({
        code: z.number().optional(),
        title: z.string().optional(),
        message: z.string().optional(),
      })
    )
    .optional(),
});

const cloudApiValueSchema = z.object({
  messaging_product: z.literal("whatsapp"),
  metadata: z.object({
    display_phone_number: z.string().optional(),
    phone_number_id: z.string(),
  }),
  contacts: z
    .array(
      z.object({
        profile: z.object({ name: z.string() }).optional(),
        wa_id: z.string().optional(),
      })
    )
    .optional(),
  messages: z.array(cloudApiMessageSchema).optional(),
  statuses: z.array(cloudApiStatusSchema).optional(),
});

export const cloudApiWebhookSchema = z.object({
  object: z.literal("whatsapp_business_account"),
  entry: z.array(
    z.object({
      id: z.string(),
      changes: z.array(
        z.object({
          field: z.string(),
          value: cloudApiValueSchema,
        })
      ),
    })
  ),
});

export type CloudApiWebhook = z.infer<typeof cloudApiWebhookSchema>;

interface InboundBase {
  /** The sender's number: digits only. */
  from: string;
  messageId: string;
  senderName?: string;
  /** The id of the message this one answers by quoting it. */
  quotedMessageId?: string;
}

interface InboundTimed extends InboundBase {
  /** Present when the message came through a Click to WhatsApp ad. */
  adReferral?: AdReferral;
  /** Milliseconds since the epoch. */
  timestamp: number;
}

interface CloudApiInboundText extends InboundTimed {
  text: string;
  unseenAttachment?: boolean;
}

export type CloudApiInboundMessage =
  | ({ kind: "text" } & CloudApiInboundText)
  | ({
      kind: "audio";
      mediaId: string;
      mimeType?: string;
    } & InboundTimed)
  | ({ kind: "unsupported"; type: string } & InboundBase);

export interface CloudApiStatus {
  status: string;
  errorCode?: number;
}
function namesByWaId(
  value: CloudApiWebhook["entry"][number]["changes"][number]["value"]
) {
  const map = new Map<string, string>();
  for (const contact of value.contacts ?? []) {
    if (contact.wa_id && contact.profile?.name) {
      map.set(contact.wa_id, contact.profile.name);
    }
  }
  return map;
}

function readAdReferral(
  raw: unknown,
  messageId: string
): Pick<InboundTimed, "adReferral"> {
  if (raw === undefined) return {};
  const parsed = adReferralSchema.safeParse(raw);
  // A bad ad field never costs the person their message.
  if (!parsed.success) return {};
  const { source_id, source_type, headline, ctwa_clid } = parsed.data;
  return {
    adReferral: {
      adId: source_id.slice(0, MAX_AD_FIELD),
      sourceType: source_type.slice(0, MAX_AD_FIELD),
      ...(ctwa_clid ? { ctwaClid: ctwa_clid.slice(0, MAX_CLID) } : {}),
      ...(headline ? { headline: headline.slice(0, MAX_AD_FIELD) } : {}),
      messageId,
    },
  };
}

/**
 * Flattens a delivery to its inbound messages, classified by what the handler
 * can do with them. Status receipts are NOT messages (see extractStatuses).
 */
export function extractInboundMessages(
  payload: CloudApiWebhook
): CloudApiInboundMessage[] {
  const result: CloudApiInboundMessage[] = [];
  for (const entry of payload.entry) {
    for (const change of entry.changes) {
      const { value } = change;
      if (!value.messages) continue;
      const names = namesByWaId(value);
      for (const message of value.messages) {
        const base: InboundTimed = {
          from: message.from,
          messageId: message.id,
          senderName: names.get(message.from),
          timestamp: Number(message.timestamp) * 1000,
          ...(message.context?.id
            ? { quotedMessageId: message.context.id }
            : {}),
        };
        Object.assign(base, readAdReferral(message.referral, message.id));
        if (message.type === "text" && message.text) {
          result.push({ kind: "text", ...base, text: message.text.body });
          continue;
        }
        if (message.type === "interactive" && message.interactive) {
          const reply =
            message.interactive.button_reply ?? message.interactive.list_reply;
          if (reply) {
            // A tapped button is what the person said.
            result.push({ kind: "text", ...base, text: reply.title });
            continue;
          }
        }
        if (message.type === "audio" && message.audio) {
          result.push({
            kind: "audio",
            ...base,
            mediaId: message.audio.id,
            ...(message.audio.mime_type !== undefined
              ? { mimeType: message.audio.mime_type }
              : {}),
          });
          continue;
        }
        const caption = (
          message.image ??
          message.video ??
          message.document
        )?.caption?.trim();
        if (caption) {
          result.push({
            kind: "text",
            ...base,
            text: caption,
            unseenAttachment: true,
          });
          continue;
        }
        result.push({
          kind: "unsupported",
          from: message.from,
          messageId: message.id,
          type: message.type,
        });
      }
    }
  }
  return result;
}

/** Delivery receipts (sent / delivered / read / failed). */
export function extractStatuses(payload: CloudApiWebhook): CloudApiStatus[] {
  return payload.entry.flatMap((entry) =>
    entry.changes.flatMap((change) =>
      (change.value.statuses ?? []).map((status) => {
        const code = status.errors?.[0]?.code;
        return {
          status: status.status,
          ...(code !== undefined ? { errorCode: code } : {}),
        };
      })
    )
  );
}
