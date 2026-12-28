/**
 * Every program of ours calls `requireNode()` before it does anything, so that a
 * copy on an older Node stops and says why instead of running. The version is
 * the one `engines` in this package.json asks for.
 */
import { readFileSync } from "node:fs";

/** What to tell a person when `running` does not fit `range`, or null. */
export function nodeRefusal(running: string, range: string): string | null {
  const floor = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(range)?.slice(1).map(Number);
  if (!floor) throw new Error(`cannot read the Node range "${range}"`);
  const [major, minor, patch] = running.split(".").map(Number);
  const fits =
    major === floor[0] &&
    (minor! > floor[1]! || (minor === floor[1] && patch! >= floor[2]!));
  return fits
    ? null
    : `This needs Node ${range.slice(1)} or a newer Node ${floor[0]}, and Node ${running} is running: run \`nvm use\` in the project folder, then try again.`;
}

export function requireNode(): void {
  const { engines } = JSON.parse(
    readFileSync(new URL("../package.json", import.meta.url), "utf8")
  ) as { engines: { node: string } };
  const refusal = nodeRefusal(process.versions.node, engines.node);
  if (!refusal) return;
  console.error(refusal);
  process.exit(1);
}
