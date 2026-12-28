import { isSuppressed } from "@sasha/db/contact-suppressions";
import type { DbClient } from "@sasha/db/client";
import type { PinoLike } from "../../modules/types.js";
import { chatIdToPhone } from "./chat-id.js";
import type { IChannelClient } from "./types.js";
import { safeError } from "../../utils/safe-error.js";

/**
 * Holds back every unasked message to a person who asked to stop. It sits on
 * the send path, so no sender can forget to ask. Answers and messages to the
 * team pass. When the list cannot be read, nothing unasked is sent.
 */
export function withOptOut(
  underlying: IChannelClient,
  db: DbClient,
  log: PinoLike
): IChannelClient {
  return {
    ...underlying,
    async sendCustomerNotice(chatId, message, opts) {
      try {
        if (await isSuppressed(db, chatIdToPhone(chatId))) {
          log.info({}, "unasked message held: the person asked to stop");
          return { success: false, error: "opted out" };
        }
      } catch (err) {
        log.error(
          { error: safeError(err) },
          "unasked message held: the stop list cannot be read"
        );
        return { success: false, error: "stop list unreadable" };
      }
      return underlying.sendCustomerNotice(chatId, message, opts);
    },
  };
}
