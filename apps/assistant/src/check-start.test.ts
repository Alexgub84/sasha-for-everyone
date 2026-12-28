/** The start's own check: every fault at once, and never a value of a setting. */
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ENV, exampleBusiness } from "../tests/helpers/outside-world.js";
import { checkStart } from "./check-start.js";
import { parseConfig } from "./config.js";
import { ALL_MODULES, checkModules } from "./modules/index.js";
import type { BotModule } from "./modules/types.js";

const EXAMPLE = readFileSync(
  new URL("../../../examples/garden-care.yaml", import.meta.url),
  "utf8"
);

const env = (
  change: (yaml: string) => string = (yaml) => yaml,
  more: Record<string, string> = {}
): Record<string, string> => ({
  ...ENV,
  BUSINESS_CONFIG_B64: Buffer.from(change(EXAMPLE)).toString("base64"),
  ...more,
});

const faults = (given: Record<string, string>): string[] => {
  const checked = checkStart(given);
  return checked.ok ? [] : checked.faults;
};

const fields = (lines: string[]): string[] =>
  lines.map((line) => line.split(":")[0]!);

const BROKEN_ENV = {
  AI_API_KEY: "",
  META_WA_TOKEN: "secret-one secret-two",
  PORT: "secret-port",
  DATABASE_URL: "secret-address",
};

describe("the check of the start", () => {
  it("accepts settings the assistant can start with", () => {
    expect(checkStart(env()).ok).toBe(true);
  });

  it("names every fault of the environment, the file and the modules", () => {
    const lines = faults(
      env(
        (yaml) =>
          yaml
            .replace(/^timezone: .*$/m, 'timezone: "Mars/Olympus"')
            .replace("\nmodules:", "\nmodules:\n  no-such: {}"),
        BROKEN_ENV
      )
    );
    expect(fields(lines).sort()).toEqual(
      [...Object.keys(BROKEN_ENV), "timezone", "modules.no-such"].sort()
    );
    expect(lines.join("\n")).not.toContain("secret");
  });

  it("names every fault of the modules of a good file", () => {
    const lines = faults(
      env(
        (yaml) =>
          yaml.replace(
            "\nmodules:",
            "\nmodules:\n  no-such: {}\n  stop-request: { enabled: maybe }"
          ),
        { AI_API_KEY: "" }
      )
    );
    expect(fields(lines)).toEqual(
      expect.arrayContaining([
        "AI_API_KEY",
        "modules.no-such",
        "modules.stop-request.enabled",
      ])
    );
    for (const line of lines.filter((l) => l.includes(".enabled"))) {
      expect(line).toContain("Example: ");
    }
  });

  it("keeps every fault of one settings file", () => {
    const lines = faults(
      env((yaml) =>
        yaml
          .replace(/^timezone: .*$/m, 'timezone: "Mars/Olympus"')
          .replace(/^defaultLang: .*$/m, "defaultLang: 5")
          .replace(/^brandName: .*$/m, 'brandName: ""')
      )
    );
    expect(fields(lines)).toEqual(
      expect.arrayContaining(["timezone", "defaultLang", "brandName"])
    );
  });

  it.each([
    ["a bad % code in the password", "postgresql://u:ab%zz@127.0.0.1:1/d"],
    [
      "an option the driver does not take",
      "postgresql://u:ab@127.0.0.1:1/d?target_session_attrs=zz",
    ],
  ])("refuses a database address with %s", (_, url) => {
    const lines = faults(env(undefined, { DATABASE_URL: url }));
    expect(fields(lines)).toEqual(["DATABASE_URL"]);
    expect(lines.join("\n")).not.toContain("u:ab");
  });

  it("says one line for one field", () => {
    const lines = faults(
      env((yaml) =>
        yaml
          .replace(/^timezone: .*$/m, "")
          .replace(
            'name: { en: "Sasha", he: "סשה" }',
            'name: { en: "Sa:sha", he: "סשה" }'
          )
      )
    );
    expect(fields(lines)).toEqual([...new Set(fields(lines))]);
    expect(fields(lines)).toContain("modules.persona-identity.name.en");
  });

  it("does not repeat the path of a file it cannot read", () => {
    const lines = faults({
      ...ENV,
      BUSINESS_CONFIG_PATH: "/secret/business.yaml",
    });
    expect(fields(lines)).toEqual(["BUSINESS_CONFIG_PATH"]);
    expect(lines.join("\n")).not.toContain("secret");
  });

  const SCHEMA_FIELDS = ALL_MODULES.flatMap((module) =>
    Object.keys((module.dataSchema as z.ZodObject).shape ?? {}).map(
      (field) => [module.id, field] as const
    )
  ).filter(([id]) => id !== "core-identity");

  it.each(SCHEMA_FIELDS)("has its own example for %s.%s", (id, field) => {
    const business = exampleBusiness("garden-care");
    const blocks = new Map(business.enabledModules);
    blocks.set(id, { ...(blocks.get(id) as object), [field]: 5 });
    const [line] = checkModules(parseConfig(ENV), {
      ...business,
      enabledModules: blocks,
    });
    expect(line).toMatch(
      new RegExp(`^modules\\.${id}\\.${field}: .+Example: ${field}: `)
    );
  });
});

describe("a part's setting written in the wrong block", () => {
  const module = (id: string, more: Partial<BotModule> = {}): BotModule => ({
    id,
    version: "1",
    dataSchema: z.unknown(),
    promptOrder: 900,
    channels: ["customer"],
    toolNames: {},
    systemPromptFragment: () => null,
    ...more,
  });
  const MODULES = [
    module("meetings", {
      parts: [
        module("reminders", { setting: "reminders" }),
        module("summary", { setting: "eveningSummary" }),
      ],
    }),
  ];
  const check = (blocks: [string, unknown][]): string[] =>
    checkModules(
      parseConfig(ENV),
      { ...exampleBusiness("garden-care"), enabledModules: new Map(blocks) },
      MODULES
    );

  it.each(["reminders", "eveningSummary"])(
    "is refused and the right place is named (%s)",
    (setting) => {
      expect(
        check([
          ["meetings", {}],
          ["reminders", { [setting]: false }],
        ])
      ).toEqual([
        `modules.reminders.${setting}: it is read in the block of meetings. Example: modules.meetings.${setting}: false`,
      ]);
    }
  );

  it("is accepted in the right block", () => {
    expect(check([["meetings", { reminders: false }]])).toEqual([]);
  });
});

describe("a field no module knows", () => {
  const added = (line: string) => (yaml: string) =>
    yaml.replace(/^( +)selfGender: .*$/m, (found, indent) =>
      [found, `${indent}${line}`].join("\n")
    );

  it("is refused inside a module block, nested ones too", () => {
    const lines = faults(
      env((yaml) =>
        added("selfGendr: feminine")(yaml).replace(
          /^modules:\r?\n/m,
          'modules:\n  safety-rails: { redirectGoal: { en: "a", he: "b", ar: "secret" } }\n'
        )
      )
    );
    expect(fields(lines).sort()).toEqual([
      "modules.persona-identity.selfGendr",
      "modules.safety-rails.redirectGoal.ar",
    ]);
    expect(lines.join("\n")).not.toContain("secret");
  });

  it("is not repeated when it does not look like a name", () => {
    const lines = faults(env(added('"972500000077": x')));
    expect(fields(lines)).toEqual(["modules.persona-identity.(not shown)"]);
    expect(lines.join("\n")).not.toContain("972500000077");
  });

  const slice: BotModule = {
    id: "sample-slice",
    version: "1.0.0",
    setting: "firstSlice",
    dataSchema: z.object({}),
    promptOrder: 61,
    channels: ["customer"],
    toolNames: {},
    systemPromptFragment: () => null,
  };
  const lead: BotModule = {
    ...slice,
    id: "sample",
    setting: undefined,
    parts: [slice],
  };
  const other: BotModule = { ...slice, id: "other", setting: undefined };

  it("names the block where a part's setting is read", () => {
    const business = {
      ...exampleBusiness("garden-care"),
      enabledModules: new Map<string, unknown>([
        ["other", { firstSlice: false }],
        ["sample", { firstSlice: false }],
      ]),
    };
    expect(checkModules(parseConfig(ENV), business, [lead, other])).toEqual([
      "modules.other.firstSlice: it is read in the block of sample. Example: modules.sample.firstSlice: false",
    ]);
  });
});
