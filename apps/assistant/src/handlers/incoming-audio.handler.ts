import { render } from "../conversation/instruction.js";
import { TEXTS } from "../conversation/texts.js";
import type { IncomingMessage } from "../conversation/types.js";
import {
  fallbackReply,
  FIXED_MESSAGES,
  inLanguage,
  soleLang,
} from "../messages.js";
import {
  aiSwitchedOn,
  heldByModule,
  inTurnLimitPause,
  send,
  sendFixed,
  type HandlerDeps,
} from "./incoming-message.handler.js";
import { safeError } from "../utils/safe-error.js";

/** Stands in the history for a voice note nobody could hear. */
export const UNHEARD_VOICE = render(TEXTS.unheardVoice, "en");

export type IncomingAudio = Omit<IncomingMessage, "text"> & {
  /** Absent when the download failed. */
  audio?: Uint8Array;
};

/** The language saved for the conversation, if the business speaks it. */
async function savedLanguage(
  message: Omit<IncomingMessage, "text">,
  deps: HandlerDeps
): Promise<string | undefined> {
  try {
    const { detectedLang } = await deps.sessionStore.getOrCreate({
      phoneNumber: message.from,
      chatId: message.chatId,
    });
    const only: readonly string[] | undefined =
      deps.instances["main"]!.business.supportedLangs;
    if (!detectedLang || (only && !only.includes(detectedLang))) return;
    return detectedLang;
  } catch (err) {
    // Only a hint: the note is heard without it.
    deps.log.warn({ error: safeError(err) }, "no language for a voice note");
    return;
  }
}

/**
 * A voice note that can be heard is handed on as if it had been typed. Any
 * other gets a request to write, and no model is called.
 */
export async function handleIncomingAudio(
  { audio, ...message }: IncomingAudio,
  deps: HandlerDeps,
  enqueue: (m: IncomingMessage) => void
): Promise<void> {
  const text =
    audio && deps.transcribe
      ? await deps.transcribe(audio, await savedLanguage(message, deps))
      : null;
  if (text) {
    enqueue({ ...message, text });
    return;
  }
  // Silent as to a text message: switched off, or in the pause below.
  if (!(await aiSwitchedOn(deps))) return;
  const sole = soleLang(deps.instances["main"]!.business);
  try {
    const session = await deps.sessionStore.getOrCreate({
      phoneNumber: message.from,
      chatId: message.chatId,
    });
    const unheard = { ...message, text: "" };
    if (await heldByModule(unheard, session, deps, UNHEARD_VOICE)) return;
    if (await inTurnLimitPause(message.from, session, deps)) return;
    const own = deps.instances["main"]!.business.voicePleaseTypeMessage;
    await sendFixed(
      deps,
      session,
      UNHEARD_VOICE,
      // The business's words are Hebrew and English; ours serve the rest.
      inLanguage(
        { ...FIXED_MESSAGES.voice, ...own },
        sole ?? session.detectedLang,
        deps.instances["main"]!.business
      )
    );
  } catch (err) {
    deps.log.error({ error: safeError(err) }, "voice note not handled");
    await send(
      deps,
      message.chatId,
      fallbackReply(deps.edits, sole, deps.instances["main"]!.business)
    );
  }
}
