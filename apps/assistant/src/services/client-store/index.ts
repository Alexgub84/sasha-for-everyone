import type { DbClient } from "@sasha/db/client";
import type { PinoLike } from "../../modules/types.js";
import type { IClientStore } from "./types.js";
import { createPostgresClientStore } from "./postgres.js";
import { createInMemoryClientStore } from "./in-memory.js";

export type { IClientStore, ClientRecord, ClientUpsert } from "./types.js";

/**
 * Build the client-memory store: Postgres-backed when a `db` handle is present,
 * otherwise in-memory. No prod block on the in-memory variant — without a DB
 * the bot still recalls within a process lifetime, it just won't survive a
 * restart (same stance as the in-memory session store / customer-mode store).
 */
export function buildClientStore(
  db: DbClient | undefined,
  log: PinoLike
): IClientStore {
  if (db) return createPostgresClientStore({ db, log });
  return createInMemoryClientStore();
}
