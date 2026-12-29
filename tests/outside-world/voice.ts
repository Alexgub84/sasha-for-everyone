/**
 * Voice to text.
 *
 * Read on 2026-12-26:
 * https://developers.openai.com/api/reference/resources/audio/subresources/transcriptions/methods/create
 *
 * What this fake does not do:
 * - listen to the sound, or check its format or size
 * - srt and vtt answers, streaming
 * - check the key
 */
import { failures, type Service } from "./service.js";

export function voiceFake(problem: (text: string) => void): Service & {
  hears: (words: string) => void;
  failNext: ReturnType<typeof failures>["failNext"];
} {
  const heard: string[] = [];
  const failing = failures();

  return {
    hears: (words) => heard.push(words),
    failNext: failing.failNext,
    takeFailure: failing.take,
    reset() {
      heard.length = 0;
      failing.clear();
    },
    handles: ({ url }) =>
      url.hostname === "api.openai.com" &&
      url.pathname === "/v1/audio/transcriptions",
    error: (kind) => ({
      status: kind === "refusal" ? 400 : 429,
      headers: { "retry-after": "0" },
      body: {
        error: {
          message:
            kind === "refusal" ? "Invalid file format." : "Rate limit reached",
          type: kind === "refusal" ? "invalid_request_error" : "requests",
          param: null,
          code: null,
        },
      },
    }),
    answer({ raw }) {
      const form = raw.toString("latin1");
      const format =
        /name="response_format"\r\n\r\n(\w+)/.exec(form)?.[1] ?? "json";
      const text = heard.shift();
      if (text === undefined) {
        problem("a voice note to transcribe with no scripted words");
        return { status: 400, body: { error: { message: "not scripted" } } };
      }
      if (format === "text") {
        return {
          status: 200,
          headers: { "Content-Type": "text/plain" },
          body: `${text}\n`,
        };
      }
      const timed = {
        task: "transcribe",
        language: "hebrew",
        duration: 1,
        text,
        segments: [
          {
            id: 0,
            seek: 0,
            start: 0,
            end: 1,
            text,
            tokens: [1],
            temperature: 0,
            avg_logprob: 0,
            compression_ratio: 1,
            no_speech_prob: 0,
          },
        ],
      };
      return {
        status: 200,
        body: format === "verbose_json" ? timed : { text },
      };
    },
  };
}
