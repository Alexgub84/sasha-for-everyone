import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { shortNameSchema } from "./schema.js";
import { describe, it, expect } from "vitest";
import { parseBusinessConfig } from "./loader.js";

const BASE = `
id: settings-business
timezone: "Europe/London"
displayName: { en: "Settings Business", he: "עסק הגדרות" }
team:
  - name: { he: "בעלים", en: "Owner" }
    phone: "972500000001"
    roles: [admin]
channel:
  templates:
    ownerUpdate: example_owner_update
    alert: example_alert
    meetingReminder: example_meeting_reminder
`;

const FULL = `
id: settings-business
brandName: "Other Brand"
timezone: "Europe/London"
displayName: { en: "Settings Business", he: "עסק הגדרות" }
team:
  - name: { he: "בעלים", en: "Owner" }
    phone: "972500000001"
    roles: [admin]
    leadKey: "owner"
    leadLabel: "The Owner"
channel:
  templateLang: "en_US"
  templates:
    ownerUpdate: example_owner_update
    alert: example_alert
    meetingReminder: example_meeting_reminder
eveningNotifications: { reminderHour: 17, summaryHour: 21 }
ownerChannel:
  displayName: { en: "Front desk", he: "דלפק" }
workerChannel:
  displayName: { en: "Field crew", he: "צוות שטח" }
  register: { en: "Speak plainly.", he: "לדבר פשוט." }
`;

const parse = (yaml: string) => parseBusinessConfig(yaml, "test");

describe("per-business settings", () => {
  it("carries every setting from the yaml", () => {
    const config = parse(FULL);
    expect(config.brandName).toBe("Other Brand");
    expect(config.timezone).toBe("Europe/London");
    expect(config.channel.templateLang).toBe("en_US");
    expect(config.eveningNotifications).toEqual({
      reminderHour: 17,
      summaryHour: 21,
    });
    expect(config.ownerChannel).toEqual({
      displayName: { en: "Front desk", he: "דלפק" },
    });
    expect(config.workerChannel).toEqual({
      displayName: { en: "Field crew", he: "צוות שטח" },
      register: { en: "Speak plainly.", he: "לדבר פשוט." },
    });
    const member = config.team.memberByPhone("972500000001");
    expect(member?.leadKey).toBe("owner");
    expect(member?.leadLabel).toBe("The Owner");
  });

  it("defaults hold no name", () => {
    const config = parse(BASE);
    expect(config.brandName).toBeUndefined();
    expect(config.eveningNotifications).toEqual({
      reminderHour: 18,
      summaryHour: 20,
    });
    expect(config.channel.templateLang).toBeUndefined();
    expect(config.ownerChannel).toBeUndefined();
    expect(config.workerChannel).toBeUndefined();
    expect(config.team.members[0]).not.toHaveProperty("leadKey");
    expect(config.team.members[0]).not.toHaveProperty("leadLabel");
  });

  it("refuses an unknown time zone, naming the field", () => {
    expect(() => parse(BASE.replace("Europe/London", "Mars/Olympus"))).toThrow(
      /timezone: unknown time zone "Mars\/Olympus"/
    );
  });

  it("refuses an hour outside the day, naming the field", () => {
    expect(() =>
      parse(`${BASE}eveningNotifications: { reminderHour: 24 }\n`)
    ).toThrow(/eveningNotifications\.reminderHour/);
  });
});

describe("a name", () => {
  const firm = "Cohen, Levi & Sons (Haifa)";

  it("may hold a comma and round brackets", () => {
    expect(shortNameSchema.parse(firm)).toBe(firm);
  });

  it.each(["a\nb", "a: b", "a\u200Bb", "*a*", "_a_", "a`b", "# a", "[a]"])(
    "stays refused: %j",
    (name) => {
      expect(shortNameSchema.safeParse(name).success).toBe(false);
    }
  );

  it("may hold only the signs the page lists", () => {
    const page = readFileSync(
      fileURLToPath(new URL("../../../docs/assistant.md", import.meta.url)),
      "utf8"
    );
    const line = page.split("- **Names.**")[1]!.split("\n- ")[0]!;
    const listed = (line.match(/`[^`]+`/g) ?? []).join("");
    const signs = Array.from({ length: 0x3000 }, (_, i) =>
      String.fromCodePoint(i)
    ).filter(
      (c) =>
        /[\p{P}\p{S}]/u.test(c) && shortNameSchema.safeParse(`a${c}a`).success
    );
    expect(signs.filter((c) => !listed.includes(c))).toEqual([]);
  });
});
