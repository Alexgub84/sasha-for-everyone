import { describe, it, expect } from "vitest";
import type { BotModuleContext, PinoLike } from "../types.js";
import { buildCustomerMemoryPrompt } from "./prompt.js";
import { createClientDetailsRecorder } from "./types.js";
import type { CustomerMemoryData } from "./schema.js";
import type { CustomerMemoryServices } from "./types.js";

const noopLog: PinoLike = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
};

function ctx(
  overrides: Partial<
    BotModuleContext<CustomerMemoryData, CustomerMemoryServices>
  > = {}
): BotModuleContext<CustomerMemoryData, CustomerMemoryServices> {
  return {
    data: { enabled: true },
    services: {},
    lang: "en",
    channel: { type: "whatsapp_dm" },
    log: noopLog,
    ...overrides,
  } as BotModuleContext<CustomerMemoryData, CustomerMemoryServices>;
}

describe("customer-memory prompt", () => {
  it("returns empty string when disabled", () => {
    expect(buildCustomerMemoryPrompt(ctx({ data: { enabled: false } }))).toBe(
      ""
    );
  });

  it("renders a known-customer block with name + email wrapped in data tags", () => {
    const out = buildCustomerMemoryPrompt(
      ctx({
        services: {
          knownCustomer: { name: "Rina Sela", email: "rina@example.com" },
        },
      })
    );
    expect(out).toContain('<data field="customer-name">"Rina Sela"</data>');
    expect(out).toContain(
      '<data field="customer-email">"rina@example.com"</data>'
    );
    // Tells the model not to re-ask for details it already has.
    expect(out).toMatch(/don't|do not|already/i);
  });

  it("omits the email line when only a name is known", () => {
    const out = buildCustomerMemoryPrompt(
      ctx({ services: { knownCustomer: { name: "Rina" } } })
    );
    expect(out).toContain('<data field="customer-name">"Rina"</data>');
    expect(out).not.toContain("customer-email");
  });

  it("injects nothing when no customer is known yet", () => {
    const out = buildCustomerMemoryPrompt(ctx({ services: {} }));
    expect(out).toBe("");
  });

  it("renders Hebrew markers in a Hebrew session", () => {
    const out = buildCustomerMemoryPrompt(
      ctx({
        lang: "he",
        services: { knownCustomer: { name: "רינה", email: "d@e.com" } },
      })
    );
    expect(out).toContain('<data field="customer-name">"רינה"</data>');
    // Hebrew copy, not English.
    expect(out).toMatch(/[֐-׿]/);
  });
});

// the participant block answers "which date" and "what now".
describe("event participant block", () => {
  const participant = { eventDate: "2027-12-19" };
  const data: CustomerMemoryData = {
    enabled: true,
    operatorName: { en: "Tamir", he: "תמיר" },
    eventName: { en: "pruning event", he: "יום גיזום" },
    eventNextStep: {
      en: "Before the event there is a mandatory one-hour online meeting.",
      he: "לפני האירוע יש תדריך טלפוני קצר של רבע שעה.",
    },
  };

  it("carries the mandatory online meeting in Hebrew", () => {
    const out = buildCustomerMemoryPrompt(
      ctx({ lang: "he", services: participant, data })
    );
    expect(out).toContain(
      'ל<data field="eventName">"יום גיזום"</data> של תמיר'
    );
    expect(out).toContain("תדריך טלפוני קצר של רבע שעה");
    expect(out).toContain("תמיר יכתוב לו עם השעה והפרטים");
    expect(out).toContain("אל תמציאי את השעה או קישור");
  });

  it("carries the mandatory online meeting in English", () => {
    const out = buildCustomerMemoryPrompt(
      ctx({ lang: "en", services: participant, data })
    );
    expect(out).toContain("mandatory one-hour online meeting");
    expect(out).toContain("Tamir will write to them with its time");
    expect(out).toContain("Do not invent the time or a link");
  });

  it.each(["he", "en"] as const)(
    "gives a non-participant none of it (%s)",
    (lang) => {
      const out = buildCustomerMemoryPrompt(
        ctx({ lang, services: { knownCustomer: { name: "Rina" } } })
      );
      expect(out).not.toMatch(/מפגש|יום גיזום|online meeting|pruning/i);
    }
  );
});

// The per-turn capture recorder the booking tools write to (book_meeting /
// update_my_meeting); the handler upserts it to the clients table after the turn.
describe("client details recorder", () => {
  it("returns undefined when nothing was recorded", () => {
    expect(createClientDetailsRecorder().get()).toBeUndefined();
  });

  it("merges across multiple records in a turn (name then email)", () => {
    const recorder = createClientDetailsRecorder();
    recorder.record({ name: "Rina" });
    recorder.record({ email: "rina@example.com" });
    expect(recorder.get()).toEqual({ name: "Rina", email: "rina@example.com" });
  });

  it("ignores empty values", () => {
    const recorder = createClientDetailsRecorder();
    recorder.record({ name: "  ", email: "" });
    expect(recorder.get()).toBeUndefined();
  });
});
