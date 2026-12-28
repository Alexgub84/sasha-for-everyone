/** A database that is there and says nothing. No Postgres needed. */
import { createServer, type Server, type Socket } from "node:net";
import { sql as query } from "drizzle-orm";
import { afterEach, describe, expect, it } from "vitest";
import { createDbClient } from "../src/client.js";
import { guard } from "../src/errors.js";
import { contactSuppressions } from "../src/schema.js";
import { createTestDb } from "./test-db.js";

let server: Server;
const sockets: Socket[] = [];

/** Accepts; `talk` decides what it says. Returns its address. */
async function listen(talk: (socket: Socket) => void): Promise<string> {
  server = createServer((socket) => {
    sockets.push(socket);
    socket.on("error", () => {});
    talk(socket);
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as { port: number };
  return `postgresql://user:pass@127.0.0.1:${port}/db`;
}

afterEach(async () => {
  sockets.splice(0).forEach((s) => s.destroy());
  if (server?.listening) await new Promise((r) => server.close(r));
});

/** A Postgres message: a type letter, a length, a body. */
const message = (type: string, body: number[]) => {
  const out = Buffer.alloc(5 + body.length);
  out.write(type);
  out.writeInt32BE(4 + body.length, 1);
  Buffer.from(body).copy(out, 5);
  return out;
};

const LIMITS = { connectSeconds: 1, querySeconds: 1 };

async function failureOf(url: string): Promise<string> {
  const { db, sql } = createDbClient(url, LIMITS);
  const started = Date.now();
  const text = await guard("ping", () => db.execute(query`select 1`)).then(
    () => "answered",
    (err: Error) => err.message
  );
  expect(Date.now() - started).toBeLessThan(4000);
  await sql.end({ timeout: 0 });
  return text;
}

describe("time limits of the database client", () => {
  it("gives up on a server that accepts and never answers", async () => {
    expect(await failureOf(await listen(() => {}))).toMatch(
      /ping failed \(code (CONNECT|QUERY)_TIMEOUT/
    );
  }, 8000);

  it("gives up on a query the server never answers", async () => {
    // Lets the client in, then says nothing more.
    const url = await listen((socket) =>
      socket.once("data", () =>
        socket.write(
          Buffer.concat([
            message("R", [0, 0, 0, 0]),
            message("Z", [...Buffer.from("I")]),
          ])
        )
      )
    );
    expect(await failureOf(url)).toMatch(/code QUERY_TIMEOUT/);
  }, 8000);
});

it("reads, writes and runs a transaction as usual with the limits on", async () => {
  const own = await createTestDb();
  const { db, sql } = createDbClient(own.url, LIMITS);
  try {
    await db.transaction(async (tx) => {
      await tx.insert(contactSuppressions).values({
        phone: "972500000021",
        reason: "test",
        createdAt: new Date(),
      });
    });
    const rows = await db.select().from(contactSuppressions);
    expect(rows.map((r) => r.phone)).toEqual(["972500000021"]);
    await expect(
      guard("slow", () => db.execute(query`select pg_sleep(3)`))
    ).rejects.toThrow(/QUERY_TIMEOUT|57014/);
  } finally {
    await sql.end({ timeout: 1 });
    await own.drop();
  }
}, 15_000);
