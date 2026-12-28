import { describe, it, expect } from "vitest";
import { gzipSync } from "node:zlib";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
  loadBusinessConfig,
  describeBusinessConfigSource,
  BusinessConfigError,
} from "./loader.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const VALID_PATH = join(__dirname, "..", "tests", "fixtures", "valid.yaml");
const BROKEN_PATH = join(
  __dirname,
  "..",
  "tests",
  "fixtures",
  "broken-no-admin.yaml"
);

function plainB64(path: string): string {
  return Buffer.from(readFileSync(path, "utf8"), "utf8").toString("base64");
}

function gzipB64(path: string): string {
  return gzipSync(readFileSync(path, "utf8")).toString("base64");
}

describe("loadBusinessConfig — source precedence", () => {
  it("BUSINESS_CONFIG_B64 wins over BUSINESS_CONFIG_PATH", () => {
    const config = loadBusinessConfig({
      b64: plainB64(VALID_PATH),
      path: "/does/not/exist.yaml",
    });
    expect(config.id).toBe("fixture-business");
  });

  it("falls back to BUSINESS_CONFIG_PATH when b64 is absent", () => {
    const config = loadBusinessConfig({ path: VALID_PATH });
    expect(config.id).toBe("fixture-business");
  });

  it("fails naming BUSINESS_CONFIG_B64 on bad base64", () => {
    try {
      // Decodes to bytes that are not yaml.
      loadBusinessConfig({ b64: "not valid base64!!" });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BusinessConfigError);
      expect((err as Error).message).toContain("BUSINESS_CONFIG_B64");
    }
  });

  it("fails naming both when neither source is set", () => {
    try {
      loadBusinessConfig({});
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BusinessConfigError);
      expect((err as Error).message).toContain("BUSINESS_CONFIG_B64");
      expect((err as Error).message).toContain("BUSINESS_CONFIG_PATH");
    }
  });

  it("loads from plain base64", () => {
    const config = loadBusinessConfig({ b64: plainB64(VALID_PATH) });
    expect(config.id).toBe("fixture-business");
  });

  it("loads from gzip-then-base64", () => {
    const config = loadBusinessConfig({ b64: gzipB64(VALID_PATH) });
    expect(config.id).toBe("fixture-business");
  });

  it("a config refusal surfaces through loadBusinessConfig too (path source)", () => {
    try {
      loadBusinessConfig({ path: BROKEN_PATH });
      expect.unreachable();
    } catch (err) {
      expect(err).toBeInstanceOf(BusinessConfigError);
      expect((err as Error).message).toContain("admin");
    }
  });
});

describe("describeBusinessConfigSource", () => {
  it("prefers b64 when both are set", () => {
    expect(
      describeBusinessConfigSource({ b64: "x", path: "./business.yaml" })
    ).toBe("env BUSINESS_CONFIG_B64");
  });

  it("falls back to the path", () => {
    expect(describeBusinessConfigSource({ path: "./business.yaml" })).toBe(
      "file ./business.yaml"
    );
  });
});
