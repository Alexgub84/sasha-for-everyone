import { createHmac, timingSafeEqual } from "node:crypto";

const PREFIX = "sha256=";

/**
 * X-Hub-Signature-256 per
 * https://developers.facebook.com/docs/graph-api/webhooks/getting-started#verification-requests
 * — `sha256=` + hex(HMAC-SHA256(app secret, RAW request body bytes)).
 * The digest is over the bytes Meta sent, so the route must hand us the raw
 * buffer (never a re-serialized `JSON.stringify(request.body)`).
 */
function computeMetaSignature(appSecret: string, rawBody: Buffer): string {
  return PREFIX + createHmac("sha256", appSecret).update(rawBody).digest("hex");
}

/**
 * Constant-time check of the header against the expected signature. A missing, duplicated, mis-prefixed, or length-mismatched header is
 * rejected after a dummy compare so timing stays flat.
 */
export function verifyMetaSignature(
  appSecret: string,
  providedHeader: string | string[] | undefined,
  rawBody: Buffer
): boolean {
  return timingSafeStringEqual(
    providedHeader,
    computeMetaSignature(appSecret, rawBody)
  );
}

/**
 * Constant-time equality of a user-supplied value against a server secret.
 * Non-string input (missing header, duplicated header → array)
 * and length mismatches burn a dummy compare before returning false so the
 * timing profile is identical to a wrong-but-same-length guess. Also used for
 * the GET handshake's `hub.verify_token`.
 */
export function timingSafeStringEqual(
  provided: unknown,
  expected: string
): boolean {
  const expectedBuf = Buffer.from(expected, "utf8");
  if (typeof provided !== "string") {
    timingSafeEqual(Buffer.alloc(expectedBuf.length), expectedBuf);
    return false;
  }
  const providedBuf = Buffer.from(provided, "utf8");
  if (providedBuf.length !== expectedBuf.length) {
    // Burn a comparison against a length-matched dummy to keep timing flat
    timingSafeEqual(Buffer.alloc(expectedBuf.length), expectedBuf);
    return false;
  }
  return timingSafeEqual(providedBuf, expectedBuf);
}
