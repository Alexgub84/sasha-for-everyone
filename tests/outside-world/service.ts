/** What every fake service has in common, and the ways it can fail. */
import type { IncomingHttpHeaders } from "node:http";

export interface Request {
  method: string;
  url: URL;
  headers: IncomingHttpHeaders;
  raw: Buffer;
  body: unknown;
}

export interface Answer {
  status: number;
  headers?: Record<string, string>;
  /** An object is sent as JSON; text and bytes are sent as they are. */
  body?: unknown;
}

export type ErrorKind = "limit" | "refusal" | "overloaded" | "pair-limit";
export type Failure = ErrorKind | "broken" | { slowMs: number };

export interface Service {
  handles: (request: Request) => boolean;
  /** `undefined` when the service has no such address. */
  answer: (request: Request) => Answer | undefined;
  /** A kind a service does not tell apart is answered like "limit". */
  error: (kind: ErrorKind, request: Request) => Answer;
  takeFailure: (request: Request) => Failure | undefined;
  reset: () => void;
}

export function failures(): {
  failNext: (failure: Failure) => void;
  take: () => Failure | undefined;
  clear: () => void;
} {
  const queue: Failure[] = [];
  return {
    failNext: (failure) => queue.push(failure),
    take: () => queue.shift(),
    clear: () => {
      queue.length = 0;
    },
  };
}
