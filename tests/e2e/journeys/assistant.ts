/**
 * The built assistant with one of the example businesses, started as in
 * production, and what a journey reads back: what the model was given, what
 * WhatsApp received and when a message has been dealt with.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "vitest";
import { MADE_UP } from "../../outside-world/made-up.js";
import { ROOT, type Program } from "../../kit/programs.js";
import { startSystem, type System } from "../../kit/system.js";

export type Business = "garden-care" | "nail-salon" | "dentist";

/** The owner of each example business, and the language of its templates. */
export const OWNERS: Record<Business, { phone: string; templates: string }> = {
  "garden-care": { phone: "972500000001", templates: "he" },
  "nail-salon": { phone: "972500000031", templates: "en_US" },
  dentist: { phone: "972500000051", templates: "he" },
};

export interface AssistantOptions {
  /** A change to the business's settings file. */
  settings?: (yaml: string) => string;
  /** Environment settings, over the usual ones. */
  env?: Record<string, string>;
}

export function assistantProgram(
  business: Business,
  options: AssistantOptions = {}
): Program {
  const path = `examples/${business}.yaml`;
  const changed = (change: (yaml: string) => string): string =>
    Buffer.from(change(readFileSync(join(ROOT, path), "utf8"))).toString(
      "base64"
    );
  return {
    name: "assistant",
    entry: "apps/assistant/dist/index.js",
    env: {
      BUSINESS_CONFIG_PATH: path,
      ...(options.settings
        ? { BUSINESS_CONFIG_B64: changed(options.settings) }
        : {}),
      AI_API_KEY: "made-up-anthropic-key",
      META_WA_TOKEN: MADE_UP.META_ACCESS_TOKEN,
      META_WEBHOOK_VERIFY_TOKEN: MADE_UP.META_VERIFY_TOKEN,
      // Short, so that each message is its own turn without a long wait.
      INBOUND_DEBOUNCE_MS: "50",
      ...options.env,
    },
  };
}

/** Started with the examples' owner template approved: every notice uses it. */
export async function startAssistant(
  business: Business,
  options: AssistantOptions = {}
): Promise<System> {
  const system = await startSystem({
    programs: [assistantProgram(business, options)],
  });
  system.world.whatsapp.approveTemplate(
    "example_owner_update",
    // A settings file outside `Business` names no language, which means "he".
    OWNERS[business]?.templates ?? "he",
    1
  );
  return system;
}

/** Every message taken has been dealt with: sent, saved and recorded. */
export async function settled(system: System): Promise<void> {
  await system.waitFor("every message to be dealt with", async () => {
    const open = await system.rows(
      "select 1 from inbound_messages where done_at is null"
    );
    return open.length === 0;
  });
}

/** Waits for words in the log: a line can arrive after the answer it is about. */
export async function logged(system: System, words: string): Promise<void> {
  await system.waitFor(`"${words}" in the log`, () =>
    system.output().includes(words)
  );
}

export async function say(
  system: System,
  phone: string,
  text: string
): Promise<void> {
  expect(await system.whatsapp.customerSays(phone, text)).toBe(200);
  await settled(system);
}

/** The words sent to a number, in order. A template gives its one value. */
export function sentTo(system: System, phone: string): string[] {
  return system.world.whatsapp.sentTo(phone).map((message) => {
    if (message.type !== "template") return message.text;
    const { template } = message.payload as {
      template: { components: { parameters: { text: string }[] }[] };
    };
    return template.components[0]!.parameters[0]!.text;
  });
}

interface Blocks {
  text?: string;
}

export interface Given {
  instructions: string;
  tools: string[];
  /** The conversation as the model read it. */
  messages: { role: string; text: string }[];
}

/** What the model was given, one entry for each call it answered. */
export function given(system: System): Given[] {
  const words = (content: string | Blocks[]): string =>
    typeof content === "string"
      ? content
      : content.map((block) => block.text ?? "").join("\n");
  return system.world.calls
    .filter((call) => call.service === "ai")
    .map((call) => {
      const body = call.body as {
        system?: Blocks[];
        tools?: { name: string }[];
        messages: { role: string; content: string | Blocks[] }[];
      };
      return {
        instructions: words(body.system ?? []),
        tools: (body.tools ?? []).map((tool) => tool.name),
        messages: body.messages.map((m) => ({
          role: m.role,
          text: words(m.content),
        })),
      };
    });
}

/** The customer's words in one message the model read, without what we add. */
export const customerWords = (text: string): string =>
  [...text.matchAll(/<user_message>([\s\S]*?)<\/user_message>/g)]
    .map((match) => match[1])
    .join("\n");

export const conversation = (
  system: System
): Promise<Record<string, unknown>[]> =>
  system.rows(
    "select role, content, session_key, conversation_id from session_messages order by id"
  );
