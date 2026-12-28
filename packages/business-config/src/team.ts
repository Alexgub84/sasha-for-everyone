/**
 * The team directory: who works in the business, by which phone or e-mail, and
 * in which role.
 */

/**
 * - `admin`: the owner. Recognised by phone, manages the business by chat and
 *   receives its updates and alerts.
 * - `worker`: recognised by phone, works with tasks by chat.
 * A person may hold both roles, or none (signs in to the web app only).
 */
export type TeamRole = "admin" | "worker";

export interface TeamMember {
  readonly name: { he: string; en: string };
  /** Digits only, with the country code. */
  readonly phone?: string;
  /** Lower-cased on load. */
  readonly email?: string;
  readonly roles: readonly TeamRole[];
  readonly leadKey?: string;
  readonly leadLabel?: string;
}

export interface TeamDirectory {
  readonly members: readonly TeamMember[];
  /** Bare phones of every member holding `role` who also has a phone, in yaml order. */
  phonesWithRole(role: TeamRole): string[];
  /** Accepts a bare phone or a `"...@c.us"` chat id. Undefined on no match or nullish input. */
  memberByPhone(phone: string | undefined): TeamMember | undefined;
  memberName(phone: string | undefined, lang: "he" | "en"): string | undefined;
  /** Case-insensitive. */
  memberByEmail(email: string): TeamMember | undefined;
  /**
   * Resolve a free-text name (he or en, case/whitespace-insensitive) back to
   * a team member's phone — restricted to `candidatePhones`, so a caller's
   * own authorized-phones list bounds who can ever be resolved.
   */
  resolvePhoneByName(
    name: string,
    candidatePhones: readonly string[]
  ): string | undefined;
}

/** Strips a `@c.us` suffix (case-insensitive) and trims whitespace. "" for nullish input. */
function normalizePhone(phone: string | undefined): string {
  return (phone ?? "")
    .trim()
    .replace(/@c\.us$/i, "")
    .trim();
}

export function createTeamDirectory(
  members: readonly TeamMember[]
): TeamDirectory {
  function phonesWithRole(role: TeamRole): string[] {
    return members
      .filter((m) => m.roles.includes(role) && !!m.phone)
      .map((m) => m.phone!);
  }

  function memberByPhone(phone: string | undefined): TeamMember | undefined {
    const norm = normalizePhone(phone);
    if (!norm) return undefined;
    return members.find((m) => m.phone !== undefined && m.phone === norm);
  }

  function memberName(
    phone: string | undefined,
    lang: "he" | "en"
  ): string | undefined {
    return memberByPhone(phone)?.name[lang];
  }

  function memberByEmail(email: string): TeamMember | undefined {
    const needle = email.trim().toLowerCase();
    if (!needle) return undefined;
    return members.find((m) => m.email !== undefined && m.email === needle);
  }

  function resolvePhoneByName(
    name: string,
    candidatePhones: readonly string[]
  ): string | undefined {
    const needle = name.trim().toLowerCase();
    if (!needle) return undefined;
    const normalizedCandidates = new Set(
      candidatePhones.map((p) => normalizePhone(p)).filter((p) => !!p)
    );
    const match = members.find(
      (m) =>
        m.phone !== undefined &&
        normalizedCandidates.has(m.phone) &&
        (m.name.he.toLowerCase() === needle ||
          m.name.en.toLowerCase() === needle)
    );
    return match?.phone;
  }

  return {
    members,
    phonesWithRole,
    memberByPhone,
    memberName,
    memberByEmail,
    resolvePhoneByName,
  };
}

/** The responsible key of a lead nobody has taken: the assistant itself. */
export const ASSISTANT_LEAD_KEY = "assistant";

export interface LeadResponsibleOption {
  key: string;
  label: string;
}

/** Who can be responsible for a lead: the assistant, then each member with a `leadKey`. */
export function leadResponsibles(
  members: readonly TeamMember[],
  assistantName = "Assistant"
): LeadResponsibleOption[] {
  const options = new Map([[ASSISTANT_LEAD_KEY, assistantName]]);
  for (const m of members) {
    if (m.leadKey && !options.has(m.leadKey)) {
      options.set(m.leadKey, m.leadLabel ?? m.name.en);
    }
  }
  return [...options].map(([key, label]) => ({ key, label }));
}
