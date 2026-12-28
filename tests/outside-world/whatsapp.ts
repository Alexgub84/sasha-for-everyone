/**
 * The WhatsApp Cloud API: sending text, buttons, lists and templates, and
 * fetching a voice note.
 *
 * Read on 2026-12-26:
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/send-messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/text-messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-reply-buttons-messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/messages/interactive-list-messages
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/utility-templates/utility-templates
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/business-phone-numbers/media
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/webhooks/reference/messages/status
 * https://developers.facebook.com/documentation/business-messaging/whatsapp/support/error-codes
 *
 * What this fake does not do:
 * - any other message type (image, document, reaction, location and so on)
 * - check the access token itself: any Bearer token passes
 * - check the API version in the address, or `messaging_product`
 * - send usage headers
 * - template headers, buttons and named values: only the body's values are counted
 * - quality limits, message pacing, throughput on its own
 * - send sent, delivered or read calls by itself: a test sends those
 * - HTTP statuses for 132001, 132000, 131047 and 131056 are assumed: the error page gives none
 */
import { createHash, randomBytes } from "node:crypto";
import { waitFor } from "../kit/wait.js";
import { MADE_UP } from "./made-up.js";
import { failures, type Answer, type Service } from "./service.js";

const DAY_MS = 24 * 60 * 60 * 1000;

/** A number as a person types it, as Meta writes it. */
export function waId(phone: string): string {
  return phone.replace(/\D/g, "").replace(/^0/, "972");
}

export interface SentMessage {
  id: string;
  to: string;
  type: string;
  /** The words of a text or interactive message. */
  text: string;
  payload: Record<string, unknown>;
}

export interface StatusReport {
  id: string;
  to: string;
  status: "sent" | "delivered" | "read" | "failed";
  errorCode?: number;
}

interface Part {
  text?: string;
}

interface Payload {
  to: string;
  type: string;
  text?: { body?: string };
  interactive?: {
    type: string;
    header?: Part;
    body?: Part;
    footer?: Part;
    action?: {
      button?: string;
      buttons?: { reply: { id: string; title: string } }[];
      sections?: {
        rows: { id: string; title: string; description?: string }[];
      }[];
    };
  };
  template?: {
    name?: string;
    language?: { code: string };
    components?: { type: string; parameters?: Part[] }[];
  };
}

function refused(
  status: number,
  code: number,
  message: string,
  subcode?: number
): Answer {
  return {
    status,
    body: {
      error: {
        message: `(#${code}) ${message}`,
        type: "OAuthException",
        code,
        ...(subcode ? { error_subcode: subcode } : {}),
        fbtrace_id: "made-up",
      },
    },
  };
}

const invalid = (): Answer =>
  refused(400, 131009, "Parameter value is not valid");
const missing = (): Answer =>
  refused(400, 131008, "Required parameter is missing");

const within = (value: string | undefined, most: number): boolean =>
  !!value && value.length <= most;
const unique = (values: string[]): boolean =>
  new Set(values).size === values.length;

function badInteractive({
  type,
  header,
  body,
  footer,
  action,
}: NonNullable<Payload["interactive"]>): Answer | null {
  if (type !== "button" && type !== "list") return invalid();
  if (!body?.text) return missing();
  if (
    body.text.length > (type === "button" ? 1024 : 4096) ||
    (header?.text?.length ?? 0) > 60 ||
    (footer?.text?.length ?? 0) > 60
  ) {
    return invalid();
  }
  if (type === "button") {
    const buttons = action?.buttons?.map((b) => b.reply) ?? [];
    const fine =
      buttons.length >= 1 &&
      buttons.length <= 3 &&
      buttons.every((b) => within(b.id, 256) && within(b.title, 20)) &&
      unique(buttons.map((b) => b.id)) &&
      unique(buttons.map((b) => b.title));
    return fine ? null : invalid();
  }
  const rows = action?.sections?.flatMap((section) => section.rows) ?? [];
  const fine =
    within(action?.button, 20) &&
    rows.length >= 1 &&
    rows.length <= 10 &&
    rows.every(
      (r) =>
        within(r.id, 200) &&
        within(r.title, 24) &&
        (r.description?.length ?? 0) <= 72
    ) &&
    unique(rows.map((r) => r.id));
  return fine ? null : invalid();
}

export function whatsappFake(
  now: () => number,
  problem: (text: string) => void
): Service & {
  now: () => number;
  /** Opens the 24 hours in which free text may be sent to this number. */
  wroteToUs: (phone: string) => void;
  sentTo: (phone: string) => SentMessage[];
  waitForMessageTo: (phone: string, limitMs?: number) => Promise<SentMessage>;
  addMedia: (bytes: Buffer, mimeType: string) => string;
  /** A template Meta approved, with the number of values its body takes. */
  approveTemplate: (name: string, language: string, values: number) => void;
  /**
   * Meta's other way with a closed window: the message is accepted, and a status
   * call reports it failed.
   */
  refuseClosedWindowLater: () => void;
  /** Delivers a status call to the program. The kit sets it. */
  onStatus?: (report: StatusReport) => Promise<unknown>;
  failNext: ReturnType<typeof failures>["failNext"];
} {
  const lastWrote = new Map<string, number>();
  const sent: SentMessage[] = [];
  const media = new Map<string, { bytes: Buffer; mimeType: string }>();
  const templates = new Map<string, number>();
  let refuseLater = false;
  const failing = failures();
  const sentTo = (phone: string): SentMessage[] =>
    sent.filter((message) => message.to === waId(phone));

  function badTemplate({
    name,
    language,
    components,
  }: NonNullable<Payload["template"]>): Answer | null {
    const values = templates.get(`${name} ${language?.code}`);
    if (values === undefined) {
      return refused(404, 132001, "Template name does not exist");
    }
    const given = components?.find((c) => c.type === "body")?.parameters ?? [];
    if (given.length !== values) {
      return refused(400, 132000, "Number of parameters does not match");
    }
    return given.some((v) => !v.text || /[\n\t]| {5}/.test(v.text))
      ? refused(400, 132018, "Template validation error")
      : null;
  }

  function fault({
    type,
    text,
    interactive,
    template,
  }: Payload): Answer | null {
    if (type === "text") {
      if (!text?.body) return missing();
      return text.body.length > 4096 ? invalid() : null;
    }
    if (type === "interactive" && interactive) {
      return badInteractive(interactive);
    }
    if (type === "template" && template) return badTemplate(template);
    return invalid();
  }

  const fake: ReturnType<typeof whatsappFake> = {
    now,
    wroteToUs: (phone) => lastWrote.set(waId(phone), now()),
    sentTo,
    waitForMessageTo: (phone, limitMs) =>
      waitFor(
        "a WhatsApp message to the customer",
        () => sentTo(phone)[0],
        limitMs
      ),
    addMedia(bytes, mimeType) {
      const id = `1000000000000${String(10 + media.size)}`;
      media.set(id, { bytes, mimeType });
      return id;
    },
    approveTemplate: (name, language, values) =>
      templates.set(`${name} ${language}`, values),
    refuseClosedWindowLater: () => {
      refuseLater = true;
    },
    failNext: failing.failNext,
    takeFailure: failing.take,
    reset() {
      lastWrote.clear();
      sent.length = 0;
      media.clear();
      templates.clear();
      refuseLater = false;
      failing.clear();
    },
    handles: ({ url }) =>
      url.hostname === "graph.facebook.com" ||
      url.hostname === "lookaside.fbsbx.com",
    error: (kind) => {
      if (kind === "refusal") {
        return refused(401, 190, "Access token has expired");
      }
      return kind === "pair-limit"
        ? refused(400, 131056, "Business and consumer pair rate limit hit")
        : refused(429, 130429, "Rate limit hit");
    },
    answer({ method, url, headers, body }) {
      if (!headers.authorization?.startsWith("Bearer ")) {
        return refused(401, 190, "No access token was provided");
      }
      if (url.hostname === "lookaside.fbsbx.com") {
        const file = media.get(url.searchParams.get("mid") ?? "");
        return (
          file && {
            status: 200,
            headers: { "Content-Type": file.mimeType },
            body: file.bytes,
          }
        );
      }
      const [, , node, action] = url.pathname.split("/");
      const file = media.get(node ?? "");
      if (method === "GET" && file) {
        return {
          status: 200,
          body: {
            messaging_product: "whatsapp",
            id: node,
            url: `https://lookaside.fbsbx.com/whatsapp_business/attachments/?mid=${node}`,
            mime_type: file.mimeType,
            sha256: createHash("sha256").update(file.bytes).digest("hex"),
            file_size: file.bytes.length,
          },
        };
      }
      if (method !== "POST" || action !== "messages") return undefined;
      if (node !== MADE_UP.META_PHONE_NUMBER_ID) {
        return refused(400, 100, "Unsupported post request", 33);
      }
      const payload = body as Payload;
      if (typeof payload?.to !== "string" || !payload.to) return missing();
      const wrong = fault(payload);
      if (wrong) return wrong;
      const to = waId(payload.to);
      const open = now() - (lastWrote.get(to) ?? -DAY_MS) < DAY_MS;
      const closed = payload.type !== "template" && !open;
      if (closed && !refuseLater) {
        return refused(400, 131047, "Re-engagement message");
      }
      const id = `wamid.${randomBytes(12).toString("hex")}`;
      if (closed) {
        setImmediate(() => {
          fake
            .onStatus?.({ id, to, status: "failed", errorCode: 131047 })
            .catch(() => problem("a status call the program did not take"));
        });
      } else {
        sent.push({
          id,
          to,
          type: payload.type,
          text: payload.text?.body ?? payload.interactive?.body?.text ?? "",
          payload: body as Record<string, unknown>,
        });
      }
      return {
        status: 200,
        body: {
          messaging_product: "whatsapp",
          contacts: [{ input: payload.to, wa_id: to }],
          messages: [{ id }],
        },
      };
    },
  };
  return fake;
}
