/**
 * Speaks to the program as Meta does: signed webhook calls and the handshake.
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/overview (read 2026-12-26)
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status (read 2026-12-26)
 * https://developers.facebook.com/docs/graph-api/webhooks/getting-started (read 2026-12-26)
 */
import { createHmac, randomBytes } from "node:crypto";
import {
  waId,
  type StatusReport,
  type whatsappFake,
} from "../outside-world/whatsapp.js";

export interface SendOptions {
  /** Sign with another secret, to play a forger. */
  appSecret?: string;
}

export interface WhatsAppClient {
  /** A text message. Returns the program's HTTP status. */
  customerSays: (
    phone: string,
    text: string,
    options?: SendOptions
  ) => Promise<number>;
  tapsButton: (phone: string, id: string, title: string) => Promise<number>;
  sendsVoiceNote: (phone: string, sound: Buffer) => Promise<number>;
  /** A picture, with or without words under it. The file is not served. */
  sendsPicture: (phone: string, caption?: string) => Promise<number>;
  /** The last message once more, as Meta does when unsure it arrived. */
  sendsAgain: () => Promise<number>;
  /** A status call: what became of a message the program sent. */
  reportsStatus: (report: StatusReport) => Promise<number>;
  /** The GET handshake that Meta does before it sends anything. */
  verifies: (token?: string) => Promise<{ status: number; body: string }>;
}

export function whatsappClient(args: {
  webhookUrl: () => string;
  appSecret: string;
  phoneNumberId: string;
  verifyToken: string;
  /** Told each text sent as a customer, so failures can hide it. */
  sent: (text: string) => void;
  fake: ReturnType<typeof whatsappFake>;
}): WhatsAppClient {
  let last: { body: string; signature: string } | undefined;

  async function post(body: string, signature: string): Promise<number> {
    const response = await fetch(args.webhookUrl(), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Hub-Signature-256": signature,
      },
      body,
    });
    await response.arrayBuffer();
    return response.status;
  }

  function sign(value: object, appSecret = args.appSecret) {
    const body = JSON.stringify({
      object: "whatsapp_business_account",
      entry: [
        {
          id: "100000000000002",
          changes: [
            {
              field: "messages",
              value: {
                messaging_product: "whatsapp",
                metadata: {
                  display_phone_number: "972500000099",
                  phone_number_id: args.phoneNumberId,
                },
                ...value,
              },
            },
          ],
        },
      ],
    });
    const digest = createHmac("sha256", appSecret).update(body).digest("hex");
    return { body, signature: `sha256=${digest}` };
  }

  const seconds = (): string => String(Math.floor(args.fake.now() / 1000));

  async function deliver(
    phone: string,
    message: Record<string, unknown>,
    options: SendOptions = {}
  ): Promise<number> {
    const from = waId(phone);
    const call = sign(
      {
        contacts: [{ profile: { name: "Customer" }, wa_id: from }],
        messages: [
          {
            from,
            id: `wamid.${randomBytes(12).toString("hex")}`,
            timestamp: seconds(),
            ...message,
          },
        ],
      },
      options.appSecret
    );
    if (options.appSecret === undefined) {
      args.fake.wroteToUs(from);
      last = call;
    }
    return post(call.body, call.signature);
  }

  return {
    customerSays: (phone, text, options) => {
      args.sent(text);
      return deliver(phone, { type: "text", text: { body: text } }, options);
    },
    tapsButton: (phone, id, title) => {
      args.sent(title);
      return deliver(phone, {
        type: "interactive",
        interactive: { type: "button_reply", button_reply: { id, title } },
      });
    },
    sendsAgain() {
      if (!last) throw new Error("No message was sent yet.");
      return post(last.body, last.signature);
    },
    reportsStatus({ id, to, status, errorCode }) {
      const errors = errorCode && [
        { code: errorCode, title: "Re-engagement message" },
      ];
      const call = sign({
        statuses: [
          {
            id,
            status,
            timestamp: seconds(),
            recipient_id: to,
            ...(errors ? { errors } : {}),
          },
        ],
      });
      return post(call.body, call.signature);
    },
    async verifies(token = args.verifyToken) {
      const url = new URL(args.webhookUrl());
      url.search = new URLSearchParams({
        "hub.mode": "subscribe",
        "hub.challenge": "1158201444",
        "hub.verify_token": token,
      }).toString();
      const response = await fetch(url);
      return { status: response.status, body: await response.text() };
    },
    sendsPicture: (phone, caption) => {
      if (caption) args.sent(caption);
      return deliver(phone, {
        type: "image",
        image: {
          id: "100000000000009",
          mime_type: "image/jpeg",
          ...(caption ? { caption } : {}),
        },
      });
    },
    sendsVoiceNote: (phone, sound) =>
      deliver(phone, {
        type: "audio",
        audio: {
          id: args.fake.addMedia(sound, "audio/ogg; codecs=opus"),
          mime_type: "audio/ogg; codecs=opus",
          voice: true,
        },
      }),
  };
}
