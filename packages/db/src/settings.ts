import { eq } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { settings } from "./schema.js";
import { guard } from "./errors.js";

/**
 * The two on/off switches, kept in the one `settings` row. Every app reads and
 * writes them through here.
 */
export type FeatureSwitches = {
  aiConversationEnabled: boolean;
  metaLeadsAutoReplyEnabled: boolean;
};

export const DEFAULT_FEATURE_SWITCHES: FeatureSwitches = {
  aiConversationEnabled: true,
  metaLeadsAutoReplyEnabled: true,
};

const SWITCH_KEYS = Object.keys(
  DEFAULT_FEATURE_SWITCHES
) as (keyof FeatureSwitches)[];

const ROW_ID = "global";

/** No row returns the defaults. A failure is thrown; callers decide. */
export async function getFeatureSwitches(
  db: DbClient
): Promise<FeatureSwitches> {
  return guard("getFeatureSwitches", async () => {
    const [row] = await db
      .select()
      .from(settings)
      .where(eq(settings.id, ROW_ID));
    if (!row) return { ...DEFAULT_FEATURE_SWITCHES };
    return {
      aiConversationEnabled: row.aiConversationEnabled,
      metaLeadsAutoReplyEnabled: row.metaLeadsAutoReplyEnabled,
    };
  });
}

/**
 * Writes only the keys present. An empty patch writes nothing and creates no
 * row. A non-boolean value throws before any write.
 */
export async function setFeatureSwitches(
  db: DbClient,
  patch: Partial<FeatureSwitches>
): Promise<FeatureSwitches> {
  const values: Partial<FeatureSwitches> = {};
  for (const key of SWITCH_KEYS) {
    const value: unknown = patch[key];
    if (value === undefined) continue;
    if (typeof value !== "boolean") {
      throw new Error(
        `setFeatureSwitches: ${key} must be a boolean, got a ${typeof value}`
      );
    }
    values[key] = value;
  }
  if (Object.keys(values).length === 0) {
    return getFeatureSwitches(db);
  }
  return guard("setFeatureSwitches", async () => {
    const now = new Date(Date.now());
    const [row] = await db
      .insert(settings)
      .values({ id: ROW_ID, ...values })
      .onConflictDoUpdate({
        target: settings.id,
        set: { ...values, updatedAt: now },
      })
      .returning();
    return {
      aiConversationEnabled: row!.aiConversationEnabled,
      metaLeadsAutoReplyEnabled: row!.metaLeadsAutoReplyEnabled,
    };
  });
}
