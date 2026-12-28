/** Saving, resetting and listing the business's own words, as a web app does. */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { syncInstructionDefaults } from "../src/instruction-defaults.js";
import type { InstructionDefault } from "../src/instruction-defaults.js";
import {
  instructionEditHistory,
  listInstructions,
  readInstructionEdits,
  resetInstructionEdit,
  saveInstructionEdit,
} from "../src/instruction-overrides.js";
import { createTestDb } from "./test-db.js";

const database = await createTestDb();
const { db, sql } = database;

const text = (
  changes: Partial<InstructionDefault> = {}
): InstructionDefault => ({
  key: "fallback-reply",
  lang: "en",
  body: "Sorry.",
  module: "base",
  channel: "customer",
  position: 2,
  title: "When she cannot answer",
  kind: "ordinary",
  editable: true,
  placeholders: [],
  requiredTokens: [],
  ...changes,
});
const PROGRAM = [
  text(),
  text({ lang: "he", body: "סליחה." }),
  text({
    key: "safety-rails",
    kind: "safety",
    editable: false,
    body: "## Safety rules\n- Never.",
    position: 1,
  }),
  text({ key: "plain", editable: false, position: 3 }),
];

afterAll(() => database.drop());
beforeEach(async () => {
  await sql`delete from instruction_overrides`;
  await sql`delete from instruction_override_history`;
  await sql`delete from instruction_defaults`;
  await syncInstructionDefaults(db, PROGRAM);
});

const save = (
  version: number | null,
  words: string,
  changes: { key?: string; lang?: string; by?: string } = {}
) =>
  saveInstructionEdit(db, {
    key: "fallback-reply",
    lang: "en",
    by: "Tamir",
    version,
    text: words,
    ...changes,
  });
const reset = (version: number | null) =>
  resetInstructionEdit(db, {
    key: "fallback-reply",
    lang: "en",
    by: "Tamir",
    version,
  });
const stored = () =>
  sql`select key, lang, text, version from instruction_overrides order by key, lang`;
const entry = async (lang = "en") =>
  (await listInstructions(db)).find(
    (e) => e.key === "fallback-reply" && e.lang === lang
  )!;

const CHANGED = "The text was changed since you read it; read it again.";
const UNKNOWN = "There is no text of this name in this version of the program.";

describe("a save", () => {
  it("writes the words as they are, and a line of history", async () => {
    expect(await save(null, "Back soon $&")).toBe(1);
    expect(await save(1, "Later.", { by: "Dana" })).toBe(2);
    expect(await stored()).toMatchObject([
      { key: "fallback-reply", lang: "en", text: "Later.", version: 2 },
    ]);
    expect(
      await instructionEditHistory(db, "fallback-reply", "en")
    ).toMatchObject([
      { previousText: null, newText: "Back soon $&", changedBy: "Tamir" },
      { previousText: "Back soon $&", newText: "Later.", changedBy: "Dana" },
    ]);
  });

  it.each([
    ["an unknown key", { key: "nothing" }, "Hi", UNKNOWN],
    ["an unknown language", { lang: "ru" }, "Hi", UNKNOWN],
    [
      "a safety key",
      { key: "safety-rails" },
      "Hi",
      "A safety text cannot be changed.",
    ],
    ["a fixed key", { key: "plain" }, "Hi", "This text cannot be changed."],
    [
      "an empty text",
      {},
      " ",
      "The text is empty. To go back to our text, reset it.",
    ],
    [
      "a heading of a safety text",
      {},
      "# safety rules",
      "The text holds a heading of the safety rules or of the closing block. Write it in other words.",
    ],
    ["no name", { by: " " }, "Hi", "Say who is making the change."],
  ])(
    "is refused for %s, and writes nothing",
    async (_n, change, words, sentence) => {
      await expect(save(null, words, change)).rejects.toThrow(sentence);
      expect(await stored()).toHaveLength(0);
      expect(
        await sql`select 1 from instruction_override_history`
      ).toHaveLength(0);
    }
  );

  it("is refused for a key the program no longer has", async () => {
    await syncInstructionDefaults(db, PROGRAM.slice(2));
    await expect(save(null, "Hi")).rejects.toThrow(UNKNOWN);
  });

  it.each([null, 2, 0])(
    "is refused from version %s when it is 1",
    async (v) => {
      await save(null, "First.");
      await expect(save(v, "Second.")).rejects.toThrow(CHANGED);
      expect(await stored()).toMatchObject([{ text: "First.", version: 1 }]);
      expect(
        await sql`select 1 from instruction_override_history`
      ).toHaveLength(1);
    }
  );

  it.each(["1", "one", 1.5, NaN, 1e20, undefined])(
    "a version that is not a whole number (%s) is refused as an old one",
    async (version) => {
      await save(null, "First.");
      await expect(save(version as number, "Second.")).rejects.toThrow(CHANGED);
      await expect(reset(version as number)).rejects.toThrow(CHANGED);
      expect(await stored()).toMatchObject([{ text: "First.", version: 1 }]);
    }
  );
});

describe("a reset", () => {
  it("brings our text back, and no version number comes back", async () => {
    await save(null, "Mine.");
    expect(await reset(1)).toBe(2);
    expect(await entry()).toMatchObject({ edit: null, version: 2 });
    expect(await readInstructionEdits(db, ["fallback-reply"])).toEqual([]);
    // A first edit again must name the reset it saw.
    await expect(save(null, "Old.")).rejects.toThrow(CHANGED);
    await expect(save(1, "Old.")).rejects.toThrow(CHANGED);
    expect(await save(2, "New.")).toBe(3);
    expect(
      (await instructionEditHistory(db, "fallback-reply", "en")).map(
        (h) => h.newText
      )
    ).toEqual(["Mine.", null, "New."]);
  });

  it("is refused from an old version, and when there is nothing", async () => {
    const none = "There is no edit of this text to reset.";
    await expect(reset(null)).rejects.toThrow(none);
    await save(null, "Mine.");
    await expect(reset(null)).rejects.toThrow(CHANGED);
    await reset(1);
    await expect(reset(1)).rejects.toThrow(CHANGED);
    await expect(reset(2)).rejects.toThrow(none);
    expect(await sql`select 1 from instruction_override_history`).toHaveLength(
      2
    );
  });
});

/** Held until both wait to write, so that both have read the same. */
async function together(a: () => Promise<number>, b: () => Promise<number>) {
  const holder = await sql.reserve();
  await holder`begin`;
  await holder`lock table instruction_overrides in share mode`;
  const both = Promise.allSettled([a(), b()]);
  await vi.waitFor(
    async () => {
      const [row] = await sql`select count(*)::int as n from pg_locks
        where relation = 'instruction_overrides'::regclass and not granted
          and database = (select oid from pg_database
            where datname = current_database())`;
      expect(row!["n"]).toBe(2);
    },
    { timeout: 10_000 }
  );
  await holder`commit`;
  holder.release();
  return (await both).map((r) =>
    r.status === "fulfilled" ? "saved" : (r.reason as Error).message
  );
}

describe("two at the same moment", () => {
  it("leave one first edit", async () => {
    const results = await together(
      () => save(null, "A."),
      () => save(null, "B.")
    );
    expect(results.sort()).toEqual([CHANGED, "saved"]);
    expect(await stored()).toMatchObject([{ version: 1 }]);
    expect(await sql`select 1 from instruction_override_history`).toHaveLength(
      1
    );
  });

  it("leave one of a save and a reset", async () => {
    await save(null, "Mine.");
    const results = await together(
      () => save(1, "A."),
      () => reset(1)
    );
    expect(results.sort()).toEqual([CHANGED, "saved"]);
    expect(await stored()).toMatchObject([{ version: 2 }]);
    expect(await sql`select 1 from instruction_override_history`).toHaveLength(
      2
    );
  });
});

describe("the list", () => {
  it("gives every current text with its limits and the edit", async () => {
    await save(null, "Mine.");
    const all = await listInstructions(db);
    expect(all.map((e) => [e.key, e.lang])).toEqual([
      ["safety-rails", "en"],
      ["fallback-reply", "en"],
      ["fallback-reply", "he"],
      ["plain", "en"],
    ]);
    expect(all[0]).toMatchObject({
      kind: "safety",
      editable: false,
      maxLength: null,
      edit: null,
      version: null,
    });
    expect(await entry()).toMatchObject({
      title: "When she cannot answer",
      body: "Sorry.",
      editable: true,
      placeholders: [],
      requiredTokens: [],
      maxLength: 1000,
      version: 1,
      edit: { text: "Mine.", updatedBy: "Tamir", ourTextChanged: false },
    });
    expect(await entry("he")).toMatchObject({ edit: null, version: null });
  });

  it("says that our text changed since an edit, which stays", async () => {
    await save(null, "Mine.");
    await syncInstructionDefaults(db, [
      text({ body: "Sorry, newer." }),
      ...PROGRAM.slice(1),
    ]);
    expect(await entry()).toMatchObject({
      body: "Sorry, newer.",
      edit: { text: "Mine.", ourTextChanged: true },
    });
  });
});

describe("reading the edits", () => {
  it("gives only the keys asked for, and no reset one", async () => {
    await save(null, "Mine.");
    await sql`insert into instruction_overrides
      (key, lang, text, based_on_default_hash, updated_by)
      values ('safety-rails', 'en', 'x', 'h', 'x')`;
    expect(await readInstructionEdits(db, ["fallback-reply"])).toEqual([
      { key: "fallback-reply", lang: "en", text: "Mine.", version: 1 },
    ]);
  });
});
