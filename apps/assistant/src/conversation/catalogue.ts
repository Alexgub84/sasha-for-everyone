/**
 * The catalogue: every text of every module, on or off, and those that belong
 * to none, as the rows the database keeps. No value of a business is in it.
 */
import type { InstructionDefault } from "@sasha/db/instruction-defaults";
import { everyModule } from "../modules/index.js";
import type { BotModule, ChannelKind } from "../modules/types.js";
import { templateOf, type Instruction } from "./instruction.js";
import { TEXTS } from "./texts.js";

const EVERYONE: readonly ChannelKind[] = ["customer", "owner", "worker"];
/** Those of no module come after every module's, in the order of the file. */
const AFTER_MODULES = 100_000;

function rows(
  entry: Instruction,
  module: string,
  channels: readonly ChannelKind[],
  position: number
): InstructionDefault[] {
  return (["en", "he"] as const)
    .filter((lang) => entry[lang] !== undefined)
    .map((lang) => {
      const body = templateOf(entry, lang);
      const names = [...body.matchAll(/\{(\w+)\}/g)].map((m) => m[1]!);
      return {
        key: entry.key,
        lang,
        body,
        module,
        channel: channels.join(","),
        position,
        title: entry.title,
        kind: entry.kind ?? "ordinary",
        editable: entry.editable ?? false,
        placeholders: [...new Set(names)],
        requiredTokens: [...(entry.requiredTokens ?? [])],
      };
    });
}

export function catalogue(modules: readonly BotModule[]): InstructionDefault[] {
  return [
    ...everyModule(modules).flatMap(({ module }) =>
      (module.instructions ?? []).flatMap((entry, i) =>
        rows(entry, module.id, module.channels, module.promptOrder * 100 + i)
      )
    ),
    ...Object.values(TEXTS).flatMap((entry, i) =>
      rows(entry, "base", EVERYONE, AFTER_MODULES + i)
    ),
  ];
}
