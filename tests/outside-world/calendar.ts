/**
 * Google Calendar, with the sign-in of a service account.
 *
 * Read on 2026-12-26:
 * https://developers.google.com/workspace/calendar/api/v3/reference/events
 * https://developers.google.com/workspace/calendar/api/v3/reference/events/insert
 * https://developers.google.com/workspace/calendar/api/v3/reference/events/list
 * https://developers.google.com/workspace/calendar/api/guides/errors
 * https://developers.google.com/identity/protocols/oauth2/service-account
 *
 * What this fake does not do:
 * - check the sign-in's signature, or who may see which calendar
 * - recurring events, attendees' invitations and e-mails
 * - search (q), updatedMin, syncToken, etags
 * - freeBusy: a call to it is a call no fake knows
 * - change an event with update or move: only patch
 */
import {
  failures,
  type Answer,
  type Request,
  type Service,
} from "./service.js";

export interface CalendarEvent {
  id: string;
  calendarId: string;
  summary?: string;
  /** `date` alone makes an all-day event; its end day is not part of it. */
  start: { dateTime?: string; date?: string };
  end: { dateTime?: string; date?: string };
  [field: string]: unknown;
}

const EVENTS = /^\/calendar\/v3\/calendars\/([^/]+)\/events(?:\/([^/]+))?$/;

/**
 * shortcut: an all-day event is taken as whole days in UTC, not in the
 * calendar's time zone. Change when a test books around one.
 */
const moment = (time: { dateTime?: string; date?: string }): number =>
  Date.parse(time.dateTime ?? `${time.date}T00:00:00Z`);

const OWN_ID = /^[a-v0-9]{5,1024}$/;

const isSignIn = ({ url }: Request): boolean =>
  url.pathname === "/token" || url.pathname === "/oauth2/v4/token";

function refused(code: number, reason: string, message: string): Answer {
  return {
    status: code,
    body: {
      error: {
        errors: [{ domain: "global", reason, message }],
        code,
        message,
      },
    },
  };
}

export function calendarFake(): Service & {
  /** Every event that exists now. */
  events: () => CalendarEvent[];
  add: (event: Omit<CalendarEvent, "id">) => void;
  failNext: ReturnType<typeof failures>["failNext"];
} {
  const events = new Map<string, CalendarEvent>();
  const failing = failures();
  let made = 0;
  const live = (event: CalendarEvent) => event["status"] !== "cancelled";

  const add = (
    event: Omit<CalendarEvent, "id"> & { id?: string }
  ): CalendarEvent => {
    const id = event.id ?? `event${++made}`;
    const stored = {
      status: "confirmed",
      ...(event as object),
      id,
    } as unknown as CalendarEvent;
    events.set(id, stored);
    return stored;
  };

  return {
    events: () => [...events.values()].filter(live),
    add,
    failNext: failing.failNext,
    // The sign-in that goes before a call is not the call a test makes fail.
    takeFailure: (request) => (isSignIn(request) ? undefined : failing.take()),
    reset() {
      events.clear();
      failing.clear();
    },
    handles: ({ url }) =>
      url.hostname === "oauth2.googleapis.com" ||
      url.hostname === "www.googleapis.com",
    error: (kind) =>
      kind === "refusal"
        ? refused(403, "forbidden", "Forbidden")
        : refused(429, "rateLimitExceeded", "Rate Limit Exceeded"),
    answer(request) {
      const { method, url, headers, body } = request;
      if (isSignIn(request)) {
        return {
          status: 200,
          body: {
            access_token: "made-up-access-token",
            token_type: "Bearer",
            expires_in: 3600,
          },
        };
      }
      const match = EVENTS.exec(url.pathname);
      if (!match) return undefined;
      if (!headers.authorization?.startsWith("Bearer ")) {
        return refused(401, "authError", "Invalid Credentials");
      }
      const calendarId = decodeURIComponent(match[1]!);
      const id = match[2];
      if (!id && method === "GET") {
        const from = url.searchParams.get("timeMin");
        const until = url.searchParams.get("timeMax");
        const withDeleted = url.searchParams.get("showDeleted") === "true";
        const items = [...events.values()]
          .filter(
            (e) =>
              e.calendarId === calendarId &&
              (withDeleted || live(e)) &&
              (!from || moment(e.end) > Date.parse(from)) &&
              (!until || moment(e.start) < Date.parse(until))
          )
          .sort((a, b) => moment(a.start) - moment(b.start));
        const size = Number(url.searchParams.get("maxResults") ?? 250);
        const first = Number(url.searchParams.get("pageToken") ?? 0);
        const next = first + size;
        return {
          status: 200,
          body: {
            kind: "calendar#events",
            items: items.slice(first, next),
            ...(next < items.length ? { nextPageToken: String(next) } : {}),
          },
        };
      }
      if (!id && method === "POST") {
        const event = body as Omit<CalendarEvent, "id" | "calendarId"> & {
          id?: string;
        };
        if (event.id !== undefined && !OWN_ID.test(event.id)) {
          return refused(400, "invalid", "Invalid resource id value.");
        }
        if (event.id !== undefined && events.has(event.id)) {
          return refused(
            409,
            "duplicate",
            "The requested identifier already exists."
          );
        }
        const stored = add({ ...event, calendarId } as CalendarEvent);
        return { status: 200, body: stored };
      }
      if (!id) return undefined;
      const event = events.get(id);
      if (!event || event.calendarId !== calendarId) {
        return refused(404, "notFound", "Not Found");
      }
      if (method === "GET") return { status: 200, body: event };
      if (!live(event)) {
        return refused(410, "deleted", "Resource has been deleted");
      }
      if (method === "PATCH") {
        Object.assign(event, body);
        return { status: 200, body: event };
      }
      if (method === "DELETE") {
        event["status"] = "cancelled";
        return { status: 204 };
      }
      return undefined;
    },
  };
}
