/** Once per run: start Postgres and make one migrated database to copy from. */
import { randomBytes } from "node:crypto";
import type { GlobalSetupContext } from "vitest/node";
import {
  createDatabase,
  databaseUrl,
  dropDatabase,
  migrate,
  startDatabaseServer,
} from "./database.js";

declare module "vitest" {
  interface ProvidedContext {
    kitDatabase: { serverUrl: string; template: string };
  }
}

export default async function setup({
  provide,
}: GlobalSetupContext): Promise<() => Promise<void>> {
  const server = await startDatabaseServer();
  const template = `kit_template_${randomBytes(4).toString("hex")}`;
  await createDatabase(server.url, template);
  migrate(databaseUrl(server.url, template));
  provide("kitDatabase", { serverUrl: server.url, template });

  return async () => {
    await dropDatabase(server.url, template);
    await server.stop();
  };
}
