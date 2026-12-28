/**
 * Whole-file scenarios: the invented businesses load, and each mistake a person
 * can make in the settings file is answered with the field, what is wrong and an
 * example of a right value.
 */
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify as toYaml } from "yaml";
import { loadBusinessConfig, parseBusinessConfig } from "./loader.js";

const examplePath = (name: string): string =>
  fileURLToPath(new URL(`../../../examples/${name}.yaml`, import.meta.url));

describe("the invented businesses load", () => {
  it("garden care: Hebrew first, owner, worker and a web-only member", () => {
    const config = loadBusinessConfig({ path: examplePath("garden-care") });
    expect(config.defaultLang).toBe("he");
    expect(config.team.phonesWithRole("admin")).toEqual(["972500000001"]);
    expect(config.team.phonesWithRole("worker")).toEqual(["972500000002"]);
    expect(config.team.memberByEmail("dashboard@example.com")?.roles).toEqual(
      []
    );
    expect(config.event?.followUpMeeting?.durationMinutes).toBe(20);
    expect(config.assistant?.name.he).toBe("סשה");
  });

  it("nail studio: English first, another zone, one person with two roles", () => {
    const config = loadBusinessConfig({ path: examplePath("nail-salon") });
    expect(config.defaultLang).toBe("en");
    expect(config.timezone).toBe("Europe/London");
    expect(config.team.phonesWithRole("admin")).toEqual(["972500000031"]);
    expect(config.team.phonesWithRole("worker")).toEqual([
      "972500000031",
      "972500000032",
    ]);
    expect(config.event).toBeUndefined();
    expect(config.assistant?.name.en).toBe("Mika");
  });

  it("required fields only: everything else has a default or is absent", () => {
    const config = loadBusinessConfig({ path: examplePath("required-only") });
    expect(config.defaultLang).toBe("en");
    expect(config.timezone).toBe("Europe/London");
    expect(config.eveningNotifications).toEqual({
      reminderHour: 18,
      summaryHour: 20,
    });
    expect(config.enabledModules.size).toBe(0);
    expect(config.assistant).toBeUndefined();
  });
});

type Settings = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function errorFor(yamlText: string): string {
  try {
    parseBusinessConfig(yamlText, "file business.yaml");
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error("the settings were accepted");
}

/** The garden-care example with one thing broken. */
function broken(breakIt: (s: Settings) => void): string {
  const settings = parseYaml(
    readFileSync(examplePath("garden-care"), "utf8")
  ) as Settings;
  breakIt(settings);
  return errorFor(toYaml(settings));
}

/** [the mistake, how to make it, the field, what is wrong, the right value] */
const MISTAKES: Array<[string, (s: Settings) => void, string, RegExp, string]> =
  [
    ["no id", (s) => delete s.id, "id", /missing/, '"my-business"'],
    [
      "no Hebrew business name",
      (s) => delete s.displayName.he,
      "displayName.he",
      /missing/,
      '"העסק שלי"',
    ],
    [
      "an empty business name",
      (s) => (s.displayName.en = ""),
      "displayName.en",
      /empty/,
      '"My Business"',
    ],
    [
      "the name written as one text",
      (s) => (s.displayName = "My Business"),
      "displayName",
      /en:.*he:|parts/,
      '{ en: "My Business", he: "העסק שלי" }',
    ],
    [
      "an unsupported default language",
      (s) => (s.defaultLang = "fr"),
      "defaultLang",
      /must be one of: en, he/,
      "he",
    ],
    [
      "a language written in Hebrew",
      (s) => (s.supportedLangs = ["עברית"]),
      "supportedLangs[0]",
      /must be one of: en, he/,
      "[he, en]",
    ],
    [
      "a default language that is not supported",
      (s) => (s.supportedLangs = ["en"]),
      "defaultLang",
      /must be one of supportedLangs/,
      "en",
    ],
    [
      "an unknown time zone",
      (s) => (s.timezone = "Israel Time"),
      "timezone",
      /unknown time zone "Israel Time"/,
      '"Asia/Jerusalem"',
    ],
    [
      "a phone with a plus and dashes",
      (s) => (s.team[0].phone = "+972-50-000-0001"),
      "team[0].phone",
      /digits only/,
      '"972500000001"',
    ],
    [
      "a phone without quotes",
      (s) => (s.team[0].phone = 972500000001),
      "team[0].phone",
      /quotes/,
      '"972500000001"',
    ],
    [
      "an e-mail without @",
      (s) => (s.team[0].email = "owner.example.com"),
      "team[0].email",
      /not a valid e-mail/,
      '"owner@example.com"',
    ],
    [
      "a role that does not exist",
      (s) => (s.team[1].roles = ["boss"]),
      "team[1].roles[0]",
      /must be one of: admin, worker/,
      "[admin]",
    ],
    [
      "nobody is admin",
      (s) => (s.team[0].roles = ["worker"]),
      "team",
      /at least one admin/,
      "roles: [admin]",
    ],
    [
      "the same phone twice",
      (s) => (s.team[1].phone = s.team[0].phone),
      "team[1].phone",
      /already used by team\[0\]/,
      '"972500000001"',
    ],
    [
      "a person with no phone and no e-mail",
      (s) => delete s.team[2].email,
      "team[2]",
      /neither phone nor email/,
      "phone:",
    ],
    ["no channel", (s) => delete s.channel, "channel", /missing/, "templates:"],
    [
      "a missing message template",
      (s) => delete s.channel.templates.alert,
      "channel.templates.alert",
      /missing/,
      "my_alert",
    ],
    [
      "an hour that does not exist",
      (s) => (s.eveningNotifications.reminderHour = 24),
      "eveningNotifications.reminderHour",
      /23 or less/,
      "18",
    ],
    [
      "an hour written in words",
      (s) => (s.eveningNotifications.summaryHour = "שמונה"),
      "eveningNotifications.summaryHour",
      /number/,
      "20",
    ],
    [
      "a page address without https",
      (s) => (s.event.pageUrl = "my-site"),
      "event.pageUrl",
      /not a web address/,
      '"https://example.com/events"',
    ],
    [
      "a meeting of zero minutes",
      (s) => (s.event.followUpMeeting.durationMinutes = 0),
      "event.followUpMeeting.durationMinutes",
      /more than 0/,
      "60",
    ],
    [
      "a misspelled setting",
      (s) => (s.timzone = "Europe/London"),
      "timzone",
      /no setting with this name.*timezone/,
      '"Asia/Jerusalem"',
    ],
    [
      "a misspelled setting inside a person",
      (s) => (s.team[1].role = ["worker"]),
      "team[1].role",
      /no setting with this name.*roles/,
      "[admin]",
    ],
    [
      "a switch that does not exist",
      (s) => (s.instances = { partner: { enabled: true } }),
      "instances",
      /no setting with this name/,
      "remove",
    ],
  ];

describe("each wrong setting says the field, the fault and a right value", () => {
  it.each(MISTAKES)("%s", (_name, breakIt, field, fault, right) => {
    const message = broken(breakIt);
    const line = message
      .split("\n")
      .find((l) => l.startsWith(`  - ${field}: `));
    expect(line, message).toBeDefined();
    expect(line).toMatch(fault);
    expect(line).toContain("Example:");
    expect(line!.split("Example:")[1]).toContain(right);
  });

  it("reports every mistake at once, not only the first", () => {
    const message = broken((s) => {
      delete s.id;
      s.timezone = "Nowhere";
    });
    expect(message).toContain("  - id: ");
    expect(message).toContain("  - timezone: ");
  });

  it("never prints the library's own wording", () => {
    for (const [, breakIt] of MISTAKES) {
      expect(broken(breakIt)).not.toMatch(
        /Invalid input|Invalid option|expected \w+, received|Unrecognized key|Too (big|small)/
      );
    }
  });

  it("an empty file says it is empty and points to an example", () => {
    expect(errorFor("")).toMatch(/empty.*examples\/required-only\.yaml/s);
  });

  it("a file that is not yaml says which line, without repeating the file", () => {
    const message = errorFor('id: x\nteam:\n  - phone: "972500000021\n');
    expect(message).toMatch(/line \d+/);
    expect(message).not.toContain("972500000021");
  });

  it("a missing file says how to name the right one", () => {
    expect(() =>
      loadBusinessConfig({ path: "/nowhere/business.yaml" })
    ).toThrow(
      /cannot read \/nowhere\/business\.yaml.*Example: BUSINESS_CONFIG_PATH=/s
    );
  });

  it("no source at all shows an example of each", () => {
    expect(() => loadBusinessConfig({})).toThrow(
      /Example: BUSINESS_CONFIG_PATH=\.\/business\.yaml/
    );
  });
});
