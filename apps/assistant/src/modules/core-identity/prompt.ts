import { quoted } from "../../utils/escape.js";
import type { BotModuleContext } from "../types.js";
import type { CoreIdentityData } from "./schema.js";
import { narrowLang } from "../../utils/lang.js";
import { render } from "../../conversation/instruction.js";
import { TEXTS } from "./texts.js";

export function buildCoreIdentityPrompt(
  ctx: BotModuleContext<CoreIdentityData>
): string {
  const { data, lang } = ctx;
  const l = narrowLang(lang);
  const about =
    data.description?.[l] ?? data.description?.he ?? data.description?.en;
  const block = about
    ? `\n${render(TEXTS.about, l, { description: `<data field="description">${quoted(about)}</data>` })}`
    : "";
  return render(
    TEXTS.identity,
    l,
    {
      displayName: `<data field="displayName">${data.displayName[l]}</data>`,
      brandVoice: `<data field="brandVoice">${quoted(data.brandVoice)}</data>`,
      description: block,
    },
    { self: ctx.selfGender },
    ctx.edits
  );
}
