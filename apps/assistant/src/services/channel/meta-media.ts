import type { PinoLike } from "../../modules/types.js";
import { safeError } from "../../utils/safe-error.js";

export type MediaFetchResult =
  | { ok: true; bytes: Uint8Array; mimeType?: string }
  | { ok: false };

export interface MetaMediaConfig {
  token: string;
  graphVersion: string;
  timeoutMs?: number;
}

/** WhatsApp takes no audio file over 16 MB. */
const MAX_BYTES = 16 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

/**
 * A voice note arrives as an id. Meta answers it with a short-lived address,
 * and both calls carry the token. Never throws.
 */
export function createMetaMediaFetcher(
  config: MetaMediaConfig,
  log: PinoLike
): (mediaId: string) => Promise<MediaFetchResult> {
  const failed = (step: string, status?: number): MediaFetchResult => {
    log.warn({ step, status }, "voice note download failed");
    return { ok: false };
  };

  return async (mediaId) => {
    const init = {
      headers: { Authorization: `Bearer ${config.token}` },
      signal: AbortSignal.timeout(config.timeoutMs ?? TIMEOUT_MS),
    };
    try {
      const lookup = await fetch(
        `https://graph.facebook.com/${config.graphVersion}/${encodeURIComponent(mediaId)}`,
        init
      );
      if (!lookup.ok) return failed("lookup", lookup.status);
      const info = (await lookup.json()) as {
        url?: unknown;
        mime_type?: unknown;
      };
      // The token goes nowhere but over https.
      if (
        typeof info.url !== "string" ||
        !URL.canParse(info.url) ||
        new URL(info.url).protocol !== "https:"
      ) {
        return failed("address");
      }
      const download = await fetch(info.url, init);
      if (!download.ok) return failed("download", download.status);
      const bytes = new Uint8Array(await download.arrayBuffer());
      if (bytes.byteLength > MAX_BYTES) return failed("size");
      return {
        ok: true,
        bytes,
        ...(typeof info.mime_type === "string"
          ? { mimeType: info.mime_type }
          : {}),
      };
    } catch (err) {
      return failed(safeError(err).name);
    }
  };
}
