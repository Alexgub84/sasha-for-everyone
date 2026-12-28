/**
 * Normalize a WhatsApp phone identifier for comparison.
 *
 * Strips the `@c.us` suffix (case-insensitive), trims whitespace. Returns ""
 * for nullish input. Used by the instance router's owner phone gate so the
 * owner number matches whether the channel hands us a bare number
 * ("972500000001") or a chat id ("972500000001@c.us").
 */
export function normalizePhone(phone?: string): string {
  return (phone ?? "")
    .trim()
    .replace(/@c\.us$/i, "")
    .trim();
}
