/**
 * The settings of the business, kept in the database. The settings file fills an
 * empty database once; after that only what is saved counts. Keys stay in the
 * environment.
 */
import {
  BusinessConfigError,
  settingName,
  type BusinessConfig,
} from "@sasha/business-config";
import {
  latestSettingsVersion,
  readSettings,
  saveSettings,
  SettingsChangedError,
} from "@sasha/db/business-settings";
import type { DbClient } from "@sasha/db/client";
import { DatabaseError } from "@sasha/db/errors";
import { databaseState } from "@sasha/db/state";
import { fieldOf, loadSnapshot, snapshotOf } from "../check-start.js";
import type { AppConfig } from "../config.js";
import { createEditReader, type EditsRead } from "../conversation/edits.js";
import type { Settings } from "../conversation/types.js";
import { everyModule, isOn } from "../modules/index.js";
import type { BotModule, PinoLike } from "../modules/types.js";
import { safeError } from "../utils/safe-error.js";

export const NO_TABLES =
  "The database has no tables, or not the newest ones. Run `npm run db:migrate` with the same DATABASE_URL, then start again.";

export class NotMigratedError extends Error {
  constructor() {
    super(NO_TABLES);
  }
}

/** What fills an empty database. A function is called only then. */
export type Seed = BusinessConfig | (() => BusinessConfig);

export interface SettingsStore {
  /**
   * Looks for a newer saved version and returns the settings in force, or null
   * while none could be read. Throws only when there are none to be had: what is
   * saved, or the file that should fill the database, is not valid.
   */
  refresh(): Promise<Settings | null>;
  /** The settings and texts read last, without asking the database. */
  peek(): Settings | null;
  /** The newest version is not valid and a start took an earlier one. */
  onOlderVersion(): boolean;
}

export function createSettingsStore(args: {
  db: DbClient;
  config: AppConfig;
  modules: readonly BotModule[];
  seed: Seed;
  log: PinoLike;
  /** Told of every new set of settings, before it is used for a message. */
  changed(business: BusinessConfig): void;
}): SettingsStore {
  const { db, config, modules, seed, log, changed } = args;
  let current: Pick<Settings, "version" | "business"> | null = null;
  const edits = createEditReader(db, modules, log);
  /** The newest version looked at: each is judged once. */
  let seen = 0;
  let older = false;
  let loading: Promise<void> | undefined;

  const once = (run: () => Promise<void>): Promise<void> =>
    (loading ??= run().finally(() => (loading = undefined)));

  function adopt(business: BusinessConfig, version: number): void {
    changed(business);
    current = { version, business };
    seen = version;
  }

  async function fill(): Promise<void> {
    const file = typeof seed === "function" ? seed() : seed;
    const business = snapshotOf(file, config, modules);
    try {
      adopt(business, await saveSettings(db, 0, file.document, "first start"));
    } catch (err) {
      // Another start filled it meanwhile: what it saved counts.
      if (!(err instanceof SettingsChangedError)) throw err;
      await load(err.version);
    }
  }

  /** A saved document can be any JSON value, `null` too. */
  const modulesOn = (document: unknown): string[] => {
    const saved = (document as { modules?: unknown } | null)?.modules;
    const business = { enabledModules: new Map(Object.entries(saved ?? {})) };
    return everyModule(modules)
      .filter((entry) => isOn(entry, business))
      .map((entry) => entry.module.id);
  };

  /** Takes version `latest`, or at a start the newest valid one before it. */
  async function load(latest: number): Promise<void> {
    let rejected:
      | { version: number; fields: string[]; on: string[] }
      | undefined;
    for (let version = latest; ; ) {
      const row = await readSettings(db, version);
      if (!row) break;
      const ignored: string[] = [];
      let business: BusinessConfig;
      try {
        business = loadSnapshot(row.document, config, modules, ignored);
      } catch (err) {
        if (!(err instanceof BusinessConfigError)) throw err;
        const fields = err.faults.map(fieldOf);
        if (current) {
          log.error(
            { version: row.version, fields },
            "the newest saved settings are not valid: the earlier ones stay in force"
          );
          seen = latest;
          return;
        }
        rejected ??= {
          version: row.version,
          fields,
          on: modulesOn(row.document),
        };
        version = row.version - 1;
        continue;
      }
      if (rejected) {
        const inUse = modulesOn(row.document);
        const { on, ...newest } = rejected;
        log.error(
          {
            ...newest,
            using: row.version,
            modulesOnOnlyInUse: inUse.filter((id) => !on.includes(id)),
            modulesOnOnlyInNewest: on.filter((id) => !inUse.includes(id)),
          },
          "the newest saved settings are not valid: using an earlier version"
        );
      } else if (!current) {
        log.info(
          { version: row.version },
          "settings are read from the database; the settings file is not read"
        );
      }
      if (ignored.length > 0) {
        log.warn(
          { version: row.version, fields: ignored },
          "saved settings have fields this version does not know: ignored"
        );
      }
      older = !!rejected;
      adopt(business, latest);
      return;
    }
    throw new BusinessConfigError(
      `No saved version of the settings is valid. Wrong in the newest: ${rejected?.fields.join(", ")}. Correct the settings file, then run: npm run settings:replace -- --confirm`,
      rejected?.fields ?? []
    );
  }

  const snapshot = (texts: EditsRead): Settings | null =>
    current && { ...current, ...texts };

  return {
    async refresh() {
      let texts: EditsRead | undefined;
      try {
        const latest = await latestSettingsVersion(db);
        if (latest === null) {
          if (!current) await once(fill);
        } else {
          while (latest > seen) await once(() => load(latest));
        }
        if (current) texts = await edits.read();
      } catch (err) {
        if (!(err instanceof DatabaseError)) throw err;
        log.warn({ error: safeError(err) }, "settings not read");
      }
      return snapshot(texts ?? edits.last());
    },
    peek: () => snapshot(edits.last()),
    onOlderVersion: () => older,
  };
}

/**
 * Saves settings as the version after `read`, the one the caller read. Refused
 * when they are not valid, or were changed since.
 */
export async function saveBusinessSettings(
  db: DbClient,
  config: AppConfig,
  modules: readonly BotModule[],
  read: number,
  document: Record<string, unknown>,
  savedBy: string
): Promise<number> {
  loadSnapshot(document, config, modules);
  return saveSettings(db, read, document, savedBy);
}

const isObject = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object";

/** The settings that differ, as paths. Never their values. */
function differences(
  saved: unknown,
  file: unknown,
  path: (string | number)[] = []
): string[] {
  if (
    !isObject(saved) ||
    !isObject(file) ||
    Array.isArray(saved) !== Array.isArray(file)
  ) {
    return saved === file ? [] : [settingName(path)];
  }
  const keys = new Set([...Object.keys(saved), ...Object.keys(file)]);
  return [...keys].flatMap((key) =>
    differences(saved[key], file[key], [
      ...path,
      Array.isArray(file) ? Number(key) : key,
    ])
  );
}

/** `npm run settings:replace`: the saved settings become those of the file. */
export async function replaceSettings(args: {
  db: DbClient;
  config: AppConfig;
  modules?: readonly BotModule[];
  business: BusinessConfig;
  confirm: boolean;
  print(line: string): void;
}): Promise<void> {
  const { db, config, modules, business, confirm, print } = args;
  const { document } = business;
  loadSnapshot(document, config, modules);
  if ((await databaseState(db)).state === "empty") throw new NotMigratedError();
  const version = await latestSettingsVersion(db);
  const saved = version === null ? null : await readSettings(db, version);
  const changed = differences(saved?.document ?? {}, document);
  if (changed.length === 0) {
    print("Nothing differs from the saved settings. Nothing was written.");
    return;
  }
  print("These settings differ between the file and the database:");
  for (const path of changed) print(`- ${path}`);
  if (!confirm) {
    print(
      "Nothing was written. To replace the saved settings with the file: npm run settings:replace -- --confirm"
    );
    return;
  }
  const written = await saveSettings(
    db,
    version ?? 0,
    document,
    "settings:replace"
  );
  print(`Saved as version ${written}.`);
}
