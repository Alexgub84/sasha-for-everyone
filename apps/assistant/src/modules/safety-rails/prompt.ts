import { quoted } from "../../utils/escape.js";
import { operatorName } from "../../utils/operator.js";
import { render } from "../../conversation/instruction.js";
import { TEXTS } from "./texts.js";
import type { BotModuleContext } from "../types.js";
import type { SafetyRailsData } from "./schema.js";
import { pickLang } from "../../utils/lang.js";

/**
 * Our rules. The only word of a business that stands in them is the operator's
 * name; where to steer back to is a setting, so it follows them inside a tag.
 */
export function buildSafetyRailsPrompt(
  ctx: BotModuleContext<SafetyRailsData>
): string {
  const operator = operatorName(ctx.data.operatorName, ctx.lang);
  const rules = render(
    TEXTS.rules,
    ctx.lang,
    { operator },
    { self: ctx.selfGender, op: ctx.data.operatorGender }
  );
  if (!ctx.data.redirectGoal) return rules;
  const goal = `<data field="redirectGoal">${quoted(pickLang(ctx.data.redirectGoal, ctx.lang))}</data>`;
  return [rules, "", render(TEXTS.goal, ctx.lang, { goal })].join("\n");
}
