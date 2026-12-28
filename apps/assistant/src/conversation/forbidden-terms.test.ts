import { describe, it, expect, vi } from "vitest";
import {
  findForbiddenTerms,
  enforceForbiddenTerms,
} from "./forbidden-terms.js";

/** A reply that narrates its own tooling and names the calendar provider. */
const TOOL_TALK_REPLY =
  "הכלי שלי לא מציג את יום חמישי. " +
  "אפשר להסתכל ביומן Google או Outlook ולראות שם. 😊";

describe("findForbiddenTerms", () => {
  it("catches a tool-narrating reply on the owner channel", () => {
    const hits = findForbiddenTerms(TOOL_TALK_REPLY, "owner");
    expect(hits).toContain("self-narration");
    expect(hits).toContain("provider-name");
  });

  it.each([
    ["הכלי מראה לי", "self-narration"],
    ["המערכת לא מאפשרת", "self-narration"],
    ["the tool only returns free slots", "self-narration"],
    ["my system cannot see that", "self-narration"],
    ["תבדוק ביומן Google שלך", "provider-name"],
    ["check your Outlook calendar", "provider-name"],
  ])("flags %j as %s", (text, label) => {
    expect(findForbiddenTerms(text, "owner")).toContain(label);
  });

  it("flags a marketing emoji, which the human-voice policy bans", () => {
    expect(findForbiddenTerms("מעולה 🚀", "owner")).toContain(
      "marketing-emoji"
    );
  });

  it("does NOT flag a neutral emoji — the policy permits a rare one", () => {
    // 😊 is not on the marketing list; banning it is a policy change, not a
    // guard fix, so the guard must not quietly widen the rule.
    expect(findForbiddenTerms("נקבע, נתראה מחר 😊", "owner")).toEqual([]);
  });

  it("does NOT flag provider names on the CUSTOMER channel", () => {
    // A studio may sell help with calendars, and then she has to name one.
    expect(
      findForbiddenTerms("Yes, we can set up your Google Calendar.", "customer")
    ).toEqual([]);
  });

  it("passes an ordinary owner reply untouched", () => {
    expect(
      findForbiddenTerms(
        "מחר יש לך פגישה אחת: 11:00 עם רינה סלע, אפיון.",
        "owner"
      )
    ).toEqual([]);
  });
});

describe("enforceForbiddenTerms", () => {
  const log = {
    debug: () => {},
    info: () => {},
    warn: () => {},
    error: () => {},
  };

  it("returns a clean reply unchanged and never regenerates", async () => {
    const regenerate = vi.fn();
    const res = await enforceForbiddenTerms({
      text: "ביום חמישי יש ביקור אחד, בעשר.",
      channel: "owner",
      regenerate,
      fallback: "FALLBACK",
      log,
    });
    expect(res.text).toBe("ביום חמישי יש ביקור אחד, בעשר.");
    expect(res.corrected).toBe(false);
    expect(regenerate).not.toHaveBeenCalled();
  });

  it("regenerates ONCE and uses the clean second attempt", async () => {
    const regenerate = vi.fn(async () => "ביום חמישי יש ביקור אחד, בעשר.");
    const res = await enforceForbiddenTerms({
      text: TOOL_TALK_REPLY,
      channel: "owner",
      regenerate,
      fallback: "FALLBACK",
      log,
    });
    expect(regenerate).toHaveBeenCalledOnce();
    expect(res.text).toBe("ביום חמישי יש ביקור אחד, בעשר.");
    expect(res.corrected).toBe(true);
  });

  it("tells the regenerator what was wrong", async () => {
    let instruction = "";
    await enforceForbiddenTerms({
      text: TOOL_TALK_REPLY,
      channel: "owner",
      regenerate: async (hint: string) => {
        instruction = hint;
        return "clean";
      },
      fallback: "FALLBACK",
      log,
    });
    expect(instruction).toContain("self-narration");
    expect(instruction).toContain("provider-name");
  });

  it("falls back when the second attempt is still dirty — never a third try", async () => {
    const regenerate = vi.fn(async () => TOOL_TALK_REPLY);
    const res = await enforceForbiddenTerms({
      text: TOOL_TALK_REPLY,
      channel: "owner",
      regenerate,
      fallback: "FALLBACK",
      log,
    });
    expect(regenerate).toHaveBeenCalledOnce();
    expect(res.text).toBe("FALLBACK");
    expect(res.corrected).toBe(true);
  });

  it("falls back when the regenerator throws, rather than sending the dirty text", async () => {
    const res = await enforceForbiddenTerms({
      text: TOOL_TALK_REPLY,
      channel: "owner",
      regenerate: async () => {
        throw new Error("anthropic down");
      },
      fallback: "FALLBACK",
      log,
    });
    expect(res.text).toBe("FALLBACK");
  });

  it("falls back when the regenerator returns empty", async () => {
    const res = await enforceForbiddenTerms({
      text: TOOL_TALK_REPLY,
      channel: "owner",
      regenerate: async () => "   ",
      fallback: "FALLBACK",
      log,
    });
    expect(res.text).toBe("FALLBACK");
  });
});

describe("המערכת on the customer channel with the event block", () => {
  // On the open day "the system" is the irrigation one.
  const text = "בסוף היום הפתוח המערכת מתחילה להשקות";

  it("is allowed only when the exception is on", () => {
    expect(findForbiddenTerms(text, "customer")).toContain("self-narration");
    expect(
      findForbiddenTerms(text, "customer", { eventWordsAllowed: true })
    ).toEqual([]);
  });

  it("still catches המערכת שלי", () => {
    expect(
      findForbiddenTerms("המערכת שלי מראה", "customer", {
        eventWordsAllowed: true,
      })
    ).toContain("self-narration");
  });

  it("never applies on the owner channel", () => {
    expect(
      findForbiddenTerms(text, "owner", { eventWordsAllowed: true })
    ).toContain("self-narration");
  });
});

describe("הכלי and the tool on the customer channel with the event block", () => {
  const on = { eventWordsAllowed: true };

  it.each([
    "הכלי חופר את הבור לשתיל",
    "הכלים מחכים ליד השער",
    "The tool trims the hedge",
  ])("is allowed only when the exception is on: %s", (text) => {
    expect(findForbiddenTerms(text, "customer")).toContain("self-narration");
    expect(findForbiddenTerms(text, "customer", on)).toEqual([]);
    expect(findForbiddenTerms(text, "owner", on)).toContain("self-narration");
  });

  it.each([
    "הכלי שלי מראה",
    "הכלים שלי מראים",
    "my tool shows it",
    "my tools show it",
    "my system shows it",
    "הפונקציה מחזירה",
  ])("stays a hit: %s", (text) => {
    expect(findForbiddenTerms(text, "customer", on)).toContain(
      "self-narration"
    );
  });
});

it("logs the length of her reply, never the reply", async () => {
  const warn = vi.fn();
  await enforceForbiddenTerms({
    text: "my tools say Rina is coming",
    channel: "customer",
    regenerate: async () => {
      throw new Error("Rina");
    },
    fallback: "x",
    log: { debug: vi.fn(), info: vi.fn(), warn, error: vi.fn() },
  });
  expect(JSON.stringify(warn.mock.calls)).not.toContain("Rina");
});
