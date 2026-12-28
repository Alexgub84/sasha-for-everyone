import { createHash } from "node:crypto";
import { sql } from "drizzle-orm";
import type { DbClient } from "./client.js";
import { guard } from "./errors.js";
import type { instructionDefaults } from "./schema.js";

/**
 * The instruction texts of the program, copied so that they can be read from
 * the database. A changed text is a new version and the old one stays; the one
 * row of a key and language with `current` set is what the program has now.
 */
export type InstructionDefault = Omit<
  typeof instructionDefaults.$inferInsert,
  "version" | "hash" | "current"
>;

/**
 * All of it or nothing. One statement and not a transaction: when a connection
 * drops inside a transaction, the driver throws where nothing can catch it and
 * the program ends. Two copies at once write the same rows, and the second
 * finds them taken.
 */
export async function syncInstructionDefaults(
  db: DbClient,
  texts: readonly InstructionDefault[]
): Promise<void> {
  const rows = JSON.stringify(
    texts.map((text) => ({
      ...text,
      hash: createHash("sha256").update(text.body).digest("hex"),
    }))
  );
  await guard("syncInstructionDefaults", () =>
    db.execute(sql`
      with program as (
        select * from json_to_recordset(${rows}::json) as t(
          "key" text, "lang" text, "hash" text, "body" text, "module" text,
          "channel" text, "position" integer, "title" text, "kind" text,
          "editable" boolean, "placeholders" jsonb, "requiredTokens" jsonb
        )
      ),
      newest as (
        select distinct on ("key", "lang") * from instruction_defaults
        order by "key", "lang", "version" desc
      ),
      added as (
        insert into instruction_defaults (
          "key", "lang", "version", "hash", "body", "module", "channel",
          "position", "title", "kind", "editable", "placeholders",
          "required_tokens"
        )
        select p."key", p."lang", coalesce(n."version", 0) + 1, p."hash",
          p."body", p."module", p."channel", p."position", p."title",
          p."kind", p."editable", p."placeholders", p."requiredTokens"
        from program p
        left join newest n on n."key" = p."key" and n."lang" = p."lang"
        where n."hash" is distinct from p."hash"
        on conflict do nothing
      )
      -- The newest rows from before: kept as the program has them now, or no
      -- longer current when it has another text or none.
      update instruction_defaults d set
        "current" = p."key" is not null,
        "module" = coalesce(p."module", d."module"),
        "channel" = coalesce(p."channel", d."channel"),
        "position" = coalesce(p."position", d."position"),
        "title" = coalesce(p."title", d."title"),
        "kind" = coalesce(p."kind", d."kind"),
        "editable" = coalesce(p."editable", d."editable"),
        "placeholders" = coalesce(p."placeholders", d."placeholders"),
        "required_tokens" = coalesce(p."requiredTokens", d."required_tokens")
      from newest n
      left join program p
        on p."key" = n."key" and p."lang" = n."lang" and p."hash" = n."hash"
      where d."key" = n."key" and d."lang" = n."lang"
        and d."version" = n."version"
        and (d."current", d."module", d."channel", d."position", d."title",
             d."kind", d."editable", d."placeholders", d."required_tokens")
          is distinct from
            (p."key" is not null, coalesce(p."module", d."module"),
             coalesce(p."channel", d."channel"),
             coalesce(p."position", d."position"),
             coalesce(p."title", d."title"), coalesce(p."kind", d."kind"),
             coalesce(p."editable", d."editable"),
             coalesce(p."placeholders", d."placeholders"),
             coalesce(p."requiredTokens", d."required_tokens"))
    `)
  );
}
