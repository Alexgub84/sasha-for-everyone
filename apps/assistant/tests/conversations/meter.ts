/**
 * Stands between the program and the AI provider: counts the money from the
 * usage the provider returns, and stops requests before the limit is passed.
 */
import { JUDGE_OPENING } from "./judge.js";
import { costOf, priceOf, type Usage } from "./prices.js";

/**
 * The longest answer asked for, thinking included. Money is reserved for this
 * much, so no answer can cost more than was set aside. The program itself asks
 * for up to 128,000, and a service may hold money for all of it.
 */
const MOST_OUTPUT = 4000;

export interface Meter {
  fetch: typeof fetch;
  /** Of everything, or of one model, or of the judge (`JUDGE`). */
  spentUsd(of?: string): number;
  requests(): number;
  /** Why no more requests are sent. */
  stopped(): "limit" | "refused" | null;
  /** What the provider said when it refused a request. */
  errors(): string[];
}

/** The judge's money is counted by itself, whatever its model. */
export const JUDGE = "judge";

const refusal = (message: string): Response =>
  new Response(
    JSON.stringify({
      type: "error",
      error: { type: "invalid_request_error", message },
    }),
    { status: 400, headers: { "content-type": "application/json" } }
  );

/** OpenRouter's name for a model: claude-haiku-5-5 is anthropic/claude-haiku-5.5. */
const openRouterName = (model: string): string =>
  `anthropic/${model.replace(/-(\d+)-(\d+)$/, "-$1.$2")}`;

export function createMeter(args: {
  limitUsd: number;
  network: typeof fetch;
  /** Another service with the same message format, in place of Anthropic. */
  baseUrl?: string;
}): Meter {
  const spent = new Map<string, number>();
  const errors: string[] = [];
  let reserved = 0;
  let requests = 0;
  const waiting: (() => void)[] = [];
  let stopped: ReturnType<Meter["stopped"]> = null;
  const total = (): number =>
    [...spent.values()].reduce((sum, n) => sum + n, 0);

  /** The program asks Anthropic by its own names; the service may differ. */
  const send = (
    input: Parameters<typeof fetch>[0],
    init: RequestInit | undefined,
    body: { model: string }
  ): Promise<Response> => {
    const base = args.baseUrl?.replace(/\/+$/, "");
    if (!base) {
      return args.network(input, { ...init, body: JSON.stringify(body) });
    }
    const renamed =
      new URL(base).host === "openrouter.ai"
        ? { ...body, model: openRouterName(body.model) }
        : body;
    return args.network(`${base}/messages`, {
      ...init,
      body: JSON.stringify(renamed),
    });
  };

  const metered: typeof fetch = async (input, init) => {
    const body = String(init?.body ?? "");
    const asked = JSON.parse(body) as { model: string; max_tokens?: number };
    if (asked.max_tokens !== undefined) {
      asked.max_tokens = Math.min(asked.max_tokens, MOST_OUTPUT);
    }
    const { model } = asked;
    const account = body.includes(JUDGE_OPENING) ? JUDGE : model;
    // A character is never less than a token: the reservation is on the high side.
    const reserve =
      (body.length * priceOf(model).cacheWrite +
        MOST_OUTPUT * priceOf(model).output) /
      1_000_000;
    // Requests in flight may cost less than was reserved: wait for them before
    // calling the money spent.
    while (
      !stopped &&
      reserved &&
      total() + reserved + reserve > args.limitUsd
    ) {
      await new Promise<void>((resume) => waiting.push(resume));
    }
    if (!stopped && total() + reserve > args.limitUsd) stopped = "limit";
    if (stopped) return refusal(`not sent: ${stopped}`);

    reserved += reserve;
    requests += 1;
    let cost = 0;
    try {
      const response = await send(input, init, asked);
      const answer = (await response
        .clone()
        .json()
        .catch(() => ({}))) as {
        usage?: Usage & { cost?: number };
        error?: { type?: string; message?: string };
      };
      // A service that says what it charged is believed over our price list.
      if (answer.usage) {
        cost = answer.usage.cost ?? costOf(model, answer.usage);
      }
      if (!response.ok) {
        const said = `${response.status} ${answer.error?.message ?? ""}`;
        errors.push(said);
        if (
          [401, 402, 403, 404].includes(response.status) ||
          /credit balance|billing/i.test(said)
        ) {
          stopped = "refused";
        }
      }
      return response;
    } catch (err) {
      // Given up on: the provider may still charge for it.
      cost = reserve;
      throw err;
    } finally {
      reserved -= reserve;
      spent.set(account, (spent.get(account) ?? 0) + cost);
      for (const resume of waiting.splice(0)) resume();
    }
  };

  return {
    fetch: metered,
    spentUsd: (of) => (of ? (spent.get(of) ?? 0) : total()),
    requests: () => requests,
    stopped: () => stopped,
    errors: () => errors,
  };
}
