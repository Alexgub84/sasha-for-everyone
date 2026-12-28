import { z } from "zod";
import { DEFAULT_LANGS, SUPPORTED_LANGS, type SupportedLang } from "./langs.js";
import { shorten } from "./errors.js";
import { ASSISTANT_LEAD_KEY } from "./team.js";

/**
 * International form, digits only, as WhatsApp identifies a number. A country
 * code never starts with 0, so a number that does is written in local form.
 */
const PHONE_RE = /^[1-9][0-9]{7,14}$/;

export const teamRoleSchema = z.enum(["admin", "worker"]);

// Every object is strict: a misspelled setting is refused by name instead of
// being silently ignored.
const textSchema = z
  .string()
  .refine((value) => value.trim() !== "", "is empty");
const bilingualSchema = z.strictObject({ en: textSchema, he: textSchema });

/**
 * A name of the business, its operator or the assistant. These are the only
 * words of a business that stand in her safety rules, so a name cannot carry a
 * second sentence on a new line, a heading or a mark of its own.
 */
export const shortNameSchema = textSchema.refine(
  (name) =>
    name.length <= 60 &&
    // What a name may hold: letters of any alphabet, their marks, digits,
    // spaces and these signs.
    /^[\p{L}\p{M}\p{N} '"\-.,&()’׳״־]*$/u.test(name) &&
    // Some letters and marks show nothing, and two look like a colon.
    !/[\p{Default_Ignorable_Code_Point}\u02D0\u02D1]/u.test(name) &&
    !/^\s*(?:-|\d+\.)/.test(name),
  "must be one short name: letters, digits, spaces and ' \" - . , & ( ) only, at most 60 characters"
);
export const shortNamesSchema = z.strictObject({
  en: shortNameSchema,
  he: shortNameSchema,
});

/** A module's own name for the operator; the module checks the rest. */
const namesOperatorSchema = z
  .looseObject({ operatorName: shortNamesSchema.optional() })
  .nullish();

/** A number as WhatsApp gives it, for every setting that takes one. */
/**
 * For a module's own block: a text in both languages, and the grammar of the
 * sentences about the operator (unset reads as masculine). Kept here so that a
 * module's data schema imports nothing from the assistant.
 */
export const moduleBilingualSchema = z.object({
  en: z.string().min(1),
  he: z.string().min(1),
});
export const operatorGenderSchema = z
  .enum(["masculine", "feminine"])
  .optional();

export const phoneSchema = z
  .string()
  .regex(
    PHONE_RE,
    "must be digits only, 8 to 15 of them, with no +, spaces or dashes: the country code first (972 for Israel, 44 for Britain), never a leading 0"
  );

const teamMemberRawSchema = z.strictObject({
  name: bilingualSchema,
  phone: phoneSchema.optional(),
  email: z
    .email()
    .optional()
    .transform((v) => v?.toLowerCase()),
  roles: z.array(teamRoleSchema).default([]),
  /** The value stored as a lead's responsible person, and how it is shown. */
  leadKey: textSchema.optional(),
  leadLabel: textSchema.optional(),
});

/**
 * A place (`Europe/London`) follows summer time. An offset or an abbreviation
 * stays where it is all year.
 */
function isPlace(value: string): boolean {
  return value === "UTC" || (value.includes("/") && !/^etc\//i.test(value));
}

function isTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en", { timeZone: value });
    return true;
  } catch {
    return false;
  }
}

/**
 * The fields of the `persona-identity` module block this package reads to name
 * the assistant. The block holds more, which the module itself validates.
 */
const personaIdentitySchema = z.looseObject({
  name: z.looseObject({ en: shortNameSchema, he: shortNameSchema }),
  operator: z
    .looseObject({ en: shortNameSchema, he: shortNameSchema })
    .optional(),
  selfGender: z.enum(["feminine", "masculine", "neutral"]).default("neutral"),
});

/** The kind of event people sign up for. Dates, places, seats and prices are rows. */
const eventSchema = z.strictObject({
  title: bilingualSchema.optional(),
  /** What the event is, one sentence. */
  description: bilingualSchema.optional(),
  /** The public event page or sign-up form. */
  pageUrl: z.url({ protocol: /^https?$/ }).optional(),
  /** Text of the approved welcome template; {{1}} name, {{2}} date. */
  welcomeMessage: textSchema.optional(),
  /** A one-on-one meeting included after attending; unset: none is offered. */
  followUpMeeting: z
    .strictObject({
      name: bilingualSchema,
      durationMinutes: z.number().int().positive(),
    })
    .optional(),
});

const channelTemplatesSchema = z.strictObject({
  ownerUpdate: textSchema,
  alert: textSchema,
  meetingReminder: textSchema,
});

const hourSchema = z.number().int().min(0).max(23);

/** Local hours, in the business time zone, of the two evening messages. */
const eveningNotificationsSchema = z
  .strictObject({
    /** Customers are reminded of tomorrow's meetings. */
    reminderHour: hourSchema.default(18),
    /** The owner gets tomorrow's summary. */
    summaryHour: hourSchema.default(20),
  })
  .prefault({});

const isRecord = (value: unknown): boolean =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/**
 * Quoted in a message only in the shape of a time zone: anything else may be a
 * person's name, number or address pasted into the wrong place.
 */
function isZoneShaped(value: string): boolean {
  if ((value.match(/\d/g)?.length ?? 0) >= 5) return false;
  return (
    /^[\w+-]*\/[\w+/-]*$/.test(value) ||
    / Time$/.test(value) ||
    /^(?:[a-z]+|[A-Z]{2,5}|(?:UTC|GMT)?[+-][\d:]+)$/.test(value)
  );
}

export const rawBusinessConfigSchema = z
  .strictObject({
    id: textSchema,
    brandName: textSchema.optional(),
    timezone: z.string().superRefine((value, ctx) => {
      const quoted = isZoneShaped(value) ? `"${shorten(value)}"` : undefined;
      if (!isTimeZone(value)) {
        ctx.addIssue({
          code: "custom",
          message: quoted ? `unknown time zone ${quoted}` : "unknown time zone",
        });
      } else if (!isPlace(value)) {
        ctx.addIssue({
          code: "custom",
          message: `${quoted ?? "this"} is not a place name: use one, because an offset does not move the clock when summer time starts`,
        });
      }
    }),
    event: eventSchema.optional(),
    eveningNotifications: eveningNotificationsSchema,
    ownerChannel: z
      .strictObject({ displayName: bilingualSchema.optional() })
      .optional(),
    workerChannel: z
      .strictObject({
        displayName: bilingualSchema.optional(),
        register: bilingualSchema.optional(),
      })
      .optional(),
    displayName: shortNamesSchema,
    /**
     * Where a customer can reach the business without her, given when she could
     * not pass a request on. Sent as written.
     */
    contact: textSchema
      .refine((v) => !/[\r\n\u2028\u2029]/.test(v), "must be one line")
      .refine((v) => v.length <= 100, "must be at most 100 characters")
      .optional(),
    /** How long she waits for the AI model before giving up. */
    modelTimeLimits: z
      .strictObject({
        perCallSeconds: z.number().int().positive().default(60),
        totalSeconds: z.number().int().positive().default(150),
      })
      .prefault({}),
    defaultLang: z.enum(DEFAULT_LANGS).default("en"),
    brandVoice: textSchema.default("professional"),
    /**
     * Each module validates its own block. Only what this package reads from
     * `persona-identity` is checked here.
     */
    modules: z
      .looseObject({
        "persona-identity": personaIdentitySchema.optional(),
        "persona-rules": namesOperatorSchema,
        "customer-memory": namesOperatorSchema,
        "safety-rails": namesOperatorSchema,
      })
      .default({}),
    /**
     * When set, a first message in another language gets a fixed notice and
     * the language is detected again on the next one. Unset: any language.
     */
    supportedLangs: z.array(z.enum(SUPPORTED_LANGS)).min(1).optional(),
    /** Replaces the default "I speak only X" notice. */
    unsupportedLangMessage: textSchema.optional(),
    /** Replaces the default reply to a voice note that cannot be transcribed. */
    voicePleaseTypeMessage: bilingualSchema.optional(),
    team: z.array(teamMemberRawSchema).default([]),
    channel: z.strictObject({
      templateLang: textSchema.optional(),
      templates: channelTemplatesSchema,
    }),
  })
  // Run also when another setting is wrong, so that every fault is said at
  // once: `cfg` may then hold anything, and each check looks before it reads.
  .superRefine(
    (cfg, ctx) => {
      if (!isRecord(cfg)) return;
      const wrong = ctx.issues.map((issue) => issue.path ?? []);
      const isWrong = (field: string): boolean =>
        wrong.some((path) => path[0] === field);
      if (
        !isWrong("supportedLangs") &&
        !isWrong("defaultLang") &&
        cfg.supportedLangs &&
        !cfg.supportedLangs.includes(cfg.defaultLang as SupportedLang)
      ) {
        const usable = DEFAULT_LANGS.filter((lang) =>
          cfg.supportedLangs!.includes(lang)
        );
        if (usable.length === 0) {
          ctx.addIssue({
            code: "custom",
            path: ["supportedLangs"],
            message: `none of these can be the default language: add one that can be the default: ${DEFAULT_LANGS.join(", ")}`,
          });
        } else {
          ctx.addIssue({
            code: "custom",
            path: ["defaultLang"],
            message: `"${cfg.defaultLang}" must be one of supportedLangs [${shorten(cfg.supportedLangs.join(", "))}]`,
            params: { example: `defaultLang: ${usable[0]}` },
          });
        }
      }

      // The owner is recognised by phone number, so without one nobody can act
      // as the owner.
      const team = Array.isArray(cfg.team) ? cfg.team : [];
      // Not said when the fault of a member's role or phone may be the cause.
      const unsure = wrong.some(
        (path) =>
          path[0] === "team" &&
          (path.length < 3 || path[2] === "roles" || path[2] === "phone")
      );
      const hasAdminWithPhone = team.some(
        (m) => isRecord(m) && m.roles?.includes?.("admin") && !!m.phone
      );
      if (!unsure && !hasAdminWithPhone) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["team"],
          message:
            "needs at least one admin who has a phone, or nobody can act as the owner",
        });
      }

      // Duplicate phone / email, and a member unreachable on every channel.
      const seenPhones = new Map<string, number>();
      const seenEmails = new Map<string, number>();
      const seenLeadKeys = new Map<string, number>();
      team.forEach((m, i) => {
        if (!isRecord(m)) return;
        if (typeof m.phone === "string") {
          const prior = seenPhones.get(m.phone);
          if (prior !== undefined) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["team", i, "phone"],
              message: `this phone is already used by team[${prior}]`,
            });
          } else {
            seenPhones.set(m.phone, i);
          }
        }
        if (typeof m.email === "string") {
          const prior = seenEmails.get(m.email);
          if (prior !== undefined) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["team", i, "email"],
              message: `this e-mail is already used by team[${prior}]`,
            });
          } else {
            seenEmails.set(m.email, i);
          }
        }
        // A lead is filed under this key, so it must point at one person only.
        if (typeof m.leadKey === "string" && m.leadKey) {
          const prior = seenLeadKeys.get(m.leadKey);
          const problem =
            m.leadKey === ASSISTANT_LEAD_KEY
              ? "is reserved for the assistant"
              : prior !== undefined
                ? `is already used by team[${prior}]`
                : undefined;
          if (problem) {
            ctx.addIssue({
              code: z.ZodIssueCode.custom,
              path: ["team", i, "leadKey"],
              message: `this leadKey ${problem}`,
            });
          }
          seenLeadKeys.set(m.leadKey, i);
        }
        if (!m.phone && !m.email) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: ["team", i],
            message:
              "has neither phone nor email, so this person cannot be reached or sign in",
          });
        }
      });
    },
    { when: () => true }
  );

export type RawBusinessConfig = z.infer<typeof rawBusinessConfigSchema>;
