import { z } from "zod";
import {
  moduleBilingualSchema as bilingualSchema,
  operatorGenderSchema,
} from "@sasha/business-config";
import { assertKnownModules } from "../modules/index.js";
import type { BotModule } from "../modules/types.js";
import type { ResolvedBusinessConfig } from "./types.js";

const personaOperatorSchema = z.object({
  operator: bilingualSchema,
  operatorGender: operatorGenderSchema,
});

/**
 * Run once at start, between loading the business settings and building the
 * assistant: refuses a module name that does not exist, and hands the settings
 * named in one place to every module that uses them.
 */
export function resolveBusinessForRuntime(
  business: ResolvedBusinessConfig,
  modules?: readonly BotModule[]
): ResolvedBusinessConfig {
  assertKnownModules(business.enabledModules.keys(), modules);
  return { ...business, enabledModules: sharedSettings(business) };
}

/** The module blocks, with the settings named in one place filled in. */
export function sharedSettings(
  business: Pick<ResolvedBusinessConfig, "enabledModules" | "event">
): Map<string, unknown> {
  const blocks = new Map(business.enabledModules);
  fillOperatorName(blocks);
  fillEventName(blocks, business.event?.title);
  return blocks;
}

/** `event.title` names the event for customer-memory; its own value wins. */
function fillEventName(
  modules: Map<string, unknown>,
  title: { en: string; he: string } | undefined
): void {
  if (!title || !modules.has("customer-memory")) return;
  const raw = modules.get("customer-memory");
  modules.set("customer-memory", {
    eventName: title,
    ...(raw && typeof raw === "object" ? raw : {}),
  });
}

/** Modules whose instructions name the operator. */
const NAMES_OPERATOR = ["persona-rules", "customer-memory", "safety-rails"];

/**
 * persona-identity.operator is the one place a business names its operator. A
 * module's own value wins. safety-rails always runs, so it gets an entry even
 * when the settings have none; the others only when they are switched on.
 */
function fillOperatorName(modules: Map<string, unknown>): void {
  const persona = personaOperatorSchema.safeParse(
    modules.get("persona-identity")
  );
  if (!persona.success) return;
  for (const id of NAMES_OPERATOR) {
    if (id !== "safety-rails" && !modules.has(id)) continue;
    const raw = modules.get(id);
    modules.set(id, {
      operatorName: persona.data.operator,
      ...(persona.data.operatorGender
        ? { operatorGender: persona.data.operatorGender }
        : {}),
      ...(raw && typeof raw === "object" ? raw : {}),
    });
  }
}
