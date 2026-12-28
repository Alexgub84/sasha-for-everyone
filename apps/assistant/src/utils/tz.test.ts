import { describe, it, expect } from "vitest";
import { isoWithOffset, wallClockToInstant } from "./tz.js";

const TZ = "Asia/Jerusalem";

describe("tz utils — isoWithOffset", () => {
  it("renders the summer offset (+03:00)", () => {
    // 2026-05-20T10:00:00+03:00 === 2026-05-20T07:00:00Z (Israel DST)
    const instant = Date.UTC(2026, 4, 20, 7, 0, 0);
    expect(isoWithOffset(instant, TZ)).toBe("2026-05-20T10:00:00+03:00");
  });

  it("renders the winter offset (+02:00)", () => {
    // 2026-01-20T10:00:00+02:00 === 2026-01-20T08:00:00Z (Israel standard time)
    const instant = Date.UTC(2026, 0, 20, 8, 0, 0);
    expect(isoWithOffset(instant, TZ)).toBe("2026-01-20T10:00:00+02:00");
  });

  it("pads single-digit fields and renders midnight as 00:00:00", () => {
    const instant = Date.UTC(2026, 0, 5, 22, 0, 0); // 2026-01-06T00:00 +02:00
    expect(isoWithOffset(instant, TZ)).toBe("2026-01-06T00:00:00+02:00");
  });
});

describe("tz utils — wallClockToInstant", () => {
  it("maps a summer wall-clock to the right UTC instant", () => {
    const instant = wallClockToInstant(
      { year: 2026, month: 5, day: 20, hour: 10, minute: 0 },
      TZ
    );
    expect(instant).toBe(Date.UTC(2026, 4, 20, 7, 0, 0));
  });

  it("maps a winter wall-clock to the right UTC instant", () => {
    const instant = wallClockToInstant(
      { year: 2026, month: 1, day: 20, hour: 10, minute: 0 },
      TZ
    );
    expect(instant).toBe(Date.UTC(2026, 0, 20, 8, 0, 0));
  });

  it("round-trips wall-clock → instant → iso across the autumn DST switch", () => {
    // Oct 25 2026 is the DST-end day (clocks fall back at 02:00); 09:30 is
    // unambiguously +02:00.
    const instant = wallClockToInstant(
      { year: 2026, month: 10, day: 25, hour: 9, minute: 30 },
      TZ
    );
    expect(isoWithOffset(instant, TZ)).toBe("2026-10-25T09:30:00+02:00");
  });

  it("round-trips a summer wall-clock unchanged", () => {
    const wc = { year: 2026, month: 5, day: 20, hour: 14, minute: 15 };
    const instant = wallClockToInstant(wc, TZ);
    expect(isoWithOffset(instant, TZ)).toBe("2026-05-20T14:15:00+03:00");
  });
});
