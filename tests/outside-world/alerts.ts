/**
 * Alerts to the owner of the system, by a Telegram bot: sendMessage only.
 *
 * Read on 2026-12-26:
 * https://core.telegram.org/bots/api
 *
 * What this fake does not do:
 * - formatting modes, buttons, any method but sendMessage
 * - Telegram's own rate limits: a test asks for one
 */
import { MADE_UP } from "./made-up.js";
import { failures, type Answer, type Service } from "./service.js";

const refused = (
  status: number,
  description: string,
  parameters?: object
): Answer => ({
  status,
  body: {
    ok: false,
    error_code: status,
    description,
    ...(parameters ? { parameters } : {}),
  },
});

export function alertsFake(): Service & {
  sent: () => string[];
  failNext: ReturnType<typeof failures>["failNext"];
} {
  const sent: string[] = [];
  const failing = failures();

  return {
    sent: () => [...sent],
    failNext: failing.failNext,
    takeFailure: failing.take,
    reset() {
      sent.length = 0;
      failing.clear();
    },
    handles: ({ url }) =>
      url.hostname === "api.telegram.org" &&
      /^\/bot[^/]+\/sendMessage$/.test(url.pathname),
    error: (kind) =>
      kind === "refusal"
        ? refused(403, "Forbidden: bot was blocked by the user")
        : refused(429, "Too Many Requests: retry after 1", { retry_after: 1 }),
    answer({ url, body }) {
      if (url.pathname !== `/bot${MADE_UP.TELEGRAM_BOT_TOKEN}/sendMessage`) {
        return refused(401, "Unauthorized");
      }
      const { chat_id, text } = body as { chat_id: string; text?: string };
      if (String(chat_id) !== MADE_UP.TELEGRAM_CHAT_ID) {
        return refused(400, "Bad Request: chat not found");
      }
      if (!text) return refused(400, "Bad Request: message text is empty");
      if (text.length > 4096) {
        return refused(400, "Bad Request: message is too long");
      }
      sent.push(text);
      return {
        status: 200,
        body: {
          ok: true,
          result: { message_id: sent.length, chat: { id: chat_id }, text },
        },
      };
    },
  };
}
