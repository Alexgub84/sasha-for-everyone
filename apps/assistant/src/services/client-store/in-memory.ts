import {
  pickClientUpdates,
  type ClientRecord,
  type ClientUpsert,
  type IClientStore,
} from "./types.js";

/**
 * In-memory IClientStore for tests and the no-DATABASE_URL dev path. Same
 * partial-update + no-empty-row semantics as the postgres impl, so a test
 * against this store proves the contract the real store must also honor.
 */
export function createInMemoryClientStore(): IClientStore {
  const rows = new Map<string, ClientRecord>();

  return {
    async getByPhone(phone) {
      const row = rows.get(phone);
      return row ? { ...row } : null;
    },

    async upsert(phone, fields: ClientUpsert) {
      const updates = pickClientUpdates(fields);
      if (updates.name === undefined && updates.email === undefined) return;
      const existing = rows.get(phone);
      rows.set(phone, {
        phone,
        name: updates.name ?? existing?.name ?? null,
        email: updates.email ?? existing?.email ?? null,
      });
    },
  };
}
