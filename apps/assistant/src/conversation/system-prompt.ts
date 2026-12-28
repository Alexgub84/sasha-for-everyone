import {
  resolveModuleContexts,
  assistantGender,
  type ResolveModulesArgs,
} from "./resolve-modules.js";
import { pickLang, narrowLang } from "../utils/lang.js";
import { render } from "./instruction.js";
import { TEXTS } from "./texts.js";
import { quoted } from "../utils/escape.js";

/** Settings whose value she may repeat to a customer. */
const SAYABLE = ["workAnswer", "redirectGoal", "eventNextStep"];

/** Says so only of the settings this business filled; none, nothing. */
function sayableSentence(
  lang: "he" | "en",
  names: readonly string[]
): string | null {
  if (names.length === 0) return null;
  const many = names.length > 1;
  const list =
    names.slice(0, -1).join(", ") +
    (many ? render(TEXTS.and, lang) : "") +
    names[names.length - 1];
  return render(many ? TEXTS.sayableMany : TEXTS.sayableOne, lang, {
    names: list,
  });
}

/** The last words of her instructions; nothing of anyone else's follows. */
function closingBlock(
  lang: "he" | "en",
  gender: "feminine" | "masculine",
  sayable: readonly string[]
): string {
  const may = sayableSentence(lang, sayable);
  const closing = render(TEXTS.closing, lang, {}, { self: gender });
  return may ? `${closing} ${may}` : closing;
}

/**
 * The cached prefix of every AI call. MUST be byte-identical across the turns
 * of a conversation: anything that changes turn-to-turn (clock
 * time) belongs in `buildTurnContext`, not here.
 */
export function buildSystemPrompt(
  args: ResolveModulesArgs & {
    /** Text written by the business. It never follows our closing block. */
    businessText?: { en: string; he: string };
    /** Our own text for one channel (`BotInstance.extraSystemPrompt`). */
    extraSystemPrompt?: { en: string; he: string };
  }
): string {
  const resolved = resolveModuleContexts(args);

  const fragments = resolved
    .map(({ module, ctx }) => module.systemPromptFragment(ctx))
    .filter((s): s is string => !!s);

  const urlRulesList = resolved
    .map(({ module, ctx }) => module.urlRules?.(ctx))
    .filter((s): s is string => !!s);

  const sayable = SAYABLE.filter((key) =>
    resolved.some(
      ({ ctx }) => (ctx.data as Record<string, unknown> | undefined)?.[key]
    )
  );

  return [
    fragments.join("\n\n"),
    urlRulesList.length
      ? [render(TEXTS.linksHeading, args.lang), ...urlRulesList].join("\n")
      : "",
    args.businessText
      ? `${render(TEXTS.businessWishes, args.lang)}\n\n${quoted(pickLang(args.businessText, args.lang))}`
      : "",
    args.extraSystemPrompt ? pickLang(args.extraSystemPrompt, args.lang) : "",
    closingBlock(
      narrowLang(args.lang),
      assistantGender(args.business),
      sayable
    ),
  ]
    .filter(Boolean)
    .join("\n\n");
}
