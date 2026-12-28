import { desc, lte, max } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { guard } from "./errors.js";
import { businessSettings } from "./schema.js";

/**
 * The saved settings of the business: one row for each version, never changed.
 * The settings in force are those of the highest version.
 */
export type SavedSettings = typeof businessSettings.$inferSelect;

/** A save that was based on a version which is no longer the newest. */
export class SettingsChangedError extends Error {
  constructor(readonly version: number) {
    super(
      `the settings were changed since you read them (version ${version}); read them again`
    );
    this.name = "SettingsChangedError";
  }
}

/** Null while nothing was saved. */
export async function latestSettingsVersion(
  db: DbClient
): Promise<number | null> {
  return guard("latestSettingsVersion", async () => {
    const [row] = await db
      .select({ version: max(businessSettings.version) })
      .from(businessSettings);
    return row?.version ?? null;
  });
}

/** The newest version that is at most `atMost`, or null. */
export async function readSettings(
  db: DbClient,
  atMost: number
): Promise<SavedSettings | null> {
  return guard("readSettings", async () => {
    const [row] = await db
      .select()
      .from(businessSettings)
      .where(lte(businessSettings.version, atMost))
      .orderBy(desc(businessSettings.version))
      .limit(1);
    return row ?? null;
  });
}

/**
 * Saves the settings as the version after `read`, the one the caller read (0
 * when nothing was saved). Refused unless that is still the newest. Returns the
 * new number. The document is not checked here: the caller does that.
 */
export async function saveSettings(
  db: DbClient,
  read: number,
  document: Record<string, unknown>,
  savedBy: string
): Promise<number> {
  const refuse = async (): Promise<never> => {
    throw new SettingsChangedError((await latestSettingsVersion(db)) ?? 0);
  };
  if (read !== ((await latestSettingsVersion(db)) ?? 0)) return refuse();
  // Two saves can both pass that look: the number is the table's key, so only
  // one of them is written.
  const version = read + 1;
  const written = await guard("saveSettings", () =>
    db
      .insert(businessSettings)
      .values({ version, document, savedBy })
      .onConflictDoNothing()
      .returning({ version: businessSettings.version })
  );
  if (written.length === 0) return refuse();
  return version;
}
