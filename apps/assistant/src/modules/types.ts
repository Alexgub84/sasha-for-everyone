import type { IncomingHttpHeaders } from "node:http";
import type { z } from "zod";
import type { ToolSet } from "ai";
import type { Edits, Instruction } from "../conversation/instruction.js";
import type { FastifyInstance } from "fastify";
import type { DbClient } from "@sasha/db/client";
import type {
  BusinessConfig,
  TeamDirectory,
  TeamRole,
} from "@sasha/business-config";
import type { AppConfig } from "../config.js";
import type { IncomingMessage } from "../conversation/types.js";
import type { BotInstance } from "../instances/types.js";
import type { AiResponse } from "../services/ai/types.js";
import type { ICountedAiClient } from "../services/ai-call-log.js";
import type { IChannelClient } from "../services/channel/types.js";
import type { IClientStore } from "../services/client-store/types.js";
import type { ISessionStore, Session } from "../services/session/types.js";

/** Who is on the other side of a conversation. */
export type ChannelKind = "customer" | "owner" | "worker";

export type Lang =
  | "en"
  | "he"
  | "ar"
  | "ru"
  | "ti"
  | "am"
  | "tl"
  | "th"
  | "ro"
  | "zh";
export type Channel =
  | { type: "whatsapp_dm" }
  | { type: "whatsapp_group"; groupId: string };

export interface PinoLike {
  debug(o: object, m: string): void;
  info(o: object, m: string): void;
  warn(o: object, m: string): void;
  error(o: object, m: string): void;
}

export interface BotModuleContext<TData, TServices = Record<string, unknown>> {
  data: TData;
  /** The business's own texts, for `render` of an editable entry. */
  edits?: Edits;
  services: TServices;
  lang: Lang;
  channel: Channel;
  /** The handler always sets it; unset reads as a customer. */
  audience?: ChannelKind;
  feBaseUrl?: string;
  log: PinoLike;
  /**
   * Current wall-clock instant for this turn. Modules that reason about
   * "today / tomorrow / next working day" (e.g. booking-flow) must read this
   * instead of calling new Date() at module construction time. Handler passes
   * `new Date(msg.timestamp)` per turn; quality runner passes per-scenario
   * fixed values for determinism.
   */
  now?: Date;
  /**
   * What the sender wrote this turn, as received. A tool that acts only on the
   * person's own words (a yes, a text to keep word for word) reads it.
   */
  userText?: string;
  /**
   * Sender's phone number (WhatsApp `from`). Threaded by the handler so
   * prompts/tools can echo it back to the user — e.g. a specialist-referral
   * module proposing a callback at this number. Optional because quality
   * scenarios and lower-level prompt unit tests run without a real sender;
   * prompts must degrade gracefully (ask the user for a number) when absent.
   */
  userPhone?: string;
  /** How the Hebrew speaks to and about the assistant. Unset reads as feminine. */
  selfGender?: "feminine" | "masculine";
  /** Who works in the business: modules ask it for phones and names. */
  team: TeamDirectory;
}

export interface QualityScenario {
  id: string;
  lang: Lang;
  turns: { user: string }[];
  hardAssertions: {
    replyMatches?: RegExp[];
    replyNotMatches?: RegExp[];
    toolCallsInclude?: string[];
    toolCallsExclude?: string[];
    noErrorPhrases?: boolean;
  };
  softAssertions?: {
    expectedTopicKeywords?: string[];
    expectedToolCallCount?: number;
  };
  regression?: string;
  /**
   * ISO 8601 wall-clock instant used as "now" when the runner builds the
   * system prompt and tool ctx for this scenario. Required when the module
   * under test reasons about today/tomorrow (e.g. booking-flow). When
   * omitted the runner falls back to leaving `now` undefined so the
   * scenario tests time-independent behaviour.
   */
  now?: string;
  /**
   * Rubric graded by a cheap model after the transcript finishes (the
   * runner's `judgeClient`). Use for persona/tone expectations that an exact
   * regex pins to one phrasing; keep regex assertions for hard negatives
   * (leaks, forbidden words, script) and for tool expectations. With no judge
   * client configured the rubric is reported as SKIPPED, never failed, so a
   * run without an API key stays green.
   */
  judge?: { rubric: string };
  /**
   * "auto" (default): model decides whether to call a tool each step.
   * "required": every turn must produce at least one tool call before
   *   the final assistant text. Use when the scenario specifically tests
   *   that the model is grounded in tool output (e.g. booking confirmation
   *   must invoke book_meeting before claiming success).
   */
  toolChoice?: "auto" | "required" | "none";
  /**
   * Sender's WhatsApp number for this scenario, threaded into the tool ctx as
   * `userPhone`. Required for any scenario exercising a tool that identifies
   * the caller by their number (e.g. `check_my_meeting`). When omitted the
   * runner leaves `userPhone` undefined, matching a prompt-only run.
   */
  userPhone?: string;
  /**
   * Sender's role for this scenario, resolved by the quality runner to
   * `business.team.phonesWithRole(role)[0]` when `userPhone` is absent —
   * lets a module's scenarios declare "I run as an admin/worker" without
   * holding a phone literal. Ignored once `userPhone` is set.
   */
  userRole?: TeamRole;
}

export interface Turn {
  message: IncomingMessage;
  session: Session;
  instance: BotInstance;
}

/** What a started module is given. */
export interface Shared {
  /**
   * Read at every use: the settings in force now. In a turn hook the message's
   * own are `turn.instance.business`, and these may be newer.
   */
  current(): { business: BusinessConfig; team: TeamDirectory };
  db: DbClient;
  channelClient: IChannelClient;
  /** Counted and recorded: each call says whose conversation it is. */
  aiClient: ICountedAiClient;
  sessionStore: ISessionStore;
  clientStore: IClientStore;
  log: PinoLike;
}

/** What a module does beyond words and tools. Used only while it is on. */
export interface ModuleRuntime {
  /**
   * "handled": the module answered the message, the turn ends. "silence": the
   * conversation is someone else's; the message is recorded and she says
   * nothing. Asked for messages without words too.
   */
  intercept?(turn: Turn): Promise<false | "handled" | "silence">;
  prepare?(turn: Turn): Promise<{
    /** Added to this module's own services, for its tools. */
    services?: Record<string, unknown>;
    addendum?: { en: string; he: string };
  }>;
  /** After the model answered and the reply was sent. */
  settle?(
    turn: Turn,
    response: AiResponse,
    services: Record<string, unknown>
  ): Promise<void>;
  webhooks?: readonly ModuleWebhook[];
  /** Addresses that are not webhooks: 404 while the module is off. */
  routes?(app: FastifyInstance): void;
  /** Timed work. */
  jobs?: readonly { id: string; run(now: Date): Promise<void> }[];
}

export interface ModuleWebhook {
  url: string;
  /** The answer to a sender's check of the address, or null to refuse it. */
  handshake?(query: Record<string, unknown>): string | null;
  /** The signature over the bytes as they arrived. */
  verify(headers: IncomingHttpHeaders, raw: Buffer): boolean;
  handle(raw: Buffer): Promise<void>;
}

/**
 * One ability of the assistant. It is switched on by its block under `modules`
 * in the settings (`enabled: false` switches it off again), or is `required`.
 * A module that is off adds nothing.
 */
export interface BotModule<
  TData = unknown,
  TServices = Record<string, unknown>,
> {
  id: string;
  version: string;
  dataSchema: z.ZodType<TData>;
  required?: boolean;
  /**
   * Every word it puts before the model, each written here once and rendered
   * from here: its `texts.ts`. In the order she reads them.
   */
  instructions?: readonly Instruction[];
  promptOrder: number;
  /** Whose conversations it takes part in. */
  channels: readonly ChannelKind[];
  /** Its tools for each audience. A tool not named here is never offered. */
  toolNames: Partial<Record<ChannelKind, readonly string[]>>;
  /**
   * Slices of this module. A part is on only while this one is, reads this
   * one's block and receives its services.
   */
  parts?: readonly BotModule[];
  /** For a part: a boolean in the lead's block, default true, for it alone. */
  setting?: string;
  needs?: {
    /** Modules that must be on for this one to be on. */
    modules?: readonly string[];
    /** The names of the settings it needs and does not have. */
    missing(config: AppConfig, business: BusinessConfig): string[];
  };

  /**
   * Builds clients, nothing outside the program: it runs also while the module
   * is off, so that switching it on needs no restart.
   */
  start?(shared: Shared): ModuleRuntime;

  systemPromptFragment(ctx: BotModuleContext<TData, TServices>): string | null;
  urlRules?(ctx: BotModuleContext<TData, TServices>): string | null;
  /**
   * Per-turn, VOLATILE context (clock time, anything that changes between two
   * consecutive turns). Appended by the handler to the last user message in a
   * `<turn_context>` block — never to the system prompt, which carries the
   * first prompt-cache breakpoint and must stay byte-identical across the
   * turns of a conversation. Return null when nothing to add.
   */
  turnContext?(ctx: BotModuleContext<TData, TServices>): string | null;
  tools?(ctx: BotModuleContext<TData, TServices>): ToolSet;
  qualityScenarios?: QualityScenario[];
}

export function defineModule<TData, TServices = Record<string, unknown>>(
  m: BotModule<TData, TServices>
): BotModule<TData, TServices> {
  return m;
}
