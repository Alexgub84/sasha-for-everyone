import type { IncomingMessage } from "../conversation/types.js";
import type { PinoLike } from "../modules/types.js";
import { optOutCommand } from "../services/opt-out.js";
import { safeError } from "../utils/safe-error.js";

export interface InboundCoordinatorOptions {
  /**
   * Runs ONE coalesced customer turn end-to-end (wraps
   * handleIncomingMessage). MUST resolve (or reject) only once the turn is
   * fully settled — the coordinator serializes on this promise, so the next
   * turn for the same chat reads real history including this turn's assistant
   * reply. handleIncomingMessage never throws, but a rejection is still caught
   * defensively so a single failure can't wedge a chat.
   */
  run: (msg: IncomingMessage) => Promise<void>;
  /**
   * Debounce window in ms. Same-chat messages arriving within the window are
   * coalesced into one turn (newline-joined). `0` disables coalescing: each
   * message still runs as its own SERIALIZED turn (never concurrently) — it
   * just doesn't wait to merge with a follow-up.
   */
  debounceMs: number;
  log: PinoLike;
}

export interface IInboundCoordinator {
  /** Buffer an inbound customer message. Returns immediately (always-200). */
  enqueue(msg: IncomingMessage): void;
}

interface ChatState {
  pending: IncomingMessage[];
  timer: ReturnType<typeof setTimeout> | null;
  running: boolean;
}

/**
 * Per-chat inbound coordinator. Two guarantees, one mechanism (keyed by
 * chatId, in-memory, single-process — same scope as the rate limiter):
 *
 *  - Serialization (always on): only one turn runs per chat at a time. A
 *    message arriving while a turn is in-flight buffers and runs as the NEXT
 *    turn — so it can never read history before the prior turn appends its
 *    reply. This kills the concurrent-turn race that produced duplicate
 *    back-to-back replies.
 *  - Coalescing (debounce knob): messages within `debounceMs` join one turn,
 *    so a customer's rapid-fire / WhatsApp-split burst gets one coherent reply.
 *
 * The window is the only lever: 0 → serialize-only, >0 → serialize + coalesce.
 */
export function createInboundCoordinator(
  opts: InboundCoordinatorOptions
): IInboundCoordinator {
  const { run, debounceMs, log } = opts;
  const chats = new Map<string, ChatState>();

  function getState(chatId: string): ChatState {
    let state = chats.get(chatId);
    if (!state) {
      state = { pending: [], timer: null, running: false };
      chats.set(chatId, state);
    }
    return state;
  }

  /** Drop fully-idle chat state so the map doesn't grow without bound. */
  function maybeCleanup(chatId: string, state: ChatState): void {
    if (state.pending.length === 0 && !state.running && state.timer === null) {
      chats.delete(chatId);
    }
  }

  function arm(chatId: string, state: ChatState): void {
    if (state.timer !== null) clearTimeout(state.timer);
    state.timer = setTimeout(() => {
      state.timer = null;
      flush(chatId);
    }, debounceMs);
  }

  function coalesce(drain: IncomingMessage[]): IncomingMessage {
    // The latest message carries the turn's identity (from/chatId/senderName)
    // and timestamp; the texts join as the lines the customer typed this burst.
    const last = drain[drain.length - 1]!;
    // The ad a customer arrived from rides their FIRST message; keep it even
    // when a later message in the burst has none.
    const adReferral = drain.find((m) => m.adReferral)?.adReferral;
    // A slow voice note can join after a later text, so the order says nothing.
    const [settings] = drain
      .flatMap((m) => m.settings ?? [])
      .sort((a, b) => b.version - a.version || b.read - a.read);
    return {
      ...last,
      ...(settings ? { settings } : {}),
      text: drain.map((m) => m.text).join("\n"),
      ids: drain.flatMap((m) => m.ids ?? []),
      ...(adReferral ? { adReferral } : {}),
      ...(drain.some((m) => m.unseenAttachment)
        ? { unseenAttachment: true }
        : {}),
      ...(drain.some((m) => m.recovered) ? { recovered: true } : {}),
    };
  }

  function flush(chatId: string): void {
    const state = chats.get(chatId);
    if (!state) return;
    if (state.running || state.pending.length === 0) {
      maybeCleanup(chatId, state);
      return;
    }
    // window > 0 coalesces the buffered burst into one turn; window <= 0 is
    // serialize-only — one message per turn, no coalescing (each message still
    // runs strictly after the previous turn settles).
    // A wish to stop or start is recognised only as a whole message, so it is
    // never joined to others: it is a turn of its own, in its place.
    const wish = state.pending.findIndex((m) => optOutCommand(m.text) !== null);
    const size =
      debounceMs <= 0 ? 1 : wish < 0 ? state.pending.length : Math.max(wish, 1);
    const drain = state.pending.splice(0, size);
    state.running = true;
    const coalesced = coalesce(drain);
    // Promise.resolve().then(...) so a (theoretical) synchronous throw from
    // run is funnelled into .catch rather than escaping the timer callback.
    void Promise.resolve()
      .then(() => run(coalesced))
      .catch((err: unknown) => {
        log.warn({ error: safeError(err) }, "inbound coordinator run failed");
      })
      .finally(() => {
        state.running = false;
        // Messages that arrived during the turn run as the next turn — re-arm
        // the same window so a trailing burst also coalesces.
        if (state.pending.length > 0) {
          arm(chatId, state);
        } else {
          maybeCleanup(chatId, state);
        }
      });
  }

  return {
    enqueue(msg: IncomingMessage): void {
      const state = getState(msg.chatId);
      state.pending.push(msg);
      // While a turn is in-flight, only buffer — the post-run drain re-arms.
      // (A turn with an armed timer is never cleaned up, so this state object
      // stays the live map entry for the whole in-flight window.)
      if (state.running) return;
      arm(msg.chatId, state);
    },
  };
}
