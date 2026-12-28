/**
 * How a chat is named in the database and in the team list: the digits of the
 * number, country code first, then `@c.us`.
 */
export function phoneToChatId(phone: string): string {
  return phone.replace(/\D/g, "") + "@c.us";
}

/** The number a message is sent to, from a chat id. */
export function chatIdToPhone(chatId: string): string {
  return chatId.replace(/@.*$/, "").replace(/\D/g, "");
}
