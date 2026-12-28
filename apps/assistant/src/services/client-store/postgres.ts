import { eq } from "drizzle-orm";
import { clients } from "@sasha/db/schema";
import { createDbClient, type DbClient } from "@sasha/db/client";
import type { PinoLike } from "../../modules/types.js";
import { DatabaseError } from "@sasha/db/errors";
import {
  pickClientUpdates,
  type ClientUpsert,
  type IClientStore,
} from "./types.js";
import { safeError } from "../../utils/safe-error.js";

const noopLog: PinoLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

export interface PostgresClientStoreOptions {
  db: DbClient;
  log?: PinoLike;
}

/**
 * Postgres-backed IClientStore over the shared `@sasha/db` `clients` table.
 * Never throws (recall must not break a customer turn): a read error returns
 * null, a write error is logged and swallowed. The partial-update contract is
 * enforced via `INSERT ... ON CONFLICT DO UPDATE` that sets only the columns
 * carrying a fresh non-empty value.
 */
export function createPostgresClientStore(
  opts: PostgresClientStoreOptions
): IClientStore {
  const { db, log = noopLog } = opts;

  return {
    async getByPhone(phone) {
      try {
        const [row] = await db
          .select()
          .from(clients)
          .where(eq(clients.phone, phone))
          .limit(1);
        if (!row) return null;
        return { phone: row.phone, name: row.name, email: row.email };
      } catch (err) {
        log.warn(
          {
            error: safeError(new DatabaseError("clientStore.getByPhone", err)),
          },
          "client-store getByPhone failed"
        );
        return null;
      }
    },

    async upsert(phone, fields: ClientUpsert) {
      const updates = pickClientUpdates(fields);
      if (updates.name === undefined && updates.email === undefined) return;
      // Only the columns with a fresh value go into the conflict-update set, so
      // a name-only upsert can't blank a previously stored email (and v.v.).
      // (one clock source per compared column): stamp updated_at from the
      // HOST clock on BOTH the insert and the conflict-update, so a later upsert
      // never produces an updated_at EARLIER than the insert under host↔
      // container clock skew (Docker Desktop). The schema default is DB NOW().
      const now = new Date();
      const set: Partial<typeof clients.$inferInsert> = { updatedAt: now };
      if (updates.name !== undefined) set.name = updates.name;
      if (updates.email !== undefined) set.email = updates.email;
      try {
        await db
          .insert(clients)
          .values({
            phone,
            name: updates.name,
            email: updates.email,
            createdAt: now,
            updatedAt: now,
          })
          .onConflictDoUpdate({ target: clients.phone, set });
      } catch (err) {
        log.warn(
          { error: safeError(new DatabaseError("clientStore.upsert", err)) },
          "client-store upsert failed"
        );
      }
    },
  };
}

export interface PostgresClientStoreWithClose extends IClientStore {
  close(): Promise<void>;
}

/**
 * Test-only helper: builds its own DbClient from a URL and owns the
 * connection's lifecycle. Production wiring goes through
 * `createPostgresClientStore({ db })` with the shared boot DbClient.
 */
export function createPostgresClientStoreFromUrl(
  databaseUrl: string
): PostgresClientStoreWithClose {
  const { db, sql } = createDbClient(databaseUrl);
  const store = createPostgresClientStore({ db });
  return {
    ...store,
    async close() {
      await sql.end();
    },
  };
}
