import { cut } from "../../utils/cut.js";
import type { PinoLike } from "../../modules/types.js";
import { chatIdToPhone } from "./chat-id.js";
import type { IChannelClient, SendResult } from "./types.js";
import { safeError } from "../../utils/safe-error.js";

export interface MetaConfig {
  /** System user token. */
  token: string;
  phoneNumberId: string;
  /** Graph API version, for example "v25.0". */
  graphVersion: string;
  /** Template of every notice to the team. */
  teamTemplate: string;
  teamTemplateLang: string;
  timeoutMs?: number;
}

/** Graph error codes: free text refused, the 24 hour window is closed. */
const WINDOW_CLOSED = new Set([131047, 131026]);
const TEMPLATE_PARAM_MAX = 1024;
/**
 * One part of an owner notice. Meta may count the template's own words in its
 * 1024: 200 are left for them (docs/assistant.md), and 24 to spare.
 */
const OWNER_PART_MAX = TEMPLATE_PARAM_MAX - 200 - 24;
const SEND_TIMEOUT_MS = 15_000;

/** A template parameter may hold no newline, tab or run of 4 spaces. */
const flatten = (text: string): string =>
  text
    .replace(/[\r\n\t]+/g, " ")
    .replace(/ {4,}/g, "   ")
    .trim();

export function toTemplateParam(text: string): string {
  const flat = cut(flatten(text), TEMPLATE_PARAM_MAX);
  // An empty parameter is refused.
  return flat.length > 0 ? flat : "-";
}

/**
 * The lines of a text in as few parameters as hold them, no line split between
 * two. A line too long for one part is cut.
 */
function toParts(text: string): string[] {
  const parts: string[] = [];
  let part = "";
  for (const line of text.split("\n")) {
    const joined = part ? `${part}\n${line}` : line;
    if (part && flatten(joined).length > OWNER_PART_MAX) {
      parts.push(part);
      part = line;
    } else {
      part = joined;
    }
  }
  return [...parts, part].map((p) => cut(flatten(p), OWNER_PART_MAX));
}

/**
 * WhatsApp Cloud API. No log or error here holds the number or a word of the
 * message: Meta's error text can quote both, so only its codes are kept.
 */
export function createMetaWhatsAppClient(
  config: MetaConfig,
  log: PinoLike
): IChannelClient {
  const url = `https://graph.facebook.com/${config.graphVersion}/${config.phoneNumberId}/messages`;

  async function post(
    chatId: string,
    payload: Record<string, unknown>
  ): Promise<{ result: SendResult; code?: number }> {
    try {
      const response = await fetch(url, {
        method: "POST",
        headers: {
          Authorization: `Bearer ${config.token}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: chatIdToPhone(chatId),
          ...payload,
        }),
        signal: AbortSignal.timeout(config.timeoutMs ?? SEND_TIMEOUT_MS),
      });
      const body = (await response.json().catch(() => undefined)) as
        | { error?: { code?: unknown }; messages?: { id?: unknown }[] }
        | undefined;
      if (!response.ok) {
        const code =
          typeof body?.error?.code === "number" ? body.error.code : undefined;
        log.warn(
          { status: response.status, code, type: payload["type"] },
          "meta send failed"
        );
        const error = `Meta ${response.status} code=${code ?? "?"}`;
        return { result: { success: false, error }, code };
      }
      const id = body?.messages?.[0]?.id;
      const messageId = typeof id === "string" ? id : "unknown";
      return { result: { success: true, messageId } };
    } catch (err) {
      const reason = safeError(err).name;
      log.warn({ reason, type: payload["type"] }, "meta send failed");
      return {
        result: { success: false, error: `Meta not reached: ${reason}` },
      };
    }
  }

  const text = (chatId: string, body: string) =>
    post(chatId, { type: "text", text: { body, preview_url: false } });

  async function template(
    chatId: string,
    name: string,
    lang: string,
    params: string[]
  ): Promise<SendResult> {
    const components = params.length
      ? [
          {
            type: "body",
            parameters: params.map((p) => ({
              type: "text",
              text: toTemplateParam(p),
            })),
          },
        ]
      : undefined;
    const { result } = await post(chatId, {
      type: "template",
      template: {
        name,
        language: { code: lang },
        ...(components ? { components } : {}),
      },
    });
    return result;
  }

  return {
    async sendMessage(chatId, message) {
      return (await text(chatId, message)).result;
    },

    async sendCustomerNotice(chatId, message, opts) {
      if (!opts.templateOnly) {
        const first = await text(chatId, message);
        if (first.result.success || !WINDOW_CLOSED.has(first.code ?? 0)) {
          return first.result;
        }
      }
      const lang = opts.lang === "he" ? "he" : "en_US";
      return template(chatId, opts.templateName, lang, opts.params);
    },

    // Never free text: outside the 24 hour window Meta may accept it and report
    // the failure only later, when the notice is already counted as told.
    async sendOwnerNotice(chatId, message) {
      // Read once, so that every part goes by the same template.
      const name = config.teamTemplate;
      const lang = config.teamTemplateLang;
      let result: SendResult = { success: false, error: "nothing to send" };
      for (const part of toParts(message)) {
        result = await template(chatId, name, lang, [part]);
        if (!result.success) break;
      }
      return result;
    },
  };
}
