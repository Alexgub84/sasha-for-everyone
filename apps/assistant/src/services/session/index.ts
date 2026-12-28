import type { DbClient } from "@sasha/db/client";
import { createInMemorySessionStore } from "./in-memory.js";
import { createPostgresSessionStore } from "./postgres.js";
import type { ISessionStore } from "./types.js";

export interface SessionSettings {
  SESSION_IDLE_TTL_MINUTES: number;
  SESSION_STORE_PROVIDER: "in_memory" | "postgres";
}

export function createSessionStore(
  config: SessionSettings,
  dbClient?: DbClient
): ISessionStore {
  const idleTtlMinutes = config.SESSION_IDLE_TTL_MINUTES;
  if (config.SESSION_STORE_PROVIDER === "postgres") {
    if (!dbClient) {
      throw new Error(
        "createSessionStore requires a shared DbClient when SESSION_STORE_PROVIDER=postgres"
      );
    }
    return createPostgresSessionStore({ db: dbClient, idleTtlMinutes });
  }
  return createInMemorySessionStore({ idleTtlMinutes });
}
