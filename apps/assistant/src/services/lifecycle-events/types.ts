import type { PinoLike, Lang } from "../../modules/types.js";
import type { AdReferral } from "../../conversation/types.js";
import type { BookedMeeting, SessionMessage } from "../session/types.js";

export type LifecycleEvent =
  | {
      type: "session.created";
      customerPhone: string;
      chatId: string;
      /** WhatsApp profile name of the sender, when the channel supplies one. */
      senderName?: string;
      firstMessage: string;
      lang: Lang;
      /** Set on an event participant's first reply to the welcome. */
      eventDate?: string;
      /**
       * True when the "customer" is an operator testing via /customer on.
       * owner-updates uses it to bypass the self-ping loop guard so the
       * tester receives their own notifications. Set only by the handler
       * from ICustomerModeStore — a real customer can never carry it.
       */
      operatorAsCustomer?: boolean;
    }
  | {
      /**
       * Fires on EVERY inbound customer turn (after routing/language gates),
       * not just the first. Carries the single message text. Auto-lead-capture
       * subscribes to append each customer message to the lead's CRM timeline.
       */
      type: "customer.message";
      customerPhone: string;
      chatId: string;
      text: string;
      lang: Lang;
      /** WhatsApp profile name, when the channel supplies one (mirror). */
      senderName?: string;
      /** The turn arrived while an operator had Sasha paused. */
      botPaused?: boolean;
      /** The turn arrived as a voice note; `text` is the transcript. */
      voice?: boolean;
      /** See session.created — /customer on test conversations only. */
      operatorAsCustomer?: boolean;
      /** Click to WhatsApp ad this message came through. */
      adReferral?: AdReferral;
    }
  | {
      /**
       * Emitted by the incoming-message handler AFTER the customer-facing
       * confirmation has been queued for send whenever the per-turn booking recorder carries a confirmed
       * fact — book_meeting success or update_my_meeting reschedule. Data is
       * deterministic (the recorded fact), never AI-recalled.
       */
      type: "meeting.booked";
      customerPhone: string;
      chatId: string;
      /**
       * Conversation-collected name (book_meeting's customerName), falling
       * back to the WhatsApp display name. Absent when neither is known —
       * subscribers omit the name, never render placeholder filler.
       */
      customerName?: string;
      /** ISO 8601 with explicit timezone offset, from the booked fact. */
      start: string;
      end: string;
      lang: Lang;
      /** See session.created — /customer on test conversations only. */
      operatorAsCustomer?: boolean;
    }
  | {
      /**
       * Every message Sasha sends to a customer, emitted in the handler's
       * settle phase after the send was queued (same ordering discipline as
       * `meeting.booked`). Includes replies the handler sends without an AI
       * turn — trigger welcome, please-type, deflects — so the owner mirror
       * shows the customer's whole view of the conversation.
       */
      type: "assistant.message";
      customerPhone: string;
      chatId: string;
      text: string;
      lang: Lang;
      /** See session.created — /customer on test conversations only. */
      operatorAsCustomer?: boolean;
    }
  | {
      type: "session.ended";
      customerPhone: string;
      chatId: string;
      /** WhatsApp profile name of the sender, when the channel supplies one. */
      senderName?: string;
      /** Session key, so subscribers can correlate the ended conversation. */
      sessionKey: string;
      /**
       * Full persisted transcript at end time (user + assistant turns).
       * Carried in the event so subscribers needn't re-read the store before
       * the session row is deleted. Auto-lead-capture summarizes this.
       */
      transcript: SessionMessage[];
      turnCount: number;
      firstUserMessage: string;
      lastBotReply: string;
      /**
       * The session's persisted booking fact at end time (including a fact
       * recorded this very turn), or null when no booking exists. Carried so
       * the owner-updates end summary renders its פגישה line
       * deterministically — never from AI recall.
       */
      bookedMeeting?: BookedMeeting | null;
      lang: Lang;
      /** See session.created — /customer on test conversations only. */
      operatorAsCustomer?: boolean;
    };

export type LifecycleEventType = LifecycleEvent["type"];

export type LifecycleListener<
  T extends LifecycleEventType = LifecycleEventType,
> = (event: Extract<LifecycleEvent, { type: T }>) => void | Promise<void>;

export interface LifecycleEmitter {
  emit(event: LifecycleEvent): void;
  on<T extends LifecycleEventType>(
    type: T,
    listener: LifecycleListener<T>
  ): void;
  drain(): Promise<void>;
}

export interface LifecycleEmitterOptions {
  log: PinoLike;
}
