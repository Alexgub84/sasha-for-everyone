/**
 * drizzle-kit applies the migrations listed in meta/_journal.json: a
 * hand-written .sql file is skipped in silence and the run still says it
 * worked, and a listed migration whose file is lost cannot be applied. This
 * check finds both.
 */

import { readdirSync, readFileSync, existsSync } from "fs";
import { join } from "path";

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

/** @param migrationsDir Absolute path to drizzle/migrations/ */
export function validateMigrationJournal(
  migrationsDir: string
): ValidationResult {
  const journalPath = join(migrationsDir, "meta", "_journal.json");
  const errors: string[] = [];

  if (!existsSync(journalPath)) {
    return {
      ok: false,
      errors: [
        `_journal.json not found at ${journalPath}. Run npm run db:generate to initialise the migrations folder.`,
      ],
    };
  }

  const journal = JSON.parse(readFileSync(journalPath, "utf8")) as {
    entries: { idx: number; tag: string }[];
  };

  const registeredIdx = new Set(journal.entries.map((e) => e.idx));

  const sqlFiles = readdirSync(migrationsDir).filter((f) => f.endsWith(".sql"));

  for (const file of sqlFiles) {
    const match = file.match(/^(\d{4})_/);
    if (!match) continue; // non-standard name, skip
    const idx = parseInt(match[1], 10);
    if (!registeredIdx.has(idx)) {
      errors.push(
        `${file} is not registered in _journal.json (index ${idx} missing). ` +
          `Run npm run db:generate instead of hand-writing migration files.`
      );
    }
  }

  for (const { tag } of journal.entries) {
    if (!sqlFiles.includes(`${tag}.sql`)) {
      errors.push(
        `${tag}.sql is listed in _journal.json but the file is missing. ` +
          `Restore it from git.`
      );
    }
  }

  return { ok: errors.length === 0, errors };
}
