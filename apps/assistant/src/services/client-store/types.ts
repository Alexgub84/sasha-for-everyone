/**
 * Persistent per-customer contact memory, keyed by the customer's WhatsApp
 * phone (bare normalized international form — pass `normalizePhone(msg.from)`).
 * Lets the bot greet a returning visitor by name and pre-fill bookings instead
 * of re-asking, because the `clients` row survives idle-TTL completion and
 * `end_conversation` (which roll the session into a fresh, empty episode).
 *
 * Backed by the shared `@sasha/db` `clients` table (real impl) or an in-memory
 * map (tests). No method throws — a DB error is swallowed/logged so a failed
 * recall never breaks the customer turn (same stance as the session store).
 */
export interface ClientRecord {
  phone: string;
  name: string | null;
  email: string | null;
}

/** Fields the bot has freshly learned this turn. Either may be omitted. */
export interface ClientUpsert {
  name?: string;
  email?: string;
}

export interface IClientStore {
  getByPhone(phone: string): Promise<ClientRecord | null>;
  /**
   * Insert or update the client's contact memory. ONLY fields with a non-empty
   * (post-trim) value overwrite an existing column, so a partial update (name
   * only) never wipes a known email and vice-versa. A call with nothing
   * meaningful to write is a no-op (no empty row is created). Never throws.
   */
  upsert(phone: string, fields: ClientUpsert): Promise<void>;
}

/**
 * Trim the upsert fields and drop empty/whitespace-only values, so the store
 * only ever writes meaningful data and a blank value can't clobber a known
 * field. Shared by every IClientStore implementation. Returns `{}` when there
 * is nothing to persist.
 */
export function pickClientUpdates(fields: ClientUpsert): {
  name?: string;
  email?: string;
} {
  const out: { name?: string; email?: string } = {};
  const name = fields.name?.trim();
  const email = fields.email?.trim();
  if (name) out.name = name;
  if (email) out.email = email;
  return out;
}
