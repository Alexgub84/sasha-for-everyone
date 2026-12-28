/**
 * The business's own texts, read with the settings for every message. Only the
 * keys the program lets a business edit are asked for, and each stored text is
 * judged again by the rules of a save, however it got into the table.
 */
import type { DbClient } from "@sasha/db/client";
import { readInstructionEdits } from "@sasha/db/instruction-overrides";
import { checkInstructionEdit } from "@sasha/db/instruction-rules";
import type { BotModule, PinoLike } from "../modules/types.js";
import { safeError } from "../utils/safe-error.js";
import { catalogue } from "./catalogue.js";
import { editKey } from "./instruction.js";
import type { Settings } from "./types.js";

/** The texts, and when they were asked for: a later read has a higher number. */
export type EditsRead = Pick<Settings, "edits" | "read">;

export function createEditReader(
  db: DbClient,
  modules: readonly BotModule[],
  log: PinoLike
): { read(): Promise<EditsRead>; last(): EditsRead } {
  const ours = catalogue(modules);
  const safety = ours.filter((t) => t.kind === "safety").map((t) => t.body);
  const editable = new Map(
    ours
      .filter((t) => t.editable && t.kind !== "safety")
      .map((t) => [editKey(t.key, t.lang), t])
  );
  const keys = [...new Set([...editable.values()].map((t) => t.key))];
  /** The versions already said to be wrong. */
  const told = new Set<string>();
  let last: EditsRead = { edits: new Map(), read: 0 };
  let asked = 0;

  return {
    last: () => last,
    async read() {
      const turn = ++asked;
      let rows;
      try {
        rows = await readInstructionEdits(db, keys);
      } catch (err) {
        log.warn({ error: safeError(err) }, "edited texts not read");
        return last;
      }
      const edits = new Map<string, string>();
      for (const { key, lang, text, version } of rows) {
        const id = editKey(key, lang);
        const entry = editable.get(id);
        if (!entry) continue;
        const wrong = checkInstructionEdit(entry, safety, text);
        if (!wrong) edits.set(id, text);
        else if (!told.has(`${id}:${version}`)) {
          told.add(`${id}:${version}`);
          // The reason names no word of theirs.
          log.warn(
            { key, lang, version, reason: wrong },
            "edited text is not valid: ours is used"
          );
        }
      }
      // A slower, older read does not put old words back.
      const now = { edits, read: turn };
      if (turn > last.read) last = now;
      return now;
    },
  };
}
