import { render } from "../../conversation/instruction.js";
import type { BotModuleContext } from "../types.js";
import type { SessionCloseData } from "./schema.js";
import { TEXTS } from "./texts.js";

export function buildSessionClosePrompt(
  ctx: BotModuleContext<SessionCloseData>
): string | null {
  if (!ctx.data.enabled) return null;
  return render(TEXTS.rules, ctx.lang, {}, { self: ctx.selfGender });
}
