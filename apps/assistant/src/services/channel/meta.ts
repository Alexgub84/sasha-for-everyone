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
  /** Template for a message to the team outside the 24 hour window. */
  teamTemplate: string;
  teamTemplateLang: string;
  timeoutMs?: number;
}

/** Graph error codes: free text refused, the 24 hour window is closed. */
const WINDOW_CLOSED = new Set([131047, 131026]);
const TEMPLATE_PARAM_MAX = 1024;
const SEND_TIMEOUT_MS = 15_000;

/** A template parameter may hold no newline, tab or run of 4 spaces. */
export function toTemplateParam(text: string): string {
  const flat = cut(
    text
      .replace(/[\r\n\t]+/g, " ")
      .replace(/ {4,}/g, "   ")
      .trim(),
    TEMPLATE_PARAM_MAX
  );
  // An empty parameter is refused.
  return flat.length > 0 ? flat : "-";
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

    async sendOwnerNotice(chatId, message) {
      const first = await text(chatId, message);
      if (first.result.success || !WINDOW_CLOSED.has(first.code ?? 0)) {
        return first.result;
      }
      return template(chatId, config.teamTemplate, config.teamTemplateLang, [
        message,
      ]);
    },
  };
}
