import type { BusinessConfig } from "@sasha/business-config";
import type { Edits } from "./instruction.js";

export type Lang =
  | "en"
  | "he"
  | "ar"
  | "ru"
  | "ti"
  | "am"
  | "tl"
  | "th"
  | "ro"
  | "zh";
export type Channel =
  | { type: "whatsapp_dm" }
  | { type: "whatsapp_group"; groupId: string };

/** The ad a person came through, when the channel says so. */
export interface AdReferral {
  adId: string;
  sourceType: string;
  ctwaClid?: string;
  headline?: string;
  /** The id of the message the referral rode on. */
  messageId: string;
}

/**
 * What one message is answered under: the settings of one saved version and the
 * business's own texts as they were read.
 */
export interface Settings {
  version: number;
  business: BusinessConfig;
  edits: Edits;
  /** Higher for texts read later: they change without a new version. */
  read: number;
}

/** One message from a person, after the channel has read it. */
export interface IncomingMessage {
  from: string;
  chatId: string;
  /** Profile name of the sender, when the channel supplies one. */
  senderName?: string;
  text: string;
  /** Milliseconds since the epoch. */
  timestamp: number;
  /** Set when the sender answered one specific message by quoting it. */
  quotedMessageId?: string;
  adReferral?: AdReferral;
  /** The WhatsApp ids this turn answers; marked as answered after it. */
  ids?: string[];
  /** The words came under a picture or a file, which cannot be seen. */
  unseenAttachment?: boolean;
  /** Taken up again at a start, after the program stopped. */
  recovered?: boolean;
  /**
   * Read once, when the message arrived: it is answered under these to its end.
   * Absent when none could be read.
   */
  settings?: Settings;
}

export interface ConversationMessage {
  role: "user" | "assistant";
  content: string;
}
