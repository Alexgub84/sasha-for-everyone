/**
 * The business's own words in place of ours: one row per key and language,
 * written only if it is still the version the writer read, and a line of
 * history for every write. A reset leaves the row without a text.
 */
import { and, asc, eq, inArray, isNotNull, sql, type SQL } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { guard } from "./errors.js";
import { checkInstructionEdit, maxEditLength } from "./instruction-rules.js";
import {
  instructionDefaults,
  instructionOverrideHistory,
  instructionOverrides,
} from "./schema.js";

/** A save or a reset that was not made. The message is for the person. */
export class InstructionEditRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InstructionEditRefused";
  }
}

export interface EditTarget {
  key: string;
  lang: string;
  /** As listed: the version read, null when the text was never edited. */
  version: number | null;
  /** Who is making the change. */
  by: string;
}

const UNKNOWN = "There is no text of this name in this version of the program.";
const CHANGED = "The text was changed since you read it; read it again.";

const at = (table: typeof instructionOverrides, key: string, lang: string) =>
  and(eq(table.key, key), eq(table.lang, lang));

async function storedVersion(
  db: DbClient,
  key: string,
  lang: string
): Promise<number | null> {
  return guard("storedVersion", async () => {
    const [row] = await db
      .select({ version: instructionOverrides.version })
      .from(instructionOverrides)
      .where(at(instructionOverrides, key, lang));
    return row?.version ?? null;
  });
}

/**
 * Runs `write` with its line of history as one statement, so that there is
 * never one without the other. `write` returns a row only if it wrote.
 */
async function writeWithHistory(
  db: DbClient,
  { key, lang, by }: EditTarget,
  newText: string | null,
  write: SQL
): Promise<number | null> {
  const [row] = await guard("writeInstructionEdit", () =>
    db.execute(sql`
      with old as (
        select "text" from instruction_overrides
        where "key" = ${key} and "lang" = ${lang}
      ),
      written as (${write} returning "version"),
      kept as (
        insert into instruction_override_history
          ("key", "lang", "previous_text", "new_text", "changed_by")
        select ${key}, ${lang}, (select "text" from old), ${newText}, ${by}
        from written
      )
      select "version" from written
    `)
  );
  return row ? Number(row["version"]) : null;
}

/** The largest number the column holds. */
const MAX_VERSION = 2_147_483_647;

/** What the database is not asked about: no name, or no version of ours. */
function checkTarget({ by, version }: EditTarget): void {
  if (!by.trim()) {
    throw new InstructionEditRefused("Say who is making the change.");
  }
  if (version === null) return;
  if (!Number.isInteger(version) || Math.abs(version) > MAX_VERSION) {
    throw new InstructionEditRefused(CHANGED);
  }
}

/** Returns the new version, or throws `InstructionEditRefused`. */
export async function saveInstructionEdit(
  db: DbClient,
  target: EditTarget & { text: string }
): Promise<number> {
  const { key, lang, version, by, text } = target;
  checkTarget(target);
  const current = await guard("saveInstructionEdit", () =>
    db
      .select()
      .from(instructionDefaults)
      .where(eq(instructionDefaults.current, true))
  );
  const entry = current.find((r) => r.key === key && r.lang === lang);
  if (!entry) throw new InstructionEditRefused(UNKNOWN);
  const safety = current.filter((r) => r.kind === "safety").map((r) => r.body);
  const wrong = checkInstructionEdit(entry, safety, text);
  if (wrong) throw new InstructionEditRefused(wrong);

  const write =
    version === null
      ? sql`insert into instruction_overrides
          ("key", "lang", "text", "based_on_default_hash", "updated_by")
          values (${key}, ${lang}, ${text}, ${entry.hash}, ${by})
          on conflict do nothing`
      : sql`update instruction_overrides set "text" = ${text},
          "based_on_default_hash" = ${entry.hash}, "updated_by" = ${by},
          "updated_at" = now(), "version" = "version" + 1
          where "key" = ${key} and "lang" = ${lang} and "version" = ${version}`;
  const written = await writeWithHistory(db, target, text, write);
  if (written === null) throw new InstructionEditRefused(CHANGED);
  return written;
}

/** Our text is in force again. Returns the new version. */
export async function resetInstructionEdit(
  db: DbClient,
  target: EditTarget
): Promise<number> {
  const { key, lang, version, by } = target;
  checkTarget(target);
  // No version is null, so a reset from none writes nothing.
  const written = await writeWithHistory(
    db,
    target,
    null,
    sql`update instruction_overrides set "text" = null, "updated_by" = ${by},
      "updated_at" = now(), "version" = "version" + 1
      where "key" = ${key} and "lang" = ${lang} and "version" = ${version}
        and "text" is not null`
  );
  if (written !== null) return written;
  throw new InstructionEditRefused(
    (await storedVersion(db, key, lang)) === version
      ? "There is no edit of this text to reset."
      : CHANGED
  );
}

export interface ListedInstruction {
  key: string;
  lang: string;
  title: string;
  module: string;
  channel: string;
  position: number;
  kind: "safety" | "ordinary";
  editable: boolean;
  placeholders: string[];
  requiredTokens: string[];
  /** Our own text. */
  body: string;
  /** Null for a text that cannot be edited. */
  maxLength: number | null;
  /** What a save or a reset must say it read. */
  version: number | null;
  /** The business's words in force, or null while ours are. */
  edit: {
    text: string;
    updatedBy: string;
    updatedAt: Date;
    ourTextChanged: boolean;
  } | null;
}

/** Every text the program has now, in order, with the business's edits. */
export async function listInstructions(
  db: DbClient
): Promise<ListedInstruction[]> {
  return guard("listInstructions", async () => {
    const d = instructionDefaults;
    const o = instructionOverrides;
    const rows = await db
      .select()
      .from(d)
      .leftJoin(o, and(eq(o.key, d.key), eq(o.lang, d.lang)))
      .where(eq(d.current, true))
      .orderBy(asc(d.position), asc(d.key), asc(d.lang));
    return rows.map(({ instruction_defaults: ours, instruction_overrides }) => {
      const stored = instruction_overrides;
      const { version: _, current: __, hash, ...entry } = ours;
      return {
        ...entry,
        maxLength: ours.editable ? maxEditLength(ours) : null,
        version: stored?.version ?? null,
        edit:
          stored && stored.text !== null
            ? {
                text: stored.text,
                updatedBy: stored.updatedBy,
                updatedAt: stored.updatedAt,
                ourTextChanged: stored.basedOnDefaultHash !== hash,
              }
            : null,
      };
    });
  });
}

/** Every save and reset of one text, the oldest first. */
export async function instructionEditHistory(
  db: DbClient,
  key: string,
  lang: string
): Promise<(typeof instructionOverrideHistory.$inferSelect)[]> {
  const h = instructionOverrideHistory;
  return guard("instructionEditHistory", () =>
    db
      .select()
      .from(h)
      .where(and(eq(h.key, key), eq(h.lang, lang)))
      .orderBy(asc(h.id))
  );
}

export interface StoredEdit {
  key: string;
  lang: string;
  text: string;
  version: number;
}

/** The edits of these keys, unchecked. No other key is looked up. */
export async function readInstructionEdits(
  db: DbClient,
  keys: readonly string[]
): Promise<StoredEdit[]> {
  const o = instructionOverrides;
  return guard("readInstructionEdits", async () => {
    const rows = await db
      .select()
      .from(o)
      .where(and(inArray(o.key, [...keys]), isNotNull(o.text)));
    return rows.map(({ key, lang, text, version }) => ({
      key,
      lang,
      text: text!,
      version,
    }));
  });
}
