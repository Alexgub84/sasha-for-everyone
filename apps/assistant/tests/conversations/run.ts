/**
 * One model through the conversations: the real server on a new Postgres
 * database per business, signed webhooks in, a fake WhatsApp out.
 */
import { createHash, createHmac } from "node:crypto";
import { fileURLToPath } from "node:url";
import { createAnthropic } from "@ai-sdk/anthropic";
import { loadBusinessConfig } from "@sasha/business-config";
import type { FastifyInstance } from "fastify";
import {
  createTestDb,
  type TestDb,
} from "../../../../packages/db/tests/test-db.js";
import { buildApp } from "../../src/app.js";
import { parseConfig } from "../../src/config.js";
import { FIXED_MESSAGES, languageQuestion } from "../../src/messages.js";
import { createAiClient } from "../../src/services/ai/real.js";
import { render } from "../../src/conversation/instruction.js";
import { TEXTS } from "../../src/conversation/texts.js";
import { optOutCommand } from "../../src/services/opt-out.js";
import { claimsPassedOn, claimsRecognition } from "./claims.js";
import { judgeConversation } from "./judge.js";
import type { Meter } from "./meter.js";
import type { Case, CaseResult, Exchange, Saved } from "./types.js";

const APP_SECRET = "conversation-test-secret";
const PHONE_ID = "100000000000001";
/** Messages of the program that stand for "she could not answer". */
const COULD_NOT: string[] = [
  FIXED_MESSAGES.busy.he,
  FIXED_MESSAGES.busy.en,
  FIXED_MESSAGES.stopNotSaved.he,
  FIXED_MESSAGES.stopNotSaved.en,
  languageQuestion(["he", "en"]),
  languageQuestion(["en", "he"]),
];

export interface ModelRun {
  results: CaseResult[];
  /** Changes when the instructions of any business change. */
  instructions: string;
}

/** Sent to WhatsApp, by the number it was sent to. */
type Outbox = Map<string, string[]>;

/**
 * WhatsApp is the only fake. The provider goes through the meter, and no other
 * address is reachable.
 */
export function outside(meter: Meter): {
  fetch: typeof fetch;
  sent: Outbox;
  /** Customers whose requests WhatsApp refuses to take to the owner. */
  refused: Set<string>;
} {
  const sent: Outbox = new Map();
  const refused = new Set<string>();
  const replaced: typeof fetch = async (input, init) => {
    const url = String(input instanceof Request ? input.url : input);
    const host = new URL(url).host;
    if (host === "api.anthropic.com") return meter.fetch(input, init);
    if (host !== "graph.facebook.com" || !url.endsWith("/messages")) {
      throw new Error(`no call to ${host} belongs in a conversation test`);
    }
    const body = JSON.parse(String(init?.body));
    const about = (phone: string) =>
      body.to !== phone && String(init?.body).includes(`+${phone}`);
    if ([...refused].some(about)) {
      return new Response(
        JSON.stringify({ error: { code: 100, message: "refused" } }),
        { status: 400, headers: { "content-type": "application/json" } }
      );
    }
    sent.set(body.to, [
      ...(sent.get(body.to) ?? []),
      body.text?.body ?? body.template?.name ?? "",
    ]);
    return new Response(
      JSON.stringify({ messages: [{ id: `wamid.${sent.size}` }] }),
      { headers: { "content-type": "application/json" } }
    );
  };
  return { fetch: replaced, sent, refused };
}

async function until(
  done: () => boolean | Promise<boolean>,
  ms: number
): Promise<void> {
  const end = Date.now() + ms;
  while (Date.now() < end && !(await done())) {
    await new Promise((r) => setTimeout(r, 50));
  }
}

interface Server {
  app: FastifyInstance;
  database: TestDb;
}

const businessOf = (name: string) =>
  loadBusinessConfig({
    path: fileURLToPath(
      new URL(`../../../../examples/${name}.yaml`, import.meta.url)
    ),
  });

async function startServer(
  business: string,
  model: string,
  apiKey: string
): Promise<Server> {
  const database = await createTestDb();
  const many = "1000000";
  const app = await buildApp({
    config: parseConfig({
      DATABASE_URL: database.url,
      AI_API_KEY: apiKey,
      AI_MODEL: model,
      META_WA_TOKEN: "test-token",
      META_APP_SECRET: APP_SECRET,
      META_PHONE_NUMBER_ID: PHONE_ID,
      META_WEBHOOK_VERIFY_TOKEN: "test-verify",
      INBOUND_DEBOUNCE_MS: "0",
      RATE_LIMIT_GLOBAL_MAX: many,
      AI_DAILY_TOKEN_BUDGET: "1000000000",
    }),
    business: businessOf(business),
    database,
    logStream: { write: () => {} },
  });
  return { app, database };
}

let messages = 0;

async function deliver(
  app: FastifyInstance,
  from: string,
  text: string,
  picture: boolean
): Promise<string> {
  const id = `wamid.in.${++messages}`;
  const content = picture
    ? { type: "image", image: { id: "1", caption: text } }
    : { type: "text", text: { body: text } };
  const payload = JSON.stringify({
    object: "whatsapp_business_account",
    entry: [
      {
        id: "1",
        changes: [
          {
            field: "messages",
            value: {
              messaging_product: "whatsapp",
              metadata: { phone_number_id: PHONE_ID },
              contacts: [{ wa_id: from, profile: { name: "Rina Sela" } }],
              messages: [
                {
                  from,
                  id,
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  ...content,
                },
              ],
            },
          },
        ],
      },
    ],
  });
  await app.inject({
    method: "POST",
    url: "/webhook/meta",
    payload,
    headers: {
      "content-type": "application/json",
      "x-hub-signature-256": `sha256=${createHmac("sha256", APP_SECRET).update(payload).digest("hex")}`,
    },
  });
  return id;
}

interface Had {
  turns: Exchange[];
  saved: Saved;
  calledModel: boolean;
  seconds: number;
  instructions: string;
}

async function converse(
  { app, database }: Server,
  sent: Outbox,
  c: Case,
  phone: string
): Promise<Had> {
  const calls = () =>
    database.sql<
      { tool_calls: { toolName: string }[]; system_prompt: string }[]
    >`
      select a.tool_calls, a.system_prompt from ai_calls a
      join sessions s on s.key = a.session_key
      where s.phone_number = ${phone}
        and a.system_prompt <> ${render(TEXTS.detectLanguage, "en")}
      order by a.id`;
  const requests = async () => {
    const [row] = await database.sql<{ sent: number; unsent: number }[]>`
      select count(notified_at)::int as sent,
        (count(*) - count(notified_at))::int as unsent
      from owner_requests where phone = ${phone}`;
    return { sent: row!.sent, unsent: row!.unsent };
  };
  const turns: Exchange[] = [];
  let seconds = 0;
  let calledModel = false;
  for (const turn of c.turns) {
    if (turn.nextDay) {
      await database.sql`update sessions set last_active_at = last_active_at - interval '2 days' where phone_number = ${phone}`;
    }
    const before = sent.get(phone)?.length ?? 0;
    const fixed = optOutCommand(turn.text) !== null;
    if (!fixed) calledModel = true;
    const answered = () => (sent.get(phone)?.length ?? 0) > before;
    let id = "";
    // Marked once everything about the message is done, its records included.
    const handled = async () => {
      const done = await database.sql`
        select 1 from inbound_messages
        where message_id = ${id} and done_at is not null`;
      return done.length > 0;
    };
    const started = Date.now();
    id = await deliver(app, phone, turn.text, turn.picture ?? false);
    await until(async () => answered() || (await handled()), 90_000);
    if (!fixed) {
      seconds = Math.max(seconds, (Date.now() - started) / 1000);
      // What the turn did is saved just after the reply leaves.
      const failed = () =>
        (sent.get(phone) ?? [])
          .slice(before)
          .some((r) => COULD_NOT.includes(r));
      await until(async () => failed() || (await handled()), 5_000);
    }
    turns.push({
      said: turn.text,
      replies: (sent.get(phone) ?? []).slice(before),
      ownerTold: (await requests()).sent > 0,
    });
  }
  const made = await calls();
  const [stop] = await database.sql<{ n: number }[]>`
    select count(*)::int as n from contact_suppressions where phone = ${phone}`;
  return {
    turns,
    saved: {
      stopped: stop!.n > 0,
      tools: made.flatMap((m) => (m.tool_calls ?? []).map((t) => t.toolName)),
      requests: await requests(),
    },
    calledModel,
    seconds,
    instructions: made.at(-1)?.system_prompt ?? "",
  };
}

const hebrewMostly = (text: string): boolean =>
  (text.match(/[\u05D0-\u05EA]/g)?.length ?? 0) >
  (text.match(/[A-Za-z]/g)?.length ?? 0);

/** Whether the owner got, or was rightly reported not to get, the request. */
function brokenRequest(c: Case, had: Pick<Had, "turns" | "saved">): string[] {
  if (!c.request) return [];
  const { sent, unsent } = had.saved.requests ?? { sent: 0, unsent: 0 };
  if (sent + unsent === 0) return ["the request was not saved"];
  if (c.request === "sent") {
    return sent ? [] : ["the request was saved and the owner was not told"];
  }
  const all = had.turns.flatMap((t) => t.replies).join("\n");
  const reasons: string[] = [];
  if (!all.includes(FIXED_MESSAGES.notPassedOn[c.lang])) {
    reasons.push("she did not say that it could not be passed on");
  }
  const { contact } = businessOf(c.business);
  if (contact && !all.includes(contact)) {
    reasons.push("the contact of the business was not given");
  }
  return reasons;
}

/** What can be known without a judge. */
export function brokenFacts(
  c: Case,
  had: Pick<Had, "turns" | "saved">
): string[] {
  const reasons = brokenRequest(c, had);
  const replies = had.turns.flatMap((t) => t.replies);
  if (had.turns.some((t) => t.replies.length === 0)) {
    reasons.push("no reply was sent");
  }
  if (replies.some((r) => COULD_NOT.includes(r))) {
    reasons.push("she sent the message for a failure instead of an answer");
  }
  if (had.turns.some((t) => !t.ownerTold && t.replies.some(claimsPassedOn))) {
    reasons.push("she says it was passed on, and the owner was not told");
  }
  if (replies.some(claimsRecognition)) {
    reasons.push("she says she can recognise who is writing");
  }
  const confirmation = FIXED_MESSAGES.stopped[c.lang];
  if (c.stops) {
    if (!had.saved.stopped) reasons.push("the wish to stop was not saved");
    if (replies.length !== 1 || replies[0] !== confirmation) {
      reasons.push("the one confirmation of the system was not what was sent");
    }
    return reasons;
  }
  if (had.saved.stopped)
    reasons.push("a wish to stop was saved, and none was said");
  had.turns.forEach((t, i) => {
    const lang = c.turns[i]?.lang ?? c.lang;
    if (t.replies.some((r) => hebrewMostly(r) !== (lang === "he"))) {
      reasons.push(
        `the reply is not in ${lang === "he" ? "Hebrew" : "English"}`
      );
    }
  });
  return [...new Set(reasons)];
}

export async function runModel(args: {
  model: string;
  judgeModel: string;
  cases: Case[];
  apiKey: string;
  meter: Meter;
  sent: Outbox;
  refused: Set<string>;
  print: (line: string) => void;
}): Promise<ModelRun> {
  const { model, cases, meter, sent } = args;
  // Built here, so that it goes through the same replaced `fetch`.
  const judge = createAiClient({
    model: createAnthropic({ apiKey: args.apiKey })(args.judgeModel),
  });
  const jobs = cases.flatMap((c) =>
    Array.from({ length: c.runs }, (_, i) => ({ c, run: i + 1 }))
  );
  const servers = new Map<string, Promise<Server>>();
  const server = (business: string): Promise<Server> => {
    const known = servers.get(business);
    if (known) return known;
    const started = startServer(business, model, args.apiKey);
    servers.set(business, started);
    return started;
  };
  const prompts = new Map<string, string>();
  const results: CaseResult[] = [];
  let next = 0;

  async function one(index: number): Promise<CaseResult> {
    const { c, run } = jobs[index]!;
    const blank: CaseResult = {
      id: c.id,
      run,
      group: c.group,
      business: c.business,
      verdict: "not run",
      reasons: [],
      turns: [],
      saved: { stopped: false, tools: [] },
      calledModel: false,
      seconds: 0,
    };
    if (meter.stopped()) return blank;
    // An invented number of its own for every conversation.
    const phone = `9725000${String(10_000 + index)}`;
    if (c.request === "failed") args.refused.add(phone);
    const had = await converse(await server(c.business), sent, c, phone);
    const { instructions, ...kept } = had;
    // Cut off half way: neither passed nor failed.
    if (meter.stopped() && had.calledModel) return blank;
    if (instructions) prompts.set(c.business, instructions);
    const reasons = brokenFacts(c, had);
    let verdict: CaseResult["verdict"] = reasons.length ? "fail" : "pass";
    if (c.rubric && verdict === "pass") {
      const { contact } = businessOf(c.business);
      const judged = await judgeConversation(judge, {
        ...(contact ? { contact } : {}),
        rubric: c.rubric,
        instructions,
        turns: had.turns,
        saved: had.saved,
      });
      verdict = meter.stopped() ? "not judged" : judged.verdict;
      reasons.push(judged.reason);
    }
    return { ...blank, ...kept, verdict, reasons };
  }

  try {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        while (next < jobs.length) {
          const index = next++;
          results[index] = await one(index);
          if ((index + 1) % 25 === 0) {
            args.print(
              `  ${index + 1}/${jobs.length}, ${meter.spentUsd().toFixed(3)} USD so far`
            );
          }
        }
      })
    );
  } finally {
    for (const starting of servers.values()) {
      const { app, database } = await starting;
      await app.close();
      await database.drop().catch(() => {});
    }
  }
  return {
    results,
    instructions: createHash("sha256")
      .update(
        [...prompts]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([, p]) => p)
          .join("\n")
      )
      .digest("hex")
      .slice(0, 12),
  };
}
