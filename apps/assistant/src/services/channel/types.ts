export type SendResult =
  | { success: true; messageId: string }
  | { success: false; error: string };

/** A message the person did not ask for: a reminder, a follow-up. */
export interface CustomerNoticeOptions {
  /** A message template approved in the WhatsApp account. */
  templateName: string;
  /** Fills the template's {{1}}, {{2}}, in order. */
  params: string[];
  lang: "he" | "en";
  /** A first contact: free text is not tried. */
  templateOnly?: boolean;
}

export interface IChannelClient {
  /** A direct answer to a message that just arrived. Never throws. */
  sendMessage(chatId: string, message: string): Promise<SendResult>;
  /**
   * Anything a person did not ask for MUST go through here: this is where a
   * request to stop is honoured. Outside WhatsApp's 24 hour window the template
   * is sent instead of the text.
   */
  sendCustomerNotice(
    chatId: string,
    message: string,
    opts: CustomerNoticeOptions
  ): Promise<SendResult>;
  /** A message to the team. Falls back to the team template like a notice. */
  sendOwnerNotice(chatId: string, message: string): Promise<SendResult>;
}
