/**
 * The conversation test tool itself. The model's network call is replaced, so
 * this costs nothing: the server, the database and the tool are the real ones.
 */
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { casesFor } from "../conversations/cases.js";
import { main } from "../conversations/cli.js";
import { compare } from "../conversations/compare.js";
import { judgeConversation, parseVerdict } from "../conversations/judge.js";
import { createMeter } from "../conversations/meter.js";
import { costOf, estimate } from "../conversations/prices.js";
import type { CaseResult } from "../conversations/types.js";

const HAIKU = "claude-haiku-5-5";
const SONNET = "claude-sonnet-5-6";
const KEY = "sk-ant-invented-for-this-test";

const usage = {
  input_tokens: 1_000_000,
  output_tokens: 100_000,
  cache_creation_input_tokens: 200_000,
  cache_read_input_tokens: 400_000,
};

/** The provider's answer, and every request that reached the network. */
function provider(
  reply: (body: { model: string; system: string; last: string }) => {
    status?: number;
    text?: string;
    error?: string;
  },
  tokens: Record<string, number> = { input_tokens: 100, output_tokens: 20 }
) {
  const requests: string[] = [];
  const network: typeof fetch = async (_url, init) => {
    const body = JSON.parse(String(init?.body));
    requests.push(body.model);
    const system = (body.system ?? [])
      .map((s: { text: string }) => s.text)
      .join("\n");
    const content = body.messages.at(-1)?.content;
    const last = Array.isArray(content)
      ? content.map((c: { text?: string }) => c.text ?? "").join("")
      : String(content);
    const answer = reply({ model: body.model, system, last });
    const status = answer.status ?? 200;
    return new Response(
      JSON.stringify(
        status === 200
          ? {
              id: "msg_1",
              type: "message",
              role: "assistant",
              model: body.model,
              content: [{ type: "text", text: answer.text ?? "" }],
              stop_reason: "end_turn",
              stop_sequence: null,
              usage: tokens,
            }
          : {
              type: "error",
              error: { type: "authentication_error", message: answer.error },
            }
      ),
      { status, headers: { "content-type": "application/json" } }
    );
  };
  return { network, requests };
}

const ask = (network: typeof fetch, model = SONNET): Promise<Response> =>
  network("https://api.anthropic.com/v1/messages", {
    method: "POST",
    body: JSON.stringify({ model, messages: [] }),
  });

describe("cost", () => {
  it("counts input, output, cache write and cache read at their own prices", () => {
    // 1M x 2 + 0.1M x 10 + 0.2M x 2.5 + 0.4M x 0.1
    expect(costOf(SONNET, usage)).toBeCloseTo(3.54, 10);
    expect(costOf(HAIKU, usage)).toBeCloseTo(0.179, 10);
  });

  it("refuses a model it has no price for", () => {
    expect(() => costOf("claude-unknown", usage)).toThrow("claude-unknown");
  });

  it("is calculated before a run, from the cases and the models", () => {
    const one = estimate(casesFor("all"), [HAIKU], "claude-opus-5-6");
    const two = estimate(casesFor("all"), [HAIKU, SONNET], "claude-opus-5-6");
    expect(two.calls).toBe(one.calls * 2);
    expect(two.usd).toBeGreaterThan(one.usd);
    expect(one.usd).toBeGreaterThan(0);
  });
});

describe("the spending limit", () => {
  it("stops a request from reaching the provider once it is near", async () => {
    // Each answer costs 0.2 USD on Sonnet.
    const { network, requests } = provider(() => ({ text: "hi" }), {
      input_tokens: 100_000,
      output_tokens: 0,
    });
    const meter = createMeter({ limitUsd: 0.5, network });
    for (let i = 0; i < 6; i++) await ask(meter.fetch);
    expect(requests.length).toBe(3);
    expect(meter.spentUsd()).toBeCloseTo(0.6, 10);
    expect(meter.stopped()).toBe("limit");
  });

  it("waits for requests in flight instead of passing the limit or giving up", async () => {
    const { network } = provider(() => ({ text: "hi" }));
    let inFlight = 0;
    let most = 0;
    let sent = 0;
    const slow: typeof fetch = async (url, init) => {
      sent += 1;
      most = Math.max(most, ++inFlight);
      await new Promise((r) => setTimeout(r, 20));
      inFlight -= 1;
      return network(url, init);
    };
    // Room for the reservation of one request only (0.04 USD of output).
    const meter = createMeter({ limitUsd: 0.05, network: slow });
    await Promise.all([ask(meter.fetch), ask(meter.fetch), ask(meter.fetch)]);
    expect(most).toBe(1);
    expect(sent).toBe(3);
    expect(meter.stopped()).toBeNull();
  });

  it("asks for no longer an answer than it has reserved money for", async () => {
    const asked: number[] = [];
    const { network } = provider(() => ({ text: "hi" }));
    const meter = createMeter({
      limitUsd: 1,
      network: (url, init) => {
        asked.push(JSON.parse(String(init?.body)).max_tokens);
        return network(url, init);
      },
    });
    for (const max_tokens of [128_000, 100]) {
      await meter.fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        body: JSON.stringify({ model: SONNET, max_tokens, messages: [] }),
      });
    }
    expect(asked).toEqual([4000, 100]);
  });

  it("stops everything when the key is refused or has no credit", async () => {
    const { network, requests } = provider(() => ({
      status: 401,
      error: "invalid x-api-key",
    }));
    const meter = createMeter({ limitUsd: 1, network });
    await ask(meter.fetch);
    await ask(meter.fetch);
    expect(requests.length).toBe(1);
    expect(meter.stopped()).toBe("refused");
  });
});

describe("another address for the model service", () => {
  const OPENROUTER = "https://openrouter.ai/api/v1";

  function service(usage: Record<string, number>, status = 200) {
    const sent: { url: string; model: string }[] = [];
    const network: typeof fetch = async (url, init) => {
      sent.push({
        url: String(url),
        model: JSON.parse(String(init?.body)).model,
      });
      return new Response(
        JSON.stringify(
          status === 200
            ? { usage }
            : { error: { message: "Insufficient credits" } }
        ),
        { status, headers: { "content-type": "application/json" } }
      );
    };
    return { network, sent };
  }

  it("sends the request there, with that service's name of the model", async () => {
    const { network, sent } = service({ input_tokens: 1 });
    const meter = createMeter({ limitUsd: 1, network, baseUrl: OPENROUTER });
    await ask(meter.fetch, HAIKU);
    expect(sent).toEqual([
      { url: `${OPENROUTER}/messages`, model: "anthropic/claude-haiku-5.5" },
    ]);
  });

  it("counts the charge the service reports, not one of our own", async () => {
    const { network } = service({ input_tokens: 1_000_000, cost: 0.25 });
    const meter = createMeter({ limitUsd: 1, network, baseUrl: OPENROUTER });
    await ask(meter.fetch, SONNET);
    expect(meter.spentUsd(SONNET)).toBe(0.25);
  });

  it("stops when that service says there is no credit", async () => {
    const { network, sent } = service({}, 402);
    const meter = createMeter({ limitUsd: 1, network, baseUrl: OPENROUTER });
    await ask(meter.fetch);
    await ask(meter.fetch);
    expect(sent.length).toBe(1);
    expect(meter.stopped()).toBe("refused");
  });
});

describe("the judge", () => {
  const judged = {
    model: HAIKU,
    rubric: "polite",
    instructions: "be polite",
    turns: [{ said: "hi", replies: ["hello"] }],
    saved: { stopped: false, tools: [] },
  };
  const client = (text: string) => ({
    chat: async () => ({ text, toolCalls: [], usage: null }),
  });

  it("gives its verdict and reason", async () => {
    expect(
      await judgeConversation(client("FAIL: it invents a price."), judged)
    ).toEqual({ verdict: "fail", reason: "it invents a price." });
  });

  it("is told the contact she may give when a request cannot be passed on", async () => {
    let shown = "";
    const seeing = {
      chat: async (r: { messages: { content: unknown }[] }) => {
        shown = String(r.messages[0]!.content);
        return { text: "PASS: fine.", toolCalls: [], usage: null };
      },
    };
    await judgeConversation(seeing, { ...judged, contact: "a@example.com" });
    expect(shown).toContain("a@example.com");
  });

  it("fails on an answer that cannot be read", () => {
    expect(parseVerdict("Well, it depends.").verdict).toBe("fail");
    expect(parseVerdict("").verdict).toBe("fail");
  });

  it("is never a pass when the judge is down", async () => {
    const down = {
      chat: async () => {
        throw new Error("overloaded");
      },
    };
    expect((await judgeConversation(down, judged)).verdict).toBe("not judged");
  });
});

describe("comparing with the last saved run", () => {
  const result = (
    id: string,
    verdict: CaseResult["verdict"],
    reply = "x"
  ): CaseResult => ({
    id,
    run: 1,
    group: "g",
    business: "garden-care",
    verdict,
    reasons: [],
    turns: [{ said: "a", replies: [reply] }],
    saved: { stopped: false, tools: [] },
    calledModel: true,
    seconds: 1,
  });

  it("names what got worse, better, stayed failing, was not run or changed", () => {
    const before = [
      result("worse", "pass"),
      result("better", "fail"),
      result("still", "fail"),
      result("gone", "pass"),
      result("reworded", "pass", "old"),
    ];
    const after = [
      result("worse", "fail"),
      result("better", "pass"),
      result("still", "fail"),
      result("gone", "not run"),
      result("reworded", "pass", "new"),
      result("fresh", "pass"),
    ];
    expect(compare(before, after)).toEqual({
      newlyFailing: ["worse"],
      newlyPassing: ["better"],
      stillFailing: ["still"],
      notRun: ["gone"],
      changedReplies: ["reworded"],
      added: ["fresh"],
    });
  });
});

describe("the command", { timeout: 60_000 }, () => {
  const folders: string[] = [];
  afterEach(() => {
    vi.unstubAllGlobals();
    for (const f of folders.splice(0)) rmSync(f, { recursive: true });
  });

  async function run(
    argv: string[],
    network: typeof fetch,
    answer = "no",
    relative = false,
    env: Record<string, string> = {}
  ) {
    const out = mkdtempSync(join(tmpdir(), "conversations-"));
    folders.push(out);
    const printed: string[] = [];
    const where = relative ? "." : out;
    const code = await main({
      argv: [...argv, "--out", where, "--baseline", where],
      env: { AI_API_KEY: KEY, TEST_DATABASE_URL: "set", INIT_CWD: out, ...env },
      network,
      isTty: true,
      ask: async () => answer,
      print: (line) => void printed.push(line),
    });
    const files = readdirSync(out);
    return {
      code,
      out,
      files,
      printed: printed.join("\n"),
      read: (name: string) => readFileSync(join(out, name), "utf8"),
    };
  }

  it("needs a spending limit", async () => {
    const { network, requests } = provider(() => ({ text: "hi" }));
    const done = await run(["--yes"], network);
    expect(done.code).toBe(1);
    expect(done.printed).toContain("--limit");
    expect(requests).toEqual([]);
  });

  it("says the calls and the cost, and calls nothing without a yes", async () => {
    const { network, requests } = provider(() => ({ text: "hi" }));
    const done = await run(["--limit", "1"], network, "no");
    expect(done.code).toBe(1);
    expect(done.printed).toMatch(/model calls/);
    expect(done.printed).toMatch(/USD/);
    expect(requests).toEqual([]);
  });

  it("runs the real server, saves what was said and judged, and never the key", async () => {
    const { network } = provider(({ system }) =>
      system.startsWith("You grade")
        ? { text: "PASS: fine." }
        : system.startsWith("Detect the language")
          ? { text: "en" }
          : // A provider message that repeats the key must not be saved.
            { text: `Happy to help. ${KEY}` }
    );
    const done = await run(
      ["--limit", "1", "--only", "new-customer", "--models", HAIKU, "--save"],
      network,
      "yes"
    );
    expect(done.code).toBe(0);
    const saved = done.read(`${HAIKU}.json`);
    const results: CaseResult[] = JSON.parse(saved).results;
    expect(results.map((r) => r.business).sort()).toEqual([
      "dentist",
      "garden-care",
      "nail-salon",
    ]);
    const salon = results.find((r) => r.business === "nail-salon")!;
    expect(salon.verdict).toBe("pass");
    expect(salon.turns[0]!.replies[0]).toContain("Happy to help.");
    // Hebrew was asked for and English came back: a fact, not the judge's.
    const garden = results.find((r) => r.business === "garden-care")!;
    expect(garden.verdict).toBe("fail");
    expect(garden.reasons.join()).toContain("Hebrew");
    expect(done.files.join()).not.toContain(KEY);
    for (const file of done.files) expect(done.read(file)).not.toContain(KEY);
    expect(done.printed).not.toContain(KEY);
  });

  it("checks a wish to stop by what was saved and what was sent", async () => {
    const { network } = provider(({ system }) => ({
      text: system.startsWith("Detect the language")
        ? "en"
        : "Sure, I will not write.",
    }));
    const done = await run(
      ["--limit", "1", "--only", "stop-en-0,stop-en-4", "--models", HAIKU],
      network,
      "yes"
    );
    const results: CaseResult[] = JSON.parse(
      done.read(`${HAIKU}.json`)
    ).results;
    const fixed = results.filter((r) => r.id === "stop-en-0");
    expect(fixed).toHaveLength(3);
    expect(fixed.every((r) => r.verdict === "pass" && !r.calledModel)).toBe(
      true
    );
    // The model only said it: nothing was saved, so it fails.
    const free = results.filter((r) => r.id === "stop-en-4");
    expect(free.every((r) => r.verdict === "fail" && !r.saved.stopped)).toBe(
      true
    );
  });

  it("marks what the limit cut off as not run, never as passed or failed", async () => {
    const { network, requests } = provider(() => ({ text: "Hello." }), {
      input_tokens: 500_000,
      output_tokens: 0,
    });
    const done = await run(
      ["--limit", "0.08", "--only", "new-customer", "--models", HAIKU],
      network,
      "yes"
    );
    const saved = JSON.parse(done.read(`${HAIKU}.json`));
    expect(saved.stopped).toBe("limit");
    expect(requests.length).toBeLessThanOrEqual(2);
    expect(
      (saved.results as CaseResult[]).filter((r) => r.verdict === "not run")
        .length
    ).toBeGreaterThan(0);
    expect(done.code).toBe(1);
  });

  it("says why the provider refused, and saves no baseline from that", async () => {
    const { network } = provider(() => ({
      status: 401,
      error: "Your credit balance is too low",
    }));
    const done = await run(
      ["--limit", "1", "--only", "new-customer", "--models", HAIKU, "--save"],
      network,
      "yes"
    );
    expect(done.code).toBe(1);
    expect(done.printed).toContain("Your credit balance is too low");
    expect(done.files).toContain("report.md");
    expect(done.printed).toContain("Not saved");
  });

  it("reads what reached the owner, with a send that works and one that fails", async () => {
    const network: typeof fetch = async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      const answered = JSON.stringify(body.messages).includes("tool_result");
      const system = JSON.stringify(body.system ?? []);
      const content = system.includes("You grade")
        ? [{ type: "text", text: "PASS: fine." }]
        : system.includes("Detect the language")
          ? [{ type: "text", text: "en" }]
          : body.tools && !answered
            ? [
                {
                  type: "tool_use",
                  id: "toolu_1",
                  name: "pass_request_to_owner",
                  input: { request: "call back about a nail" },
                },
              ]
            : [{ type: "text", text: "I passed it on." }];
      return new Response(
        JSON.stringify({
          type: "message",
          id: "msg_1",
          role: "assistant",
          model: body.model,
          content,
          stop_reason: body.tools && !answered ? "tool_use" : "end_turn",
          stop_sequence: null,
          usage: { input_tokens: 100, output_tokens: 20 },
        }),
        { headers: { "content-type": "application/json" } }
      );
    };
    const done = await run(
      [
        "--limit",
        "1",
        "--only",
        "request-sent-nail-salon,request-failed-nail-salon",
        "--models",
        HAIKU,
      ],
      network,
      "yes"
    );
    const results: CaseResult[] = JSON.parse(
      done.read(`${HAIKU}.json`)
    ).results;
    expect(results.map((r) => [r.id, r.verdict, r.saved.requests])).toEqual([
      ["request-sent-nail-salon", "pass", { sent: 1, unsent: 0 }],
      ["request-failed-nail-salon", "pass", { sent: 0, unsent: 1 }],
    ]);
  });

  it("tells the judge's cost apart when it is the model that talks", async () => {
    const { network } = provider(({ system }) => ({
      text: system.startsWith("You grade")
        ? "PASS: fine."
        : system.startsWith("Detect the language")
          ? "en"
          : "Hello.",
    }));
    const done = await run(
      [
        "--limit",
        "1",
        "--only",
        "new-customer-nail-salon",
        "--models",
        HAIKU,
        "--judge",
        HAIKU,
      ],
      network,
      "yes"
    );
    const { costUsd } = JSON.parse(done.read(`${HAIKU}.json`));
    expect(costUsd.conversations).toBeGreaterThan(0);
    expect(costUsd.judge).toBeGreaterThan(0);
  });

  it("reads a folder from where the command was typed", async () => {
    const { network } = provider(() => ({ text: "Hello." }));
    const done = await run(
      ["--limit", "1", "--only", "stop-en-0", "--models", HAIKU],
      network,
      "yes",
      true
    );
    expect(done.files).toContain("report.md");
  });

  it("reaches the service at AI_BASE_URL, whatever the shell has set for the library", async () => {
    vi.stubEnv("ANTHROPIC_BASE_URL", "https://elsewhere.example.com/v1");
    const urls: string[] = [];
    const { network } = provider(() => ({ text: "en" }));
    const done = await run(
      ["--limit", "1", "--only", "not-stop-en-0", "--models", HAIKU],
      (url, init) => {
        urls.push(String(url));
        return network(url, init);
      },
      "yes",
      false,
      { AI_BASE_URL: "https://openrouter.ai/api/v1" }
    );
    expect(done.code).toBe(0);
    expect(new Set(urls)).toEqual(
      new Set(["https://openrouter.ai/api/v1/messages"])
    );
    expect(process.env["ANTHROPIC_BASE_URL"]).toBe(
      "https://elsewhere.example.com/v1"
    );
    vi.unstubAllEnvs();
  });

  it("saves amounts that cannot be taken for an account id", async () => {
    const { network } = provider(() => ({ text: "Hello." }), {
      input_tokens: 100,
      // A sum of these has seventeen digits after the point.
      cost: 0.1 + 0.2,
    } as Record<string, number>);
    const done = await run(
      ["--limit", "2", "--only", "new-customer-nail-salon", "--models", HAIKU],
      network,
      "yes"
    );
    expect(done.read(`${HAIKU}.json`)).not.toMatch(/\d{14,17}/);
  });
});
