import type { PinoLike } from "../../modules/types.js";
import { chatIdToPhone } from "./chat-id.js";
import type { IChannelClient, SendResult } from "./types.js";

/**
 * For a trial or a staging copy: only the listed numbers are written to, so no
 * real customer is messaged by accident.
 */
export function withRecipientAllowlist(
  underlying: IChannelClient,
  allowlist: string[],
  log: PinoLike
): IChannelClient {
  const allowed = new Set(allowlist);
  const gate = (
    chatId: string,
    send: () => Promise<SendResult>
  ): Promise<SendResult> => {
    if (allowed.has(chatIdToPhone(chatId))) return send();
    log.warn({ allowlistSize: allowed.size }, "recipient not on the allowlist");
    return Promise.resolve({
      success: false,
      error: "not on the allowed recipients list",
    });
  };
  return {
    sendMessage: (chatId, message) =>
      gate(chatId, () => underlying.sendMessage(chatId, message)),
    sendOwnerNotice: (chatId, message) =>
      gate(chatId, () => underlying.sendOwnerNotice(chatId, message)),
    sendCustomerNotice: (chatId, message, opts) =>
      gate(chatId, () => underlying.sendCustomerNotice(chatId, message, opts)),
  };
}
