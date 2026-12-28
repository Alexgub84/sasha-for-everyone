/**
 * The rules of the settings. `checkStart` is everything that would stop the
 * start and can be known without contacting anything: the environment, the
 * settings file and the modules, all at once. The start, `npm run
 * check:settings`, a save and a load from the database use the same rules.
 */
import {
  BusinessConfigError,
  loadBusinessConfig,
  parseBusinessConfig,
  type BusinessConfig,
} from "@sasha/business-config";
import { databaseAddress } from "@sasha/db/client";
import { sharedSettings } from "./business-config/resolve.js";
import { readConfig, type AppConfig } from "./config.js";
import { ALL_MODULES, checkModules, everyModule } from "./modules/index.js";
import type { BotModule } from "./modules/types.js";

export type StartCheck =
  | { ok: true; config: AppConfig; business: BusinessConfig }
  | { ok: false; faults: string[] };

/** The setting a line of faults is about. */
export const fieldOf = (line: string): string => line.split(":")[0]!;

/** The environment's own faults, which stand before anything else is read. */
export function checkEnvironment(env: NodeJS.ProcessEnv): {
  config: AppConfig;
  faults: string[];
} {
  const { config, faults } = readConfig(env);
  if (config.DATABASE_URL) {
    try {
      databaseAddress(config.DATABASE_URL);
    } catch (err) {
      const said = (err as Error).message;
      faults.push(said.replace(/^DATABASE_URL /, "DATABASE_URL: "));
    }
  }
  return { config, faults };
}

/** Every fault of the settings `load` gives, and of their modules. */
function judge(
  load: () => BusinessConfig,
  config: AppConfig,
  modules: readonly BotModule[],
  ignored?: string[]
): { business?: BusinessConfig; faults: string[] } {
  const faults: string[] = [];
  let business: BusinessConfig | undefined;
  let written: Record<string, unknown> | undefined;
  try {
    business = load();
  } catch (err) {
    if (!(err instanceof BusinessConfigError)) throw err;
    faults.push(...err.faults);
    written = err.modules;
  }
  const blocks = business ?? {
    enabledModules: new Map(Object.entries(written ?? {})),
  };
  // One line for one field: a module may check what the file's own check did.
  const named = new Set(faults.map(fieldOf));
  faults.push(
    ...checkModules(config, blocks, modules, ignored).filter(
      (line) => !named.has(fieldOf(line))
    )
  );
  return { ...(business ? { business } : {}), faults };
}

/**
 * The settings as the assistant uses them, or a `BusinessConfigError` with
 * every fault. With `ignored`, what nobody knows is left out and named there.
 */
export function snapshotOf(
  given: BusinessConfig | (() => BusinessConfig),
  config: AppConfig,
  modules: readonly BotModule[] = ALL_MODULES,
  ignored?: string[]
): BusinessConfig {
  const load = typeof given === "function" ? given : () => given;
  const { business, faults } = judge(load, config, modules, ignored);
  if (!business || faults.length > 0) {
    throw new BusinessConfigError(faults.join("\n"), faults);
  }
  const known = new Set(everyModule(modules).map((e) => e.module.id));
  return {
    ...business,
    enabledModules: new Map(
      [...sharedSettings(business)].filter(([name]) => known.has(name))
    ),
  };
}

/** `snapshotOf` a document, as it is saved in the database. */
export function loadSnapshot(
  document: Record<string, unknown>,
  config: AppConfig,
  modules?: readonly BotModule[],
  ignored?: string[]
): BusinessConfig {
  return snapshotOf(
    () =>
      parseBusinessConfig(JSON.stringify(document), "the database", ignored),
    config,
    modules,
    ignored
  );
}

export function checkStart(env: NodeJS.ProcessEnv): StartCheck {
  const { config, faults } = checkEnvironment(env);
  const file = judge(
    () =>
      loadBusinessConfig({
        b64: config.BUSINESS_CONFIG_B64,
        path: config.BUSINESS_CONFIG_PATH,
      }),
    config,
    ALL_MODULES
  );
  const { business } = file;
  faults.push(...file.faults);

  return business && faults.length === 0
    ? { ok: true, config, business }
    : { ok: false, faults };
}
