export { escapeUntrusted } from "@sasha/db/our-tags";

/**
 * A value from outside (settings, memory, another system) as it goes into her
 * instructions: one JSON string on one line. No line of it can begin anything,
 * no tag can be written in it, and decoding gives it back as it was.
 */
export function quoted(value: string): string {
  return JSON.stringify(value).replace(
    /[<>\u0085\u2028\u2029\uFE64\uFE65\uFF1C\uFF1E]/g,
    (c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`
  );
}
