import { readFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import type { z } from "zod";
import { rawBusinessConfigSchema, type RawBusinessConfig } from "./schema.js";
import { issueLines, settingName, WHOLE_FILE_EXAMPLE } from "./errors.js";
import { readYaml, YamlFault } from "./yaml-file.js";
import {
  createTeamDirectory,
  type TeamDirectory,
  type TeamMember,
} from "./team.js";
import { SUPPORTED_LANGS, type SupportedLang } from "./langs.js";

export { SUPPORTED_LANGS };
export type { SupportedLang };

export interface ChannelTemplates {
  ownerUpdate: string;
  alert: string;
  meetingReminder: string;
}

export interface AssistantIdentity {
  name: { he: string; en: string };
  selfGender: "feminine" | "masculine" | "neutral";
}

export interface BusinessConfig {
  id: string;
  displayName: { en: string; he: string };
  defaultLang: "en" | "he" | "ar" | "zh" | "am" | "ti";
  brandVoice: string;
  enabledModules: Map<string, unknown>;
  supportedLangs?: SupportedLang[];
  unsupportedLangMessage?: string;
  voicePleaseTypeMessage?: { he: string; en: string };
  team: TeamDirectory;
  channel: { templates: ChannelTemplates; templateLang?: string };
  brandName?: string;
  /** Where a customer can reach the business directly. */
  contact?: string;
  /** IANA zone, checked at load. */
  timezone: string;
  modelTimeLimits: { perCallSeconds: number; totalSeconds: number };
  event?: {
    title?: { en: string; he: string };
    description?: { en: string; he: string };
    pageUrl?: string;
    welcomeMessage?: string;
    followUpMeeting?: {
      name: { en: string; he: string };
      durationMinutes: number;
    };
  };
  /** Local hours of the customer reminders and the owner summary. */
  eveningNotifications: { reminderHour: number; summaryHour: number };
  ownerChannel?: { displayName?: { en: string; he: string } };
  workerChannel?: {
    displayName?: { en: string; he: string };
    register?: { en: string; he: string };
  };
  assistant?: AssistantIdentity;
  /** The file as written, as an object: what is saved in the database. */
  document: Record<string, unknown>;
}

export interface BusinessConfigSource {
  b64?: string;
  path?: string;
}

export class BusinessConfigError extends Error {
  /** One line per wrong setting, without the path or the value it came from. */
  readonly faults: readonly string[];
  /** The module blocks as written, when the file could be read at all. */
  readonly modules: Record<string, unknown> | undefined;

  constructor(
    message: string,
    faults: readonly string[],
    modules?: Record<string, unknown>
  ) {
    super(message);
    this.faults = faults;
    this.modules = modules;
  }
}

/** Removes the settings nobody knows. True when there was any. */
function dropUnknown(
  raw: unknown,
  issues: readonly z.core.$ZodIssue[],
  ignored: string[]
): boolean {
  let dropped = false;
  for (const issue of issues) {
    if (issue.code !== "unrecognized_keys") continue;
    let holder = raw as Record<PropertyKey, unknown>;
    for (const part of issue.path) {
      holder = holder[part] as Record<PropertyKey, unknown>;
    }
    for (const key of issue.keys) {
      delete holder[key];
      ignored.push(settingName([...issue.path, key]));
      dropped = true;
    }
  }
  return dropped;
}

/** The `modules` of a file whose other settings may be wrong. */
function writtenModules(raw: unknown): Record<string, unknown> | undefined {
  const modules = (raw as { modules?: unknown }).modules;
  return typeof modules === "object" && modules && !Array.isArray(modules)
    ? (modules as Record<string, unknown>)
    : undefined;
}

function teamMembersFromRaw(raw: RawBusinessConfig): TeamMember[] {
  return raw.team.map((m) => ({
    name: m.name,
    ...(m.phone ? { phone: m.phone } : {}),
    ...(m.email ? { email: m.email } : {}),
    roles: m.roles,
    ...(m.leadKey ? { leadKey: m.leadKey } : {}),
    ...(m.leadLabel ? { leadLabel: m.leadLabel } : {}),
  }));
}

/**
 * Parses yaml text into a `BusinessConfig`, or throws `BusinessConfigError`
 * listing every wrong setting. `origin` only appears in the message.
 *
 * A setting nobody knows is a mistake. With `ignored` it is left out instead and
 * its name added there: for a document saved by another version of the program.
 */
export function parseBusinessConfig(
  yamlText: string,
  origin: string,
  ignored?: string[]
): BusinessConfig {
  let raw: unknown;
  try {
    raw = readYaml(yamlText);
  } catch (err) {
    if (!(err instanceof YamlFault)) throw err;
    throw new BusinessConfigError(
      `Invalid business config (${origin}). ${err.message}`,
      [`settings file: ${err.message}`]
    );
  }
  if (raw === null || raw === undefined) {
    const empty = `The file is empty. Example: ${WHOLE_FILE_EXAMPLE}`;
    throw new BusinessConfigError(
      `Invalid business config (${origin}). ${empty}`,
      [`settings file: ${empty}`]
    );
  }

  const check = () =>
    rawBusinessConfigSchema.safeParse(raw, { reportInput: true });
  let result = check();
  if (ignored && dropUnknown(raw, result.error?.issues ?? [], ignored)) {
    result = check();
  }
  if (!result.success) {
    const faults = issueLines(result.error.issues);
    throw new BusinessConfigError(
      `Invalid business config (${origin}). Fix these settings:\n${faults.map((line) => `  - ${line}`).join("\n")}`,
      faults,
      writtenModules(raw)
    );
  }
  const parsed = result.data;
  const enabledModules = new Map<string, unknown>(
    Object.entries(parsed.modules)
  );
  const persona = parsed.modules["persona-identity"];

  return {
    document: raw as Record<string, unknown>,
    id: parsed.id,
    displayName: parsed.displayName,
    defaultLang: parsed.defaultLang,
    brandVoice: parsed.brandVoice,
    enabledModules,
    ...(parsed.supportedLangs ? { supportedLangs: parsed.supportedLangs } : {}),
    ...(parsed.unsupportedLangMessage
      ? { unsupportedLangMessage: parsed.unsupportedLangMessage }
      : {}),
    ...(parsed.voicePleaseTypeMessage
      ? { voicePleaseTypeMessage: parsed.voicePleaseTypeMessage }
      : {}),
    team: createTeamDirectory(teamMembersFromRaw(parsed)),
    channel: parsed.channel,
    ...(parsed.brandName ? { brandName: parsed.brandName } : {}),
    ...(parsed.contact ? { contact: parsed.contact } : {}),
    timezone: parsed.timezone,
    modelTimeLimits: parsed.modelTimeLimits,
    eveningNotifications: parsed.eveningNotifications,
    ...(parsed.event ? { event: parsed.event } : {}),
    ...(parsed.ownerChannel ? { ownerChannel: parsed.ownerChannel } : {}),
    ...(parsed.workerChannel ? { workerChannel: parsed.workerChannel } : {}),
    ...(persona
      ? {
          assistant: {
            name: { he: persona.name.he, en: persona.name.en },
            selfGender: persona.selfGender,
          },
        }
      : {}),
  };
}

function fileFault(err: unknown): string {
  switch ((err as NodeJS.ErrnoException).code) {
    case "ENOENT":
      return "there is no such file";
    case "EISDIR":
      return "this is a folder, not a file";
    case "EACCES":
    case "EPERM":
      return "this program is not allowed to open it";
    default:
      return "it could not be opened";
  }
}

/** The first two bytes of every gzip stream. */
const GZIP_MAGIC = Buffer.from([0x1f, 0x8b]);

/**
 * Accepts base64 of the yaml, or of the gzipped yaml: hosts limit how long an
 * environment variable may be.
 */
function decodeB64(b64: string): string {
  const bytes = Buffer.from(b64, "base64");
  const isGzip =
    bytes.length >= 2 &&
    bytes[0] === GZIP_MAGIC[0] &&
    bytes[1] === GZIP_MAGIC[1];
  const text = isGzip ? gunzipSync(bytes) : bytes;
  return text.toString("utf8");
}

export function describeBusinessConfigSource(
  source: BusinessConfigSource
): string {
  if (source.b64) return "env BUSINESS_CONFIG_B64";
  if (source.path) return `file ${source.path}`;
  return "(none)";
}

/** Loads from `source.b64` when set, otherwise from the file at `source.path`. */
export function loadBusinessConfig(
  source: BusinessConfigSource
): BusinessConfig {
  if (source.b64) {
    let text: string;
    try {
      text = decodeB64(source.b64);
    } catch {
      const damaged =
        "BUSINESS_CONFIG_B64: the compressed value is damaged or cut short. " +
        "Example: the output of: base64 -i business.yaml";
      throw new BusinessConfigError(damaged, [damaged]);
    }
    return parseBusinessConfig(text, "env BUSINESS_CONFIG_B64");
  }

  if (source.path) {
    let text: string;
    try {
      text = readFileSync(source.path, "utf8");
    } catch (err) {
      const why = fileFault(err);
      const example = "Example: BUSINESS_CONFIG_PATH=./business.yaml";
      throw new BusinessConfigError(
        `BUSINESS_CONFIG_PATH: cannot read ${source.path}: ${why}. ${example}`,
        [`BUSINESS_CONFIG_PATH: cannot read the file: ${why}. ${example}`]
      );
    }
    return parseBusinessConfig(text, `file ${source.path}`);
  }

  const none =
    "Neither BUSINESS_CONFIG_B64 nor BUSINESS_CONFIG_PATH is set, so there are no business settings to load. " +
    "Example: BUSINESS_CONFIG_PATH=./business.yaml";
  throw new BusinessConfigError(none, [`BUSINESS_CONFIG_PATH: ${none}`]);
}
