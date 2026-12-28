import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { parseConfig, SETTING_NAMES } from "./config.js";
import { ENV } from "../tests/helpers/outside-world.js";

afterEach(() => vi.restoreAllMocks());

const refusal = (env: Record<string, string>): string => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    parseConfig(env);
  } catch (err) {
    return (err as Error).message;
  }
  return "";
};

describe("settings from the environment", () => {
  it("names each missing setting with an example", () => {
    const message = refusal({});
    for (const name of Object.keys(ENV)) {
      if (name === "INBOUND_DEBOUNCE_MS") continue;
      expect(message).toMatch(new RegExp(`${name}: is missing\\. Example: `));
    }
  });

  it("never repeats a value, which may be a secret", () => {
    const message = refusal({
      ...ENV,
      LOG_LEVEL: "my-secret-value",
      META_GRAPH_VERSION: "another-secret",
      PORT: "third-secret",
    });
    expect(message).toContain("LOG_LEVEL: must be one of");
    expect(message).not.toContain("secret");
  });

  it("is documented setting by setting in .env.example", () => {
    const file = readFileSync(
      new URL("../.env.example", import.meta.url),
      "utf8"
    );
    const listed = [...file.matchAll(/^#? ?([A-Z][A-Z0-9_]+)=/gm)];
    expect(listed.map((m) => m[1]).sort()).toEqual([...SETTING_NAMES].sort());
  });

  it("has sensible defaults for the model and for what is new", () => {
    const config = parseConfig(ENV);
    expect(config.AI_MODEL).toBe("claude-sonnet-5-6");
    expect(config.AI_MAX_ANSWER_TOKENS).toBe(4000);
    expect(config.INBOUND_RECOVERY_MINUTES).toBe(60);
    expect(config.INBOUND_KEEP_DAYS).toBe(14);
  });

  // createDbClient, the one place that reads the address, removes them.
  it("accepts a database address pasted with a line break", () => {
    const url = ` ${ENV.DATABASE_URL}\r\n`;
    expect(parseConfig({ ...ENV, DATABASE_URL: url }).DATABASE_URL).toBe(url);
  });

  it("takes an empty line as not given", () => {
    expect(
      parseConfig({ ...ENV, TRANSCRIPTION_API_KEY: "" }).TRANSCRIPTION_API_KEY
    ).toBeUndefined();
  });

  const KEYS = [
    "AI_API_KEY",
    "AI_MODEL",
    "AI_FALLBACK_API_KEY",
    "TRANSCRIPTION_API_KEY",
    "LOGTAIL_TOKEN",
    "META_WA_TOKEN",
    "META_APP_SECRET",
    "META_PHONE_NUMBER_ID",
    "META_WEBHOOK_VERIFY_TOKEN",
    "META_GRAPH_VERSION",
    "LOG_LEVEL",
  ] as const;

  it.each(KEYS)("takes %s pasted with spaces and a line break", (name) => {
    const value =
      { META_GRAPH_VERSION: "v25.0", LOG_LEVEL: "warn" }[name as string] ??
      "pasted-value";
    const config = parseConfig({ ...ENV, [name]: `  ${value}\r\n` });
    expect(config[name]).toBe(value);
  });

  it.each(KEYS)("refuses %s with a space inside, without its value", (name) => {
    const message = refusal({ ...ENV, [name]: "secret-one secret-two" });
    expect(message).toMatch(new RegExp(`${name}: .*Example: `));
    expect(message).not.toContain("secret");
    expect(message.match(new RegExp(`${name}:`, "g"))).toHaveLength(1);
  });

  it("takes a key of only spaces as not given", () => {
    expect(refusal({ ...ENV, AI_API_KEY: "  \n" })).toContain(
      "AI_API_KEY: is empty. Example: "
    );
  });

  it("gives a wrong number an example", () => {
    const message = refusal({
      ...ENV,
      PORT: "abc",
      INBOUND_DEBOUNCE_MS: "-1",
      LOG_LEVEL: "loud",
      ALLOWED_RECIPIENTS: "+972",
    });
    for (const name of ["PORT", "INBOUND_DEBOUNCE_MS", "LOG_LEVEL"]) {
      expect(message).toMatch(new RegExp(`${name}: .*Example: ${name}=`));
    }
    expect(message).toMatch(/ALLOWED_RECIPIENTS.*Example: /);
  });

  it.each(["65536", "700000"])("refuses the port %s", (port) => {
    expect(refusal({ ...ENV, PORT: port })).toMatch(
      /PORT: .*65535.*Example: PORT=3000/
    );
  });

  it("takes the last port there is", () => {
    expect(parseConfig({ ...ENV, PORT: "65535" }).PORT).toBe(65535);
  });

  it.each(["hebrew", "h", "he-IL", "12"])(
    "refuses %s as the transcription language",
    (hint) => {
      expect(refusal({ ...ENV, TRANSCRIPTION_LANGUAGE_HINT: hint })).toContain(
        "Example: TRANSCRIPTION_LANGUAGE_HINT=he"
      );
    }
  );

  it.each(["999.999.999.999", ",", "", "my_host", "a..b", "host:3000"])(
    "refuses %j as the host",
    (host) => {
      expect(refusal({ ...ENV, HOST: host })).toMatch(
        /HOST: .*Example: HOST=0\.0\.0\.0/
      );
    }
  );

  it.each([
    "0.0.0.0",
    "127.0.0.1",
    "::",
    "::1",
    "localhost",
    "app-1.Example.com",
  ])("takes %s as the host", (host) => {
    expect(parseConfig({ ...ENV, HOST: host }).HOST).toBe(host);
  });

  it.each(["HE", "He"])("reads the transcription language %s as he", (hint) => {
    expect(
      parseConfig({ ...ENV, TRANSCRIPTION_LANGUAGE_HINT: hint })
        .TRANSCRIPTION_LANGUAGE_HINT
    ).toBe("he");
  });

  const UNSEEN = [
    "\u200B",
    "\u200C",
    "\u200D",
    "\u200E",
    "\u200F",
    "\u00AD",
    "\u2060",
    "\u2066",
    "\uFEFF",
    "\u00A0",
  ];

  it.each(UNSEEN)("removes %j from around a key", (mark) => {
    const value = `${mark} pasted-value${mark}\n${mark}`;
    expect(parseConfig({ ...ENV, AI_API_KEY: value }).AI_API_KEY).toBe(
      "pasted-value"
    );
  });

  it.each(UNSEEN)("refuses %j inside a key", (mark) => {
    const message = refusal({
      ...ENV,
      AI_API_KEY: `secret-one${mark}secret-two`,
    });
    expect(message).toMatch(/AI_API_KEY: .*Example: /);
    expect(message).not.toContain("secret");
  });
});
