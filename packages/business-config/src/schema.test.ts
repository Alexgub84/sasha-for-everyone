import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { parseBusinessConfig, BusinessConfigError } from "./loader.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const FIXTURES = join(__dirname, "..", "tests", "fixtures");

function readFixture(name: string): string {
  return readFileSync(join(FIXTURES, name), "utf8");
}

describe("parseBusinessConfig — config refusals", () => {
  it("accepts the minimal valid fixture", () => {
    const config = parseBusinessConfig(readFixture("valid.yaml"), "fixture");
    expect(config.id).toBe("fixture-business");
    expect(config.team.phonesWithRole("admin")).toEqual(["972500000001"]);
    expect(config.team.phonesWithRole("worker")).toEqual(["972500000002"]);
    expect(config.channel.templates).toEqual({
      ownerUpdate: "example_owner_update",
      alert: "example_alert",
      meetingReminder: "example_meeting_reminder",
    });
  });

  it("refuses a team with no admin holding a phone (names team)", () => {
    expect(() =>
      parseBusinessConfig(readFixture("broken-no-admin.yaml"), "fixture")
    ).toThrow(BusinessConfigError);
    try {
      parseBusinessConfig(readFixture("broken-no-admin.yaml"), "fixture");
      expect.unreachable();
    } catch (err) {
      const message = (err as Error).message;
      expect(message).toContain("team");
      expect(message).toContain("admin");
    }
  });

  it("refuses a duplicate phone naming team[i].phone", () => {
    try {
      parseBusinessConfig(
        readFixture("broken-duplicate-phone.yaml"),
        "fixture"
      );
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain("team[1].phone");
    }
  });

  it("refuses a duplicate email naming team[i].email", () => {
    try {
      parseBusinessConfig(
        readFixture("broken-duplicate-email.yaml"),
        "fixture"
      );
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain("team[1].email");
    }
  });

  it("refuses a non-digit phone naming team[i].phone", () => {
    try {
      parseBusinessConfig(
        readFixture("broken-malformed-phone.yaml"),
        "fixture"
      );
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain("team[0].phone");
    }
  });

  it("refuses a member with neither phone nor email", () => {
    const yaml = `
id: fixture-business
timezone: "Europe/London"
displayName:
  en: "Fixture Business"
  he: "עסק לדוגמה"
team:
  - name: { he: "תמיר", en: "Tamir" }
    phone: "972500000001"
    roles: [admin]
  - name: { he: "דשבורד", en: "Dashboard" }
    roles: []
channel:
  templates:
    ownerUpdate: example_owner_update
    alert: example_alert
    meetingReminder: example_meeting_reminder
`;
    try {
      parseBusinessConfig(yaml, "fixture");
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain("team[1]");
      expect((err as Error).message).toContain("neither phone nor email");
    }
  });

  it("refuses a missing channel.templates.alert", () => {
    try {
      parseBusinessConfig(
        readFixture("broken-missing-template.yaml"),
        "fixture"
      );
      expect.unreachable();
    } catch (err) {
      expect((err as Error).message).toContain("channel.templates.alert");
    }
  });

  it("a dashboard-only member (roles: [], email only) is valid", () => {
    const yaml = `
id: fixture-business
timezone: "Europe/London"
displayName:
  en: "Fixture Business"
  he: "עסק לדוגמה"
team:
  - name: { he: "תמיר", en: "Tamir" }
    phone: "972500000001"
    roles: [admin]
  - name: { he: "דשבורד", en: "Dashboard" }
    email: "dashboard@example.com"
    roles: []
channel:
  templates:
    ownerUpdate: example_owner_update
    alert: example_alert
    meetingReminder: example_meeting_reminder
`;
    const config = parseBusinessConfig(yaml, "fixture");
    expect(config.team.memberByEmail("dashboard@example.com")?.name.en).toBe(
      "Dashboard"
    );
  });

  it("derives assistant from persona-identity and leaves it undefined without the block", () => {
    const withPersona = `
id: fixture-business
timezone: "Europe/London"
displayName: { en: "Fixture Business", he: "עסק לדוגמה" }
team:
  - name: { he: "תמיר", en: "Tamir" }
    phone: "972500000001"
    roles: [admin]
channel:
  templates:
    ownerUpdate: example_owner_update
    alert: example_alert
    meetingReminder: example_meeting_reminder
modules:
  persona-identity:
    name: { en: "Sasha", he: "סשה" }
    selfGender: feminine
`;
    const config = parseBusinessConfig(withPersona, "fixture");
    expect(config.assistant).toEqual({
      name: { en: "Sasha", he: "סשה" },
      selfGender: "feminine",
    });

    const withoutPersona = parseBusinessConfig(
      readFixture("valid.yaml"),
      "fixture"
    );
    expect(withoutPersona.assistant).toBeUndefined();
  });

  it("loads voicePleaseTypeMessage when present", () => {
    const withMessage = `
id: fixture-business
timezone: "Europe/London"
displayName: { en: "Fixture Business", he: "עסק לדוגמה" }
team:
  - name: { he: "תמיר", en: "Tamir" }
    phone: "972500000001"
    roles: [admin]
channel:
  templates:
    ownerUpdate: example_owner_update
    alert: example_alert
    meetingReminder: example_meeting_reminder
voicePleaseTypeMessage:
  he: "הודעה מותאמת"
  en: "custom message"
`;
    const config = parseBusinessConfig(withMessage, "fixture");
    expect(config.voicePleaseTypeMessage).toEqual({
      he: "הודעה מותאמת",
      en: "custom message",
    });
  });

  it("leaves voicePleaseTypeMessage undefined when absent — a settings file without it still loads", () => {
    const withoutMessage = parseBusinessConfig(
      readFixture("valid.yaml"),
      "fixture"
    );
    expect(withoutMessage.voicePleaseTypeMessage).toBeUndefined();
  });
});
