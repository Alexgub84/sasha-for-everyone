import type { BotInstance, InstanceId } from "../instances/types.js";
import type { ISessionStore } from "../services/session/types.js";
import { normalizePhone } from "../utils/phone.js";

const DEFAULT_EXIT_KEYWORD = "/exit";

export interface RouterContext {
  /** All registered instances keyed by id. Must include "main". */
  instances: Record<InstanceId, BotInstance>;
  sessionStore: ISessionStore;
  /**
   * True when the sender is an operator who toggled `/customer on`. Skips
   * Rule 0's phone gate so the operator flows through routing exactly like a
   * customer — Rule 0's defense branch then reverts any owner-bound session
   * to main, and trigger/exit keywords (Rules 1–2) apply normally. Computed
   * by the handler (registry membership + ICustomerModeStore.isOn); a real
   * customer can never set it.
   */
  ownerCustomerMode?: boolean;
}

/**
 * Resolves which BotInstance should handle the incoming message and, if the
 * binding changed, persists the new instanceId on the session row.
 *
 * Rules (evaluated in order):
 *   0. Owner phone gate (highest priority). If `senderPhone` matches an
 *      instance's `ownerPhones`, force that instance regardless of stickiness
 *      or keywords. Conversely, if the session is bound to an owner-gated
 *      instance but the sender is NOT in its list, revert to main. This makes
 *      owner-only tools unreachable by any other number.
 *   1. If the message text (trimmed, case-insensitive) matches any non-main
 *      instance's triggerKeyword AND the session is currently on "main" →
 *      switch to that demo instance.
 *   2. If the session is on a non-main instance AND the message text matches
 *      that instance's exitKeyword (or the global default "/exit") →
 *      switch back to main.
 *   3. Honour the existing binding (sticky for session lifetime).
 *   4. Fallback to main when no binding exists (should not happen — getOrCreate
 *      sets instanceId = "main" by default).
 *
 * The function mutates the session row via setInstanceId when a switch occurs
 * so subsequent messages in the same chat skip re-evaluation.
 */
export async function resolveInstance(
  messageText: string,
  sessionKey: string,
  currentInstanceId: string,
  ctx: RouterContext,
  senderPhone?: string
): Promise<BotInstance> {
  const { instances, sessionStore, ownerCustomerMode } = ctx;
  const main = instances["main"];
  if (!main) throw new Error("Instance 'main' is not registered");

  const normalized = messageText.trim().toLowerCase();

  // Rule 0 — owner phone gate (highest priority). Skipped while the operator
  // is in customer mode (/customer on): the defense branch below then treats
  // them like any non-matching sender, dropping an owner-bound session to
  // main so they experience the customer flow end-to-end.
  const senderNorm = normalizePhone(senderPhone);
  const phoneMatches = (instance: BotInstance): boolean =>
    !!senderNorm &&
    (instance.ownerPhones ?? []).some((p) => normalizePhone(p) === senderNorm);

  if (!ownerCustomerMode) {
    for (const instance of Object.values(instances)) {
      if (phoneMatches(instance)) {
        if (currentInstanceId !== instance.id) {
          await sessionStore.setInstanceId(sessionKey, instance.id);
        }
        return instance;
      }
    }
  }
  // Defense: a session bound to an owner-gated instance whose sender no longer
  // matches must drop back to main (e.g. session-key reuse). An owner instance
  // is the only one with ownerPhones, so this never strands a legit customer.
  const bound0 = instances[currentInstanceId];
  if (bound0?.ownerPhones && bound0.ownerPhones.length > 0) {
    await sessionStore.setInstanceId(sessionKey, "main");
    return main;
  }

  // Rule 1 — trigger keyword: only fires when session is currently on main
  if (currentInstanceId === "main") {
    for (const instance of Object.values(instances)) {
      if (!instance.triggerKeyword) continue;
      if (normalized === instance.triggerKeyword.toLowerCase()) {
        await sessionStore.setInstanceId(sessionKey, instance.id);
        return instance;
      }
    }
  }

  // Rule 2 — exit keyword: revert to main
  if (currentInstanceId !== "main") {
    const currentInstance = instances[currentInstanceId];
    if (currentInstance) {
      const exitWord = (
        currentInstance.exitKeyword ?? DEFAULT_EXIT_KEYWORD
      ).toLowerCase();
      if (normalized === exitWord) {
        await sessionStore.setInstanceId(sessionKey, "main");
        return main;
      }
    }
  }

  // Rule 3 — sticky binding
  const bound = instances[currentInstanceId];
  if (bound) return bound;

  // Rule 4 — fallback. A stored lane that no longer exists (an instance removed
  // from the code) is rewritten to main so main-only queries (reminders,
  // unanswered-message check) still see this chat.
  if (currentInstanceId !== "main") {
    await sessionStore.setInstanceId(sessionKey, "main");
  }
  return main;
}
