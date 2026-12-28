import type { TeamDirectory } from "@sasha/business-config";
import type {
  BotModule,
  BotModuleContext,
  ChannelKind,
  PinoLike,
} from "../modules/types.js";
import { activeFor, moduleBlock } from "../modules/index.js";
import type { ResolvedBusinessConfig } from "../business-config/types.js";
import type { Edits } from "./instruction.js";
import type { Lang, Channel } from "./types.js";

export type ResolvedModuleServices = Record<string, Record<string, unknown>>;

export interface ResolveModulesArgs {
  business: ResolvedBusinessConfig;
  /** Who works in the business. */
  team: TeamDirectory;
  lang: Lang;
  channel: Channel;
  modules: BotModule[];
  /** The business's own texts in force. */
  edits?: Edits;
  /** Unset reads as a customer. */
  audience?: ChannelKind;
  services?: ResolvedModuleServices;
  feBaseUrl?: string;
  log?: PinoLike;
  now?: Date;
  userPhone?: string;
}

export interface ResolvedModule {
  module: BotModule;
  ctx: BotModuleContext<unknown, Record<string, unknown>>;
}

const noopLog: PinoLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

/** The one setting of the assistant's gender is in persona-identity. */
export function assistantGender(
  business: ResolvedBusinessConfig
): "feminine" | "masculine" {
  const persona = business.enabledModules.get("persona-identity");
  return (persona as { selfGender?: unknown } | undefined)?.selfGender ===
    "masculine"
    ? "masculine"
    : "feminine";
}

/**
 * Shared module resolution for every per-turn prompt surface (system prompt,
 * turn context): active modules (required or enabled), their parsed data and
 * a `BotModuleContext`, sorted by `promptOrder`. One implementation so the
 * surfaces can never disagree about which modules are live for a turn.
 */
export function resolveModuleContexts(
  args: ResolveModulesArgs
): ResolvedModule[] {
  const {
    business,
    team,
    lang,
    channel,
    modules,
    services = {},
    feBaseUrl,
    log = noopLog,
    edits,
    now,
    userPhone,
    audience = "customer",
  } = args;

  const resolved = activeFor(modules, business, audience).map((entry) => {
    const { module: m, lead } = entry;
    const raw = moduleBlock(entry, business);
    const data = m.dataSchema.parse(raw);
    const ctx: BotModuleContext<unknown, Record<string, unknown>> = {
      data,
      ...(edits ? { edits } : {}),
      services: { ...services[lead.id], ...services[m.id] },
      lang,
      channel,
      audience,
      feBaseUrl,
      log,
      team,
      selfGender: assistantGender(business),
      ...(now ? { now } : {}),
      ...(userPhone ? { userPhone } : {}),
    };
    return { module: m, ctx };
  });

  resolved.sort((a, b) => a.module.promptOrder - b.module.promptOrder);
  return resolved;
}
