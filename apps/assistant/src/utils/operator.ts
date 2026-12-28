import type { z } from "zod";
import type { operatorGenderSchema } from "@sasha/business-config";
import type { Lang } from "../modules/types.js";
import { pickLang } from "./lang.js";
import { render } from "../conversation/instruction.js";
import { TEXTS } from "../conversation/texts.js";

/** What a prompt or event title says when no operator name is configured. */
export const NEUTRAL_OPERATOR = TEXTS.neutralOperator;

export function operatorName(
  name: { en: string; he: string } | undefined,
  lang: Lang
): string {
  return pickLang(
    name ?? {
      en: render(NEUTRAL_OPERATOR, "en"),
      he: render(NEUTRAL_OPERATOR, "he"),
    },
    lang
  );
}

/** Grammar of the sentences about the operator. Unset reads as masculine. */
export type OperatorGender = z.infer<typeof operatorGenderSchema>;

/** `g(masculine, feminine)` for the operator's gender. */
export function byGender(gender: OperatorGender) {
  return (masculine: string, feminine: string): string =>
    gender === "feminine" ? feminine : masculine;
}
