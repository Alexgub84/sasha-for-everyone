/**
 * One small local server that plays every outside service. Calls arrive with the
 * address they were meant for, so the services answer as that address would.
 */
import { createServer, type IncomingMessage } from "node:http";
import { aiFake } from "./ai.js";
import { alertsFake } from "./alerts.js";
import { calendarFake } from "./calendar.js";
import type { Answer, Request, Service } from "./service.js";
import { voiceFake } from "./voice.js";
import { whatsappFake } from "./whatsapp.js";

export interface Call {
  service: string;
  method: string;
  url: string;
  body: unknown;
  status: number;
}

export interface OutsideWorld {
  url: string;
  ai: ReturnType<typeof aiFake>;
  whatsapp: ReturnType<typeof whatsappFake>;
  calendar: ReturnType<typeof calendarFake>;
  voice: ReturnType<typeof voiceFake>;
  alerts: ReturnType<typeof alertsFake>;
  calls: Call[];
  /** Calls no fake knows, and calls no test prepared. Reading empties the list. */
  takeProblems: () => string[];
  reset: () => void;
  close: () => Promise<void>;
}

async function read(incoming: IncomingMessage): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of incoming) chunks.push(chunk as Buffer);
  return Buffer.concat(chunks);
}

function parse(raw: Buffer): unknown {
  try {
    return JSON.parse(raw.toString("utf8"));
  } catch {
    return raw.toString("utf8");
  }
}

/** Addresses and keys can sit in a path or a query: neither is kept. */
const withoutSecrets = (url: URL): string =>
  `${url.origin}${url.pathname.replace(/\/bot[^/]+/, "/bot[hidden]")}`;

export async function startOutsideWorld(
  options: { now?: () => number } = {}
): Promise<OutsideWorld> {
  const now = options.now ?? Date.now;
  const calls: Call[] = [];
  let problems: string[] = [];
  const waiting = new Set<NodeJS.Timeout>();
  const problem = (text: string): void => {
    problems.push(text);
  };
  const services = {
    ai: aiFake(problem),
    whatsapp: whatsappFake(now, problem),
    calendar: calendarFake(),
    voice: voiceFake(problem),
    alerts: alertsFake(),
  };

  async function answer(
    request: Request
  ): Promise<{ service: string; answer: Answer } | undefined> {
    for (const [name, service] of Object.entries(services) as [
      string,
      Service,
    ][]) {
      if (!service.handles(request)) continue;
      const failure = service.takeFailure(request);
      if (failure === "broken") {
        return {
          service: name,
          answer: { status: 200, body: '{"cut off in the mid' },
        };
      }
      if (typeof failure === "object") {
        await new Promise<void>((resolve) => {
          const timer = setTimeout(resolve, failure.slowMs);
          timer.unref();
          waiting.add(timer);
        });
      }
      const result =
        typeof failure === "string"
          ? service.error(failure, request)
          : service.answer(request);
      return result && { service: name, answer: result };
    }
    return undefined;
  }

  const server = createServer(async (incoming, response) => {
    const raw = await read(incoming);
    const original = incoming.headers["x-original-url"];
    const url = new URL(String(original ?? "http://unknown.invalid"));
    const method = incoming.method ?? "GET";
    const request = {
      method,
      url,
      headers: incoming.headers,
      raw,
      body: parse(raw),
    };
    const found = await answer(request);
    if (!found) {
      problem(`a call no fake knows: ${method} ${withoutSecrets(url)}`);
      response.writeHead(599).end();
      return;
    }
    const { status, headers, body } = found.answer;
    calls.push({
      service: found.service,
      method,
      url: withoutSecrets(url),
      body: request.body,
      status,
    });
    const isText = typeof body === "string" || Buffer.isBuffer(body);
    response.writeHead(status, {
      "Content-Type": "application/json",
      ...headers,
    });
    response.end(isText || body === undefined ? body : JSON.stringify(body));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (address === null || typeof address !== "object") {
    throw new Error("the fake outside world did not start");
  }

  return {
    url: `http://127.0.0.1:${address.port}`,
    ...services,
    calls,
    takeProblems: () => problems.splice(0),
    reset() {
      problems = [];
      calls.length = 0;
      for (const timer of waiting) clearTimeout(timer);
      for (const service of Object.values(services)) service.reset();
    },
    close: () =>
      new Promise((resolve) => {
        for (const timer of waiting) clearTimeout(timer);
        server.closeAllConnections();
        server.close(() => resolve());
      }),
  };
}
