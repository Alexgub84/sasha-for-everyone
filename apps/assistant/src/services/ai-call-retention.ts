/**
 * What the model was told and answered is not kept for ever: after the set
 * number of days those texts of a call are emptied. The row stays, with its
 * date, model and tokens, so that the totals do not change.
 */
import { and, asc, lt, sql } from "drizzle-orm";
import { aiCallHasWords, aiCalls } from "@sasha/db/schema";
import type { DbClient } from "@sasha/db/client";
import { guard } from "@sasha/db/errors";
import type { PinoLike } from "../modules/types.js";
import { safeError } from "../utils/safe-error.js";

const DAY = 24 * 60 * 60 * 1000;

/** The rows one statement takes, so that each ends within the time limit. */
const BATCH = 500;

/** Empties the oldest rows due, at most `BATCH`; says how many. */
async function emptyBatch(db: DbClient, before: Date): Promise<number> {
  const due = db
    .select({ id: aiCalls.id })
    .from(aiCalls)
    .where(and(lt(aiCalls.createdAt, before), aiCallHasWords(aiCalls)))
    .orderBy(asc(aiCalls.createdAt))
    .limit(BATCH);
  const rows = await guard("emptyOldAiCalls", () =>
    db
      .update(aiCalls)
      .set({
        systemPrompt: "",
        messages: [],
        responseText: "",
        toolCalls: null,
      })
      // An array, so that the rows are reached by their ids, not by a join
      // that reads the whole table.
      .where(sql`${aiCalls.id} = any(array(${due.getSQL()}))`)
      .returning({ id: aiCalls.id })
  );
  return rows.length;
}

/**
 * Empties them now and once a day, a batch after a batch until none is due. A
 * failure is logged and stops nothing: the rest waits for the next run. `stop`
 * ends the timer and waits for the batch under way only.
 */
export function startAiCallRetention({
  db,
  keepDays,
  log,
}: {
  db: DbClient;
  keepDays: number;
  log: PinoLike;
}): { stop(): Promise<void> } {
  let stopped = false;
  let running: Promise<void> = Promise.resolve();
  const sweep = async (): Promise<void> => {
    const before = new Date(Date.now() - keepDays * DAY);
    let done: number;
    do done = await emptyBatch(db, before);
    while (done === BATCH && !stopped);
  };
  const run = (): void => {
    running = running.then(sweep).catch((err: unknown) => {
      log.warn({ error: safeError(err) }, "old ai call texts not removed");
    });
  };
  run();
  const daily = setInterval(run, DAY);
  daily.unref();
  return {
    async stop() {
      stopped = true;
      clearInterval(daily);
      await running;
    },
  };
}
