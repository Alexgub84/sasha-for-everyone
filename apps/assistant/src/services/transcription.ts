import { experimental_transcribe as transcribe } from "ai";
import type { PinoLike } from "../modules/types.js";
import { safeError } from "../utils/safe-error.js";

export type TranscriptionModel = Parameters<typeof transcribe>[0]["model"];

/**
 * The words of a voice note, or null when there are none to be had. `spoken` is
 * the language of the conversation, when one is known.
 */
export type Transcribe = (
  audio: Uint8Array,
  spoken?: string
) => Promise<string | null>;

/**
 * The conversation languages given as a hint: those the transcription service
 * takes (it refuses a request with another code), without Hebrew and English,
 * which people mix in one conversation.
 */
const HINTABLE = new Set(["ar", "ru", "zh", "ro", "tl", "th"]);

const TIMEOUT_MS = 60_000;

export function createTranscription(args: {
  model: TranscriptionModel;
  log: PinoLike;
  /**
   * Two letter language code that helps the model, for example "he". Used when
   * the conversation has no language of its own.
   */
  languageHint?: string;
  timeoutMs?: number;
}): Transcribe {
  const { model, log, languageHint, timeoutMs = TIMEOUT_MS } = args;
  return async (audio, spoken) => {
    const language = spoken && HINTABLE.has(spoken) ? spoken : languageHint;
    try {
      const { text } = await transcribe({
        model,
        audio,
        maxRetries: 4,
        abortSignal: AbortSignal.timeout(timeoutMs),
        ...(language ? { providerOptions: { openai: { language } } } : {}),
      });
      return text.trim() || null;
    } catch (err) {
      // The provider's message can quote what was said.
      log.warn({ error: safeError(err) }, "transcription failed");
      return null;
    }
  };
}
