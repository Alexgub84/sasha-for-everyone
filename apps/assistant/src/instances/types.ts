import type { ResolvedBusinessConfig } from "../business-config/types.js";
import type { BotModule } from "../modules/types.js";
import type { LifecycleEmitter } from "../services/lifecycle-events/types.js";

/**
 * One chat channel of the business (customers, the owner, the team): its own
 * settings, modules, events and session keys. The `main` instance, the customer
 * channel, is always there.
 */
export type InstanceId = string;

export interface BotInstance {
  /** Stable identifier. "main" for the customer channel. */
  id: InstanceId;

  /** Business config — persona, brand voice, enabledModules. */
  business: ResolvedBusinessConfig;

  /** Resolved modules for this instance. */
  modules: BotModule[];

  /**
   * Per-instance lifecycle emitter.  Never shared across instances — sharing
   * would cause owner-updates DMs to leak between flows.
   */
  lifecycleEmitter: LifecycleEmitter;

  /**
   * Used as a prefix for session storage keys:
   *   `${sessionKeyPrefix}|${phoneNumber}|${chatId}`
   * Defaults to the instance id.  Allows session data to be namespaced
   * without any schema change to ISessionStore.
   */
  sessionKeyPrefix: string;

  /**
   * Optional. When a fresh session sends a message whose trimmed text
   * exactly equals this keyword (case-insensitive), the router switches
   * that chat to this instance for its lifetime.
   *
   * Only non-main instances should set this.  The main instance is the
   * fallback and never needs a trigger.
   */
  triggerKeyword?: string;

  /**
   * Optional. The keyword that reverts a routed session back to the main
   * instance.  Defaults to "/exit".
   *
   * Can be set per-instance if different demos need different exit words.
   */
  exitKeyword?: string;

  /**
   * Optional. A fixed message sent immediately when the triggerKeyword fires
   * (first message of a fresh session). No AI call is made on the trigger turn.
   * Detection of the user's actual language is deferred to the next turn.
   */
  triggerWelcomeMessage?: string;

  /**
   * Optional. WhatsApp numbers (bare international form, e.g. "972500000001")
   * that resolve to THIS instance by sender identity rather than by a typed
   * keyword. The router's owner gate forces any message from one of
   * these numbers onto this instance — overriding stickiness and keywords —
   * and reverts any session bound here whose sender is NOT in the list. Used
   * for the owner instance so owner-only tools never leak to customers.
   */
  ownerPhones?: string[];

  /**
   * How many trailing session messages reach the model as conversation
   * history. The answering code has the default.
   * A channel where details arrive over many messages needs a longer window.
   */
  promptHistoryMessages?: number;

  /**
   * Our own text for this channel only, added after the modules' instructions.
   * It is not a module: it has no tools and no settings.
   */
  extraSystemPrompt?: { en: string; he: string };
}

/**
 * Boot-time check: every module id listed in `instance.business.enabledModules`
 * must have a matching entry in `instance.modules` — UNLESS the id is in
 * `systemModuleIds` (ids handled by the app outside the module dispatch loop,
 * e.g. "owner-updates" which is wired via the lifecycle emitter).
 *
 * Throws if any are missing, listing all offenders at once so the dev can
 * fix the whole list in one pass rather than one-at-a-time.
 */
export function validateInstanceSymmetry(
  instance: BotInstance,
  systemModuleIds: ReadonlySet<string> = new Set()
): void {
  const moduleIds = new Set(instance.modules.map((m) => m.id));
  const missing: string[] = [];
  for (const id of instance.business.enabledModules.keys()) {
    if (systemModuleIds.has(id)) continue; // handled outside module dispatch
    if (!moduleIds.has(id)) missing.push(id);
  }
  if (missing.length > 0) {
    throw new Error(
      `BotInstance "${instance.id}" symmetry check failed. ` +
        `These module ids are in enabledModules but missing from the modules array: ${missing.join(", ")}`
    );
  }
}
