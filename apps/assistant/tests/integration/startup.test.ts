/** A database that is not there, or has no tables, is said plainly. */
import { connect, createServer, type AddressInfo } from "node:net";
import { createDbClient } from "@sasha/db/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createTestDb } from "../../../../packages/db/tests/test-db.js";
import { buildApp } from "../../src/app.js";
import { parseConfig } from "../../src/config.js";
import { ENV, exampleBusiness, stubOutside } from "../helpers/outside-world.js";

beforeEach(() => void stubOutside());
afterEach(() => vi.unstubAllGlobals());

const build = (database: ReturnType<typeof createDbClient>, log: string[]) =>
  buildApp({
    config: parseConfig(ENV),
    business: exampleBusiness("garden-care"),
    database,
    logStream: { write: (line) => void log.push(line) },
  });

it("ends the start when the database was never set up, and says what to run", async () => {
  const database = await createTestDb({ migrate: false });
  try {
    await expect(build(database, [])).rejects.toThrow(
      /database has no tables.*npm run db:migrate.*DATABASE_URL/s
    );
  } finally {
    await database.drop();
  }
});

/** Stands before the real server: refuses every connection until `up`. */
async function door(target: URL) {
  let open = false;
  const server = createServer((client) => {
    if (!open) return void client.destroy();
    const far = connect(Number(target.port || 5432), target.hostname);
    client.pipe(far).pipe(client);
    client.on("error", () => far.destroy());
    far.on("error", () => client.destroy());
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return {
    port: (server.address() as AddressInfo).port,
    up: () => void (open = true),
    close: () => server.close(),
  };
}

it("starts with a database it cannot reach, and is not healthy until it is back", async () => {
  const real = await createTestDb();
  const through = new URL(real.url);
  const gate = await door(new URL(real.url));
  through.host = `127.0.0.1:${gate.port}`;
  const database = createDbClient(through.toString(), {
    connectSeconds: 1,
    querySeconds: 2,
  });
  const log: string[] = [];
  const app = await build(database, log);
  try {
    const down = await app.inject({ method: "GET", url: "/health" });
    expect([down.statusCode, down.json()]).toEqual([503, { ok: false }]);
    const said = log.join("");
    expect(said).toContain("database cannot be reached");
    expect(said).toContain("DATABASE_URL");
    expect(said).not.toContain(through.password);

    gate.up();
    await vi.waitFor(
      async () => {
        const up = await app.inject({ method: "GET", url: "/health" });
        expect([up.statusCode, up.json()]).toEqual([200, { ok: true }]);
      },
      { timeout: 15_000, interval: 200 }
    );
  } finally {
    await app.close();
    await database.sql.end({ timeout: 1 });
    gate.close();
    await real.drop();
  }
}, 30_000);

it("is healthy with its database", async () => {
  const database = await createTestDb();
  const app = await build(database, []);
  const response = await app.inject({ method: "GET", url: "/health" });
  expect(response.statusCode).toBe(200);
  await app.close();
  await database.drop();
});
