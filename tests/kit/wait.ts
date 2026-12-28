/** Wait for a condition, never for a fixed time. Returns what the check found. */
export async function waitFor<T>(
  what: string,
  check: () => T | Promise<T>,
  limitMs = 20_000
): Promise<NonNullable<T>> {
  const end = performance.now() + limitMs;
  for (;;) {
    const found = await check();
    if (found) return found as NonNullable<T>;
    if (performance.now() > end) {
      throw new Error(`Waited ${limitMs} ms and ${what} did not happen.`);
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
}
