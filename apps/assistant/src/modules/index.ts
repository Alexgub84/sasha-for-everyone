import {
  issueLines,
  looksLikeName,
  settingName,
  type BusinessConfig,
} from "@sasha/business-config";
import { sharedSettings } from "../business-config/resolve.js";
import type { AppConfig } from "../config.js";
import { safeError } from "../utils/safe-error.js";
import type { BotModule, ChannelKind, ModuleRuntime, Shared } from "./types.js";
import { coreIdentityModule } from "./core-identity/index.js";
import { personaIdentityModule } from "./persona-identity/index.js";
import { personaRulesModule } from "./persona-rules/index.js";
import { customerMemoryModule } from "./customer-memory/index.js";
import { sessionCloseModule } from "./session-close/index.js";
import { safetyRailsModule } from "./safety-rails/index.js";
import { stopRequestModule } from "./stop-request/index.js";
import { ownerRequestModule } from "./owner-request/index.js";

/** Every module there is. A settings file may switch on only these. */
export const ALL_MODULES: BotModule[] = [
  coreIdentityModule,
  personaIdentityModule,
  personaRulesModule,
  customerMemoryModule as BotModule,
  sessionCloseModule as BotModule,
  safetyRailsModule,
  stopRequestModule as BotModule,
  ownerRequestModule as BotModule,
];

const seen = new Set<string>();
for (const m of ALL_MODULES) {
  if (seen.has(m.id)) throw new Error(`Duplicate module id: ${m.id}`);
  seen.add(m.id);
}

type Business = Pick<BusinessConfig, "enabledModules">;

/** A module and the one whose switch and block it follows: itself, or its lead. */
export interface ModuleEntry {
  module: BotModule;
  lead: BotModule;
}

/** Every module and part of the list, each once. */
export function everyModule(modules: readonly BotModule[]): ModuleEntry[] {
  return modules.flatMap((lead) =>
    [lead, ...(lead.parts ?? [])].map((module) => ({ module, lead }))
  );
}

function blockOf(
  { module, lead }: ModuleEntry,
  business: Business
): Record<string, unknown> | undefined {
  const id = business.enabledModules.has(module.id) ? module.id : lead.id;
  return business.enabledModules.get(id) as Record<string, unknown> | undefined;
}

/** The one switch. */
export function isOn(entry: ModuleEntry, business: Business): boolean {
  const { module, lead } = entry;
  const block = business.enabledModules.get(lead.id) as
    | Record<string, unknown>
    | null
    | undefined;
  const leadOn =
    !!lead.required ||
    (business.enabledModules.has(lead.id) && block?.["enabled"] !== false);
  if (!leadOn || module === lead) return leadOn;
  return !module.setting || block?.[module.setting] !== false;
}

/**
 * The block a module's schema reads. A required module without one gets the
 * business's own fields (core-identity reads its name from there).
 */
export function moduleBlock(
  entry: ModuleEntry,
  business: Business & Partial<BusinessConfig>
): unknown {
  const block = blockOf(entry, business);
  if (block !== undefined) return block;
  if (!entry.lead.required) return {};
  const { id, displayName, defaultLang, brandVoice } = business;
  return { id, displayName, defaultLang, brandVoice };
}

/** The modules and parts that take part in a conversation of this audience. */
export function activeFor(
  modules: readonly BotModule[],
  business: Business,
  audience: ChannelKind
): ModuleEntry[] {
  return everyModule(modules).filter(
    (e) => isOn(e, business) && e.module.channels.includes(audience)
  );
}

function unknownName(
  name: string,
  modules: readonly BotModule[]
): string | null {
  const known = everyModule(modules).map((e) => e.module.id);
  return known.includes(name)
    ? null
    : `modules.${looksLikeName(name) ? name : "(not shown)"}: there is no module of this name. The modules are: ${known.join(", ")}.`;
}

/** A misspelled name would otherwise switch nothing on, in silence. */
export function assertKnownModules(
  names: Iterable<string>,
  modules: readonly BotModule[] = ALL_MODULES
): void {
  for (const name of names) {
    const wrong = unknownName(name, modules);
    if (wrong) throw new Error(wrong);
  }
}

/**
 * For an error from a module's own code at start: its module and its kind. The
 * words can quote a key or a number.
 */
export function couldNotStart(id: string, err: unknown): string {
  return `${id} could not start (${safeError(err).name})`;
}

/** What this package reads of a zod schema to know the fields it takes. */
interface SchemaDef {
  type: string;
  shape?: Record<string, { def: SchemaDef }>;
  catchall?: unknown;
  innerType?: { def: SchemaDef };
  element?: { def: SchemaDef };
}

/** The fields of `value` that the schema would drop, as paths. */
function unread(
  def: SchemaDef,
  value: unknown,
  path: (string | number)[]
): (string | number)[][] {
  if (def.innerType) return unread(def.innerType.def, value, path);
  if (def.element && Array.isArray(value)) {
    return value.flatMap((v, i) => unread(def.element!.def, v, [...path, i]));
  }
  if (!def.shape || def.catchall || !value || typeof value !== "object") {
    return [];
  }
  return Object.entries(value).flatMap(([key, v]) =>
    def.shape![key]
      ? unread(def.shape![key].def, v, [...path, key])
      : [[...path, key]]
  );
}

/**
 * The fields of a module's block that no module reading it knows: they would be
 * accepted and do nothing.
 */
function unknownFields(
  name: string,
  { module, lead }: ModuleEntry,
  all: readonly ModuleEntry[],
  block: unknown
): string[] {
  if (!block || typeof block !== "object") return [];
  const readers = module === lead ? [lead, ...(lead.parts ?? [])] : [module];
  const defs = readers.map(
    (m) => (m.dataSchema as unknown as { def: SchemaDef }).def
  );
  const shape = Object.assign({}, ...defs.map((d) => d.shape));
  const known = new Set([
    "enabled",
    ...readers.flatMap((m) => m.setting ?? []),
  ]);
  const found: string[] = [];
  const rest: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(block)) {
    const owner = all.find((e) => e.module.setting === key);
    if (owner && name !== owner.lead.id && !shape[key]) {
      found.push(
        `modules.${name}.${key}: it is read in the block of ${owner.lead.id}. Example: modules.${owner.lead.id}.${key}: false`
      );
    } else if (!known.has(key)) rest[key] = value;
  }
  // A schema that is not an object cannot be asked for its fields.
  if (defs.every((d) => d.shape)) {
    const unknown = unread({ type: "object", shape }, rest, ["modules", name]);
    for (const path of unknown) {
      found.push(
        `${settingName(path)}: no module reads this setting. Example: remove this line`
      );
    }
  }
  return found;
}

/**
 * Everything wrong with the modules of these settings, one line each, naming
 * settings and fields, never their values. Empty means they can run. When the
 * rest of the settings file is wrong, only the module blocks are given: what
 * needs the rest is then not checked. The blocks are given as written.
 *
 * A module or field nobody knows is one of those lines. With `ignored`, for a
 * document saved by another version of the program, it is named there instead.
 */
export function checkModules(
  config: AppConfig,
  written: Business & Partial<BusinessConfig>,
  modules: readonly BotModule[] = ALL_MODULES,
  ignored?: string[]
): string[] {
  const business = {
    ...written,
    enabledModules: sharedSettings({
      enabledModules: written.enabledModules,
      event: written.event,
    }),
  };
  const whole = business.displayName ? (business as BusinessConfig) : null;
  const all = everyModule(modules);
  const wrong: string[] = [];
  const notBoolean = (id: string, key: string): void => {
    const block = business.enabledModules.get(id) as
      | Record<string, unknown>
      | null
      | undefined;
    if (block?.[key] !== undefined && typeof block[key] !== "boolean") {
      wrong.push(
        `modules.${id}.${key}: must be true or false. Example: ${key}: false`
      );
    }
  };
  const unknown = (line: string): void => {
    if (ignored) ignored.push(line.split(":")[0]!);
    else wrong.push(line);
  };
  for (const name of business.enabledModules.keys()) {
    const entry = all.find((e) => e.module.id === name);
    if (!entry) {
      unknown(unknownName(name, modules)!);
      continue;
    }
    unknownFields(name, entry, all, written.enabledModules.get(name)).forEach(
      unknown
    );
    const block = business.enabledModules.get(name) as
      | Record<string, unknown>
      | null
      | undefined;
    const { module, lead } = entry;
    if (module !== lead && block?.["enabled"] !== undefined) {
      const key = module.setting ?? "enabled";
      unknown(
        `modules.${name}.enabled: a part of ${lead.id} is switched by modules.${lead.id}.${key}`
      );
    } else if (module.required && block?.["enabled"] === false) {
      wrong.push(
        `modules.${name}.enabled: it is always on. Example: remove this line`
      );
    } else notBoolean(name, "enabled");
  }
  for (const { module, lead } of all) {
    if (module.setting) notBoolean(lead.id, module.setting);
  }
  for (const entry of all) {
    if (!isOn(entry, business)) continue;
    const { id, needs, dataSchema } = entry.module;
    for (const other of needs?.modules ?? []) {
      if (!all.some((e) => e.module.id === other && isOn(e, business))) {
        wrong.push(`${id} is on, but it needs ${other}, which is off`);
      }
    }
    try {
      for (const setting of (whole && needs?.missing(config, whole)) || []) {
        wrong.push(`${id} is on, but ${setting} is not set`);
      }
      // A required module without a block reads the business's own fields.
      if (!whole && blockOf(entry, business) === undefined) continue;
      const parsed = dataSchema.safeParse(moduleBlock(entry, business), {
        reportInput: true,
      });
      const issues = (parsed.error?.issues ?? []).map((issue) => ({
        ...issue,
        path: ["modules", entry.lead.id, ...issue.path],
      }));
      wrong.push(...issueLines(issues));
    } catch (err) {
      wrong.push(couldNotStart(id, err));
    }
  }
  return wrong;
}

export interface Started extends ModuleEntry {
  runtime: ModuleRuntime;
}

/**
 * Starts every module whose settings are complete, on or off, and is not in
 * `have`. One that is off cannot stop the start; after the start none can.
 */
export function startModules(
  modules: readonly BotModule[],
  config: AppConfig,
  shared: Shared,
  have: readonly Started[] = [],
  atStart = true
): Started[] {
  const { business } = shared.current();
  return everyModule(modules).flatMap((entry) => {
    const { id, needs, start } = entry.module;
    if (have.some((s) => s.module === entry.module)) return [];
    try {
      if (!start || needs?.missing(config, business).length) return [];
      const runtime = start(shared);
      if (!runtime) throw new Error("start() returned nothing");
      return [{ ...entry, runtime }];
    } catch (err) {
      if (!isOn(entry, business)) {
        shared.log.warn(
          { module: id, error: safeError(err) },
          "module that is off not started"
        );
      } else if (atStart) {
        throw new Error(couldNotStart(id, err));
      } else {
        shared.log.error(
          { module: id, error: safeError(err) },
          "module not started"
        );
      }
      return [];
    }
  });
}

/** The timed work of the modules that are on, each on its own. */
export async function runJobs(
  modules: readonly Started[],
  now: Date,
  shared: Pick<Shared, "current" | "log">
): Promise<void> {
  for (const entry of modules) {
    if (!isOn(entry, shared.current().business)) continue;
    for (const job of entry.runtime.jobs ?? []) {
      try {
        await job.run(now);
      } catch (err) {
        shared.log.error({ job: job.id, error: safeError(err) }, "job failed");
      }
    }
  }
}

export { defineModule } from "./types.js";
export type {
  BotModule,
  BotModuleContext,
  QualityScenario,
  ChannelKind,
  Lang,
  Channel,
  PinoLike,
} from "./types.js";
