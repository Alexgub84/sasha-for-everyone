/**
 * The built assistant with one more module in its list, then started the real
 * way. It proves the one switch on the built program; no build holds it.
 */
import { addSuppression } from "@sasha/db/contact-suppressions";
import { jsonSchema } from "ai";
import { z } from "zod";
import { ALL_MODULES } from "../../apps/assistant/dist/modules/index.js";

/** What a careless error holds. */
const PRIVATE = "Failed query select 1 params: 972500000021,Dana";
const SILENCED = "972500000099";

ALL_MODULES.push({
  id: "sample",
  version: "1.0.0",
  dataSchema: z.object({}),
  promptOrder: 60,
  channels: ["customer"],
  toolNames: { customer: ["sample_tool"] },
  needs: {
    missing: () => (process.env.SAMPLE_KEY ? [] : ["SAMPLE_KEY"]),
  },
  systemPromptFragment: () => "## Sample",
  tools: () => ({
    sample_tool: {
      description: "A sample.",
      inputSchema: jsonSchema({ type: "object" }),
    },
  }),
  start: (shared) => {
    if (process.env.SAMPLE_CRASH) void Promise.reject(new Error(PRIVATE));
    return {
      intercept: async ({ message }) =>
        message.from === SILENCED ? "silence" : false,
      settle: async ({ message }) =>
        addSuppression(shared.db, message.from, "sample turn hook"),
      webhooks: [
        {
          url: "/webhook/sample",
          verify: (headers) => headers["x-sample"] === "signed",
          handle: async (raw) => {
            const { to } = JSON.parse(raw.toString("utf8"));
            await addSuppression(shared.db, "972500000098", "sample webhook");
            await shared.channelClient.sendMessage(`${to}@c.us`, "From sample");
          },
        },
      ],
      routes: (app) => {
        app.get("/sample/throws", async () => {
          throw new Error(PRIVATE);
        });
        app.post("/sample/jobs", async () => {
          await app.runJobs(new Date());
          return { ok: true };
        });
      },
      jobs: [
        {
          id: "sample-job",
          run: async () =>
            addSuppression(shared.db, "972500000097", "sample job"),
        },
      ],
    };
  },
});

await import("../../apps/assistant/dist/index.js");
