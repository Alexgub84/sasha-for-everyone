import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema.js";

export type DbClient = ReturnType<typeof drizzle<typeof schema>>;

export interface DbBundle {
  db: DbClient;
  sql: ReturnType<typeof postgres>;
}

const EXAMPLE = "postgresql://name:password@db.example.com:5432/database";

/** Ends a message about an address without one. No part of it is repeated. */
export const NO_USER = `has no user name and password part. A full one looks like ${EXAMPLE}`;

/** Clients whose address had no `@`: their server and port are never printed. */
export const addressHadNoUser = new WeakSet<DbClient>();

/**
 * A full address of one server. Anything else is refused before the driver sees
 * it: a half-read address can put the password where a server name belongs, and
 * server names appear in errors.
 */
function isDatabaseAddress(value: string): boolean {
  // The URL parser accepts spaces and line breaks in most places.
  if (/\s/.test(value)) return false;
  const rest = /^postgres(?:ql)?:\/\/(.+)$/.exec(value)?.[1];
  if (rest === undefined) return false;
  const server = rest.split(/[/?#]/)[0]!;
  // A comma lists several servers. A second @, or one after the server, means
  // the password holds an @, /, ? or # that was not percent encoded.
  if (server.includes(",") || rest.split("@").length > 2) return false;
  if (rest.includes("@") && !server.includes("@")) return false;
  return URL.canParse(value);
}

export interface DbLimits {
  /** How long to wait for a connection. */
  connectSeconds?: number;
  /** How long to wait for one query. Not set: no limit (migrations). */
  querySeconds?: number;
}

const CONNECT_SECONDS = 10;

/**
 * The server's own `statement_timeout` does not help when the server or the
 * line to it is frozen, so the client keeps time too. A connection that was
 * given up on stays busy until the line drops; later queries then time out.
 */
function limitQueries(sql: DbBundle["sql"], seconds: number): void {
  const inTime = <T>(run: Promise<T>): Promise<T> => {
    let timer: NodeJS.Timeout;
    const late = new Promise<never>((_, reject) => {
      timer = setTimeout(
        () =>
          reject(
            Object.assign(new Error("query timeout"), {
              code: "QUERY_TIMEOUT",
            })
          ),
        seconds * 1000
      );
    });
    return Promise.race([run, late]).finally(() => clearTimeout(timer));
  };
  const unsafe = sql.unsafe.bind(sql);
  sql.unsafe = ((...args: Parameters<typeof unsafe>) => {
    const query = unsafe(...args);
    const then = query.then.bind(query);
    // The query itself is kept: the caller still calls `.values()` on it.
    query.then = ((ok, fail) =>
      inTime(
        new Promise<Awaited<typeof query>>((res, rej) => void then(res, rej))
      ).then(ok, fail)) as typeof query.then;
    return query;
  }) as typeof sql.unsafe;
  const begin = sql.begin.bind(sql) as (...a: unknown[]) => Promise<unknown>;
  sql.begin = ((...args: unknown[]) =>
    inTime(begin(...args))) as typeof sql.begin;
}

const invalid = `DATABASE_URL is not a database address. Expected ${EXAMPLE}, with any @ : / ? # in the password percent encoded (@ is %40)`;

/**
 * The address in the value of the DATABASE_URL setting, without the spaces and
 * line breaks a paste leaves around it, or an error. Every refusal that needs
 * no connection is here, so that the settings check and the start say the same.
 * Nothing is contacted. No message here repeats the value: it holds the
 * password.
 */
export function databaseAddress(databaseUrl: string): string {
  const address = databaseUrl.trim();
  if (!address) {
    throw new Error(`DATABASE_URL is not set. Expected ${EXAMPLE}`);
  }
  if (!isDatabaseAddress(address)) {
    throw new Error(
      address.includes("@") ? invalid : `DATABASE_URL ${NO_USER}`
    );
  }
  try {
    // The driver reads the address when it is made and connects only at the
    // first query. It refuses some that look right, such as a bad % code.
    postgres(address);
  } catch {
    // No cause: the parser's error carries the whole address.
    throw new Error(invalid);
  }
  return address;
}

/** Takes the value of the DATABASE_URL setting, refused as above. */
export function createDbClient(
  databaseUrl: string,
  limits: DbLimits = {}
): DbBundle {
  const address = databaseAddress(databaseUrl);
  const hasUser = address.includes("@");

  const sql = postgres(address, {
    // The time columns have no zone and are written as UTC. Without this,
    // the times the database fills in would follow the server's local zone.
    connection: {
      TimeZone: "UTC",
      ...(limits.querySeconds
        ? { statement_timeout: limits.querySeconds * 1000 }
        : {}),
    },
    connect_timeout: limits.connectSeconds ?? CONNECT_SECONDS,
    // The driver's own query for array types has no handler: a connection
    // given up on during it would end the process. No table has an array.
    // Only here: without it `reserve()`, used elsewhere, does not return.
    ...(limits.querySeconds ? { fetch_types: false } : {}),
    // Notices ("already exists, skipping") read like errors in the output.
    onnotice: () => {},
  });
  const db = drizzle(sql, { schema });
  if (limits.querySeconds) limitQueries(sql, limits.querySeconds);
  if (!hasUser) addressHadNoUser.add(db);
  return { db, sql };
}
