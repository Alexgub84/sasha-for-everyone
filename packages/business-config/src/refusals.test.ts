/**
 * Settings that look plausible but would not work, and files that cannot be
 * read: each is refused in words a person who does not write code can use.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse as parseYaml, stringify as toYaml } from "yaml";
import { loadBusinessConfig, parseBusinessConfig } from "./loader.js";

type Settings = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const BASE = readFileSync(
  fileURLToPath(new URL("../../../examples/garden-care.yaml", import.meta.url)),
  "utf8"
);

function changed(change: (s: Settings) => void): string {
  const settings = parseYaml(BASE) as Settings;
  change(settings);
  return toYaml(settings);
}

function errorFor(yamlText: string): string {
  try {
    parseBusinessConfig(yamlText, "file business.yaml");
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error("the settings were accepted");
}

function lineFor(message: string, field: string): string {
  const line = message.split("\n").find((l) => l.startsWith(`  - ${field}: `));
  expect(line, message).toBeDefined();
  expect(line).toContain("Example:");
  return line!;
}

const persona = (s: Settings): Settings => s.modules["persona-identity"];

const REFUSED: Array<[string, (s: Settings) => void, string, RegExp]> = [
  ...["05" + "00000001", "07700900123", "004477009001"].map(
    (phone): [string, (s: Settings) => void, string, RegExp] => [
      `a phone starting with 0 (${phone.slice(0, 2)}...)`,
      (s) => (s.team[0].phone = phone),
      "team[0].phone",
      /country code.*never.*0/,
    ]
  ),
  [
    "an assistant without a Hebrew name",
    (s) => delete persona(s).name.he,
    "modules.persona-identity.name.he",
    /missing/,
  ],
  [
    "an assistant without a name",
    (s) => delete persona(s).name,
    "modules.persona-identity.name",
    /missing/,
  ],
  [
    "an assistant with an unknown gender",
    (s) => (persona(s).selfGender = "female"),
    "modules.persona-identity.selfGender",
    /must be one of: feminine, masculine, neutral/,
  ],
  [
    "an empty assistant block",
    (s) => (s.modules["persona-identity"] = null),
    "modules.persona-identity",
    /is empty/,
  ],
  ...["+03:00", "-0500", "Etc/GMT+3", "EST"].map(
    (zone): [string, (s: Settings) => void, string, RegExp] => [
      `the time zone ${zone}`,
      (s) => (s.timezone = zone),
      "timezone",
      /place.*offset does not (move|change)/,
    ]
  ),
  [
    "a business name of spaces",
    (s) => (s.displayName.en = "   "),
    "displayName.en",
    /is empty/,
  ],
  [
    "a brand name of spaces",
    (s) => (s.brandName = "  "),
    "brandName",
    /is empty/,
  ],
  [
    "a team name of spaces",
    (s) => (s.team[0].name.he = " "),
    "team[0].name.he",
    /is empty/,
  ],
  ...["ftp://example.com/x", "mailto:owner@example.com"].map(
    (url): [string, (s: Settings) => void, string, RegExp] => [
      `the web address ${url.split(":")[0]}`,
      (s) => (s.event.pageUrl = url),
      "event.pageUrl",
      /http/,
    ]
  ),
  [
    "a setting left with no value",
    (s) => (s.brandName = null),
    "brandName",
    /is empty/,
  ],
  ["no time zone", (s) => delete s.timezone, "timezone", /missing/],
  [
    "two people with the same leadKey",
    (s) => (s.team[1].leadKey = s.team[0].leadKey),
    "team[1].leadKey",
    /already used by team\[0\]/,
  ],
  [
    "a leadKey that stands for the assistant",
    (s) => (s.team[1].leadKey = "assistant"),
    "team[1].leadKey",
    /reserved for the assistant/,
  ],
  ["an empty time zone", (s) => (s.timezone = ""), "timezone", /is empty/],
  [
    "a contact of two lines",
    (s) => (s.contact = "050-0000000\nsecond line"),
    "contact",
    /one line/,
  ],
  [
    "a very long contact",
    (s) => (s.contact = "x".repeat(101)),
    "contact",
    /100 characters/,
  ],
  [
    "an empty list of languages",
    (s) => (s.supportedLangs = []),
    "supportedLangs",
    /is empty/,
  ],
  [
    "a language that can never be the default",
    (s) => (s.defaultLang = "ru"),
    "defaultLang",
    /must be one of: en, he, ar, zh, am, ti/,
  ],
  [
    "only languages that can never be the default",
    (s) => {
      s.supportedLangs = ["ru", "th"];
      delete s.defaultLang;
    },
    "supportedLangs",
    /can be the default.*en, he, ar, zh, am, ti/,
  ],
];

describe("settings that would not work are refused", () => {
  it.each(REFUSED)("%s", (_name, change, field, fault) => {
    expect(lineFor(errorFor(changed(change)), field)).toMatch(fault);
  });

  it("suggests only a default language the business supports", () => {
    const line = lineFor(
      errorFor(changed((s) => (s.supportedLangs = ["ru", "ar"]))),
      "defaultLang"
    );
    expect(line.split("Example:")[1].trim()).toBe("defaultLang: ar");
  });

  it("takes an assistant with no gender as neutral", () => {
    const config = parseBusinessConfig(
      changed((s) => delete persona(s).selfGender),
      "test"
    );
    expect(config.assistant?.selfGender).toBe("neutral");
  });

  it("accepts the international number of any country, and UTC", () => {
    for (const phone of ["447700900123", "12025550123"]) {
      const config = parseBusinessConfig(
        changed((s) => {
          s.team[1].phone = phone;
          s.timezone = "UTC";
        }),
        "test"
      );
      expect(config.team.memberByPhone(phone)).toBeDefined();
    }
  });
});

describe("a suggestion only for a word that is really close", () => {
  it.each([
    ["timzone", "timezone"],
    ["brandname", "brandName"],
    ["chanel", "channel"],
  ])("%s: %s", (typed, meant) => {
    expect(errorFor(changed((s) => (s[typed] = "x")))).toContain(
      `Did you mean ${meant}?`
    );
  });

  it.each(["x", "tz", "color", "owner", "notes"])("%s: none", (typed) => {
    const message = errorFor(changed((s) => (s[typed] = "x")));
    expect(message).not.toContain("Did you mean");
    expect(message).toContain("The names allowed here are:");
  });
});

describe("a long value is shortened in the message", () => {
  const long = "z".repeat(500);
  it.each<[string, (s: Settings) => void]>([
    ["time zone", (s) => (s.timezone = long)],
    ["unknown setting", (s) => (s[long] = "x")],
  ])("%s", (_name, change) => {
    const message = errorFor(changed(change));
    expect(message).not.toContain("z".repeat(60));
    expect(message).toContain("...");
  });
});

describe("a file that cannot be read", () => {
  afterEach(() => vi.restoreAllMocks());

  // Invented text that must never come back in a message or a warning.
  const SECRET = "keep-this-line-out";

  it.each<[string, string, RegExp]>([
    [
      "two documents",
      `id: ${SECRET}\n---\nid: b\n`,
      /line 2.*more than one document.*---/,
    ],
    [
      "an alias that points nowhere",
      `id: x\nbrandVoice: *${SECRET}\n`,
      /line 2.*\*/,
    ],
    [
      "nesting too deep",
      `id: ${"[".repeat(5000)}${"]".repeat(5000)}\n`,
      /line 1.*nested too deeply/,
    ],
    [
      "an unknown tag",
      `id: x\nbrandVoice: !shout ${SECRET}\n`,
      /line 2.*starting with !/,
    ],
    [
      "a setting written twice",
      `id: ${SECRET}\nid: b\n`,
      /line 2.*written twice/,
    ],
    ["a tab", `team:\n\tname: ${SECRET}\n`, /line 2.*tab/],
  ])("%s", (_name, text, says) => {
    const warned = vi.spyOn(process, "emitWarning");
    const logged = vi.spyOn(console, "warn");
    const message = errorFor(text);
    expect(message).toMatch(says);
    expect(message).toContain("Example:");
    expect(message).not.toContain(SECRET);
    expect(message).not.toMatch(
      /parseAllDocuments|Unresolved|Maximum call|RangeError|ReferenceError|YAML\w*Error/
    );
    expect(warned).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  const NO_RUNTIME_TEXT = /E[A-Z]{3,}|Error:|syscall|header check/;

  it("a folder instead of a file", () => {
    // A name that reads like an error code, as a random one sometimes does.
    const folder = mkdtempSync(join(tmpdir(), "EISDIR-"));
    expect(() => loadBusinessConfig({ path: folder })).toThrow(
      /is a folder, not a file.*Example:/s
    );
    // The path is theirs, not ours: only the rest is judged.
    expect(() => {
      try {
        loadBusinessConfig({ path: folder });
      } catch (err) {
        throw new Error((err as Error).message.replaceAll(folder, ""));
      }
    }).not.toThrow(NO_RUNTIME_TEXT);
  });

  it("a file that does not exist", () => {
    const load = () => loadBusinessConfig({ path: "/nowhere/business.yaml" });
    expect(load).toThrow(/there is no such file/);
    expect(load).not.toThrow(NO_RUNTIME_TEXT);
  });

  it("a damaged compressed value", () => {
    const damaged = Buffer.from([0x1f, 0x8b, 1, 2, 3]).toString("base64");
    const load = () => loadBusinessConfig({ b64: damaged });
    expect(load).toThrow(/BUSINESS_CONFIG_B64.*damaged.*Example:/s);
    expect(load).not.toThrow(NO_RUNTIME_TEXT);
  });
});
