import { defineConfig } from "drizzle-kit";

/** Used by `db:generate` only, which needs no database. */
export default defineConfig({
  schema: "./src/schema.ts",
  out: "./drizzle/migrations",
  dialect: "postgresql",
});
