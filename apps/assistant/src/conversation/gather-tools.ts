import type { ToolSet } from "ai";
import type { TeamDirectory } from "@sasha/business-config";
import type {
  BotModule,
  BotModuleContext,
  ChannelKind,
  PinoLike,
} from "../modules/types.js";
import { activeFor, moduleBlock } from "../modules/index.js";
import type { ResolvedBusinessConfig } from "../business-config/types.js";
import { assistantGender } from "./resolve-modules.js";
import type { Lang, Channel } from "./types.js";
import { safeError } from "../utils/safe-error.js";

type ResolvedModuleServices = Record<string, Record<string, unknown>>;

const noopLog: PinoLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

/**
 * Gather Vercel-SDK-shaped tools from every module that defines a `tools()` factory.
 * Each module sees only its own data + services slice. Tool name collisions across
 * modules are not resolved here — keep tool names globally unique. If a collision
 * occurs, the later module wins (Object spread order).
 */
export function gatherModuleTools(args: {
  business: ResolvedBusinessConfig;
  /** Who works in the business. */
  team: TeamDirectory;
  lang: Lang;
  channel: Channel;
  modules: BotModule[];
  /** Unset reads as a customer. */
  audience?: ChannelKind;
  services?: ResolvedModuleServices;
  feBaseUrl?: string;
  log?: PinoLike;
  now?: Date;
  userPhone?: string;
  userText?: string;
}): ToolSet {
  const {
    business,
    team,
    lang,
    channel,
    modules,
    services = {},
    feBaseUrl,
    log = noopLog,
    now,
    userPhone,
    userText,
    audience = "customer",
  } = args;

  let merged: ToolSet = {};
  for (const entry of activeFor(modules, business, audience)) {
    const { module: m, lead } = entry;
    if (!m.tools) continue;
    const raw = moduleBlock(entry, business);
    let data;
    try {
      data = m.dataSchema.parse(raw);
    } catch (err) {
      log.warn(
        { error: safeError(err), moduleId: m.id },
        "module data parse failed; skipping tools"
      );
      continue;
    }
    const ctx: BotModuleContext<unknown, Record<string, unknown>> = {
      data,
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
      ...(userText !== undefined ? { userText } : {}),
    };
    try {
      const named = m.toolNames[audience] ?? [];
      for (const [name, one] of Object.entries(m.tools(ctx))) {
        if (named.includes(name)) merged[name] = one;
        else log.warn({ moduleId: m.id, tool: name }, "tool not declared");
      }
    } catch (err) {
      log.warn(
        { error: safeError(err), moduleId: m.id },
        "module tools() factory threw"
      );
    }
  }
  return merged;
}
