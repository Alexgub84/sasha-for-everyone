import { DatabaseError } from "@sasha/db/errors";
import { AiCallError } from "../services/ai/errors.js";

export interface SafeError {
  name: string;
  code?: string;
  /** Only for our own errors, whose words we wrote. */
  message?: string;
}

/**
 * The only form of an error that goes into a log. Another library's message can
 * quote a customer's words, their number or a password.
 */
export function safeError(err: unknown): SafeError {
  if (!(err instanceof Error)) return { name: "unknown" };
  const code = (err as { code?: unknown }).code;
  const ours = err instanceof DatabaseError || err instanceof AiCallError;
  return {
    name: err.name,
    ...(typeof code === "string" ? { code } : {}),
    ...(ours ? { message: err.message } : {}),
  };
}
