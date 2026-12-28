/** A migrated database of its own, for an integration test. */
import { randomBytes } from "node:crypto";
import { createDbClient, type DbBundle } from "@sasha/db/client";
import { inject } from "vitest";
import { createDatabase, databaseUrl, dropDatabase } from "./database.js";

export async function testDatabase(): Promise<
  DbBundle & { drop: () => Promise<void> }
> {
  const { serverUrl, template } = inject("kitDatabase");
  const name = `kit_${randomBytes(6).toString("hex")}`;
  await createDatabase(serverUrl, name, template);
  const bundle = createDbClient(databaseUrl(serverUrl, name));
  return {
    ...bundle,
    async drop() {
      await bundle.sql.end({ timeout: 5 });
      await dropDatabase(serverUrl, name);
    },
  };
}
