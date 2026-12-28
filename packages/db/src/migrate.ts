import { drizzle } from "drizzle-orm/postgres-js";
import { migrate } from "drizzle-orm/postgres-js/migrator";
import postgres from "postgres";
import { addressHadNoUser, NO_USER, type DbClient } from "./client.js";
import { DatabaseError } from "./errors.js";

/**
 * One connection of its own to the same server, so that no pool setting in the
 * address (such as max=1) can leave the lock and the migration waiting for each
 * other.
 */
function ownConnection(db: DbClient): ReturnType<typeof postgres> {
  const { host, port, path, database, user, pass, ssl, connection } =
    db.$client.options;
  return postgres({
    // One server: createDbClient refuses an address that lists several.
    host: host[0]!,
    port: port[0]!,
    ...{ path, database, user, ssl, connection },
    password: pass ?? "",
    max: 1,
    idle_timeout: 0,
    max_lifetime: null,
    connect_timeout: 30,
    onnotice: () => {},
  });
}

/**
 * Create or update the tables. Safe to run again, also at the same time: a
 * second run waits for the first, for at most `lockWaitMs`.
 */
export async function runMigrations(
  db: DbClient,
  migrationsFolder: string,
  lockWaitMs = 60_000
): Promise<void> {
  let own: ReturnType<typeof postgres> | undefined;
  try {
    own = ownConnection(db);
    await own`select set_config('lock_timeout', ${String(lockWaitMs)}, false)`;
    // Held until the connection closes, below.
    await own`select pg_advisory_lock(hashtext('db:migrations'))`;
    await migrate(drizzle(own), { migrationsFolder });
  } catch (err) {
    const { host, port } = db.$client.options;
    const where = addressHadNoUser.has(db)
      ? `from the DATABASE_URL setting, which ${NO_USER},`
      : `at ${host[0]}:${port[0]} (the DATABASE_URL setting)`;
    throw new DatabaseError(`Setting up the database ${where}`, err);
  } finally {
    await own?.end({ timeout: 5 });
  }
}
