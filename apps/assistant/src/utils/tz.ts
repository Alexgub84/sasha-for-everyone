/**
 * Time zone helpers: ISO 8601 instants with an offset from the clock time in a
 * named zone (for example "Europe/London"), right across summer time.
 *
 * Opening hours are clock times ("09:00" to "18:00" local), while what is
 * stored and sent must carry the right offset
 * (an explicit offset is mandatory, and it changes with summer time). All the
 * Date and Intl time zone arithmetic lives here.
 */

export interface WallClock {
  year: number;
  /** 1-12 (calendar month, not the Date 0-11 index). */
  month: number;
  day: number;
  hour: number;
  minute: number;
}

const pad = (n: number): string => String(n).padStart(2, "0");

/**
 * Offset, in milliseconds east of UTC, that `timeZone` observed at the given
 * instant. Derived by asking Intl to render the instant's wall-clock in the
 * zone, reading those fields back as if they were UTC, and diffing — so it is
 * DST-correct for any instant without a timezone database of our own.
 */
function tzOffsetMs(instantMs: number, timeZone: string): number {
  const dtf = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = dtf.formatToParts(new Date(instantMs));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  const asUtc = Date.UTC(
    Number(map.year),
    Number(map.month) - 1,
    Number(map.day),
    Number(map.hour),
    Number(map.minute),
    Number(map.second)
  );
  return asUtc - instantMs;
}

/**
 * Render an instant as ISO 8601 with the zone's offset, e.g.
 * `2026-05-20T10:00:00+03:00`. Always second-precision, always an explicit
 * `±HH:MM` offset (never `Z`, never naive) so it satisfies the booking tools'
 * ISO-with-offset pattern.
 */
export function isoWithOffset(instantMs: number, timeZone: string): string {
  const offMs = tzOffsetMs(instantMs, timeZone);
  // Shift the instant by the offset so the UTC fields read as local wall-clock.
  const local = new Date(instantMs + offMs);
  const date = `${local.getUTCFullYear()}-${pad(local.getUTCMonth() + 1)}-${pad(
    local.getUTCDate()
  )}`;
  const time = `${pad(local.getUTCHours())}:${pad(local.getUTCMinutes())}:${pad(
    local.getUTCSeconds()
  )}`;
  const sign = offMs >= 0 ? "+" : "-";
  const abs = Math.abs(offMs);
  const offH = pad(Math.floor(abs / 3_600_000));
  const offM = pad(Math.floor((abs % 3_600_000) / 60_000));
  return `${date}T${time}${sign}${offH}:${offM}`;
}

/**
 * Resolve wall-clock fields in `timeZone` to the UTC instant they denote.
 * Two-pass: guess the offset at the naive-UTC instant, subtract it, then
 * re-read the offset at the corrected instant and re-correct if a DST boundary
 * sits between the two (the offset changed). Ambiguous/non-existent local times
 * at the switch resolve deterministically to the second-pass offset.
 */
export function wallClockToInstant(wc: WallClock, timeZone: string): number {
  const guess = Date.UTC(wc.year, wc.month - 1, wc.day, wc.hour, wc.minute, 0);
  const off1 = tzOffsetMs(guess, timeZone);
  let instant = guess - off1;
  const off2 = tzOffsetMs(instant, timeZone);
  if (off2 !== off1) instant = guess - off2;
  return instant;
}

/** Wall-clock fields plus the local weekday, as observed in a named zone. */
export interface WallClockFields extends WallClock {
  /** 0 = Sunday … 6 = Saturday, in the named zone. */
  weekday: number;
}

const WEEKDAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

/**
 * Read an instant's wall-clock fields (and weekday) as they appear in
 * `timeZone`. The inverse of `wallClockToInstant`, and the piece needed to
 * answer "which local calendar day is it right now" without assuming the
 * process runs in that zone (servers usually run in UTC).
 */
export function wallClockIn(
  instantMs: number,
  timeZone: string
): WallClockFields {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    weekday: "short",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).formatToParts(new Date(instantMs));
  const map: Record<string, string> = {};
  for (const p of parts) map[p.type] = p.value;
  return {
    year: Number(map.year),
    month: Number(map.month),
    day: Number(map.day),
    hour: Number(map.hour),
    minute: Number(map.minute),
    weekday: WEEKDAY_INDEX[map.weekday ?? "Sun"] ?? 0,
  };
}
