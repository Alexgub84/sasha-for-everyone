/** The team of the first example business, for tests that need one. */
import { fileURLToPath } from "node:url";
import { loadBusinessConfig } from "@sasha/business-config";

export const EXAMPLE_TEAM = loadBusinessConfig({
  path: fileURLToPath(
    new URL("../../../../examples/garden-care.yaml", import.meta.url)
  ),
}).team;
