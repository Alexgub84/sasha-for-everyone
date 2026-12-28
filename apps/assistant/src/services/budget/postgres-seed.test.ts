import {
  describe,
  it,
  expect,
  beforeAll,
  beforeEach,
  afterAll,
  vi,
} from "vitest";
import postgres from "postgres";
import { randomUUID } from "node:crypto";
import { aiCalls, sessions, sessionMessages } from "@sasha/db/schema";
import { loadDaily24hTokens } from "./postgres-seed.js";
import type { PinoLike } from "../../modules/types.js";
import {
  createTestDb,
  type TestDb,
} from "../../../../../packages/db/tests/test-db.js";

const silentLog: PinoLike = {
  debug: vi.fn(),
  info: vi.fn(),
  warn: vi.fn(),
  error: vi.fn(),
};

describe("loadDaily24hTokens", () => {
  let testDb: TestDb;
  let sql: TestDb["sql"];
  let db: TestDb["db"];

  beforeAll(async () => {
    testDb = await createTestDb();
    ({ sql, db } = testDb);
  });

  beforeEach(async () => {
    await db.delete(aiCalls);
    await db.delete(sessionMessages);
    await db.delete(sessions);
  });

  afterAll(async () => {
    await testDb?.drop();
  });

  async function seedSession(): Promise<string> {
    const key = `pg-seed-test|${randomUUID()}`;
    await db.insert(sessions).values({
      key,
      phoneNumber: "972500000000",
      chatId: key,
    });
    return key;
  }

  async function insertCall(
    sessionKey: string,
    promptTokens: number,
    completionTokens: number,
    createdAt: Date,
    cacheReadInputTokens = 0,
    cacheCreationInputTokens = 0
  ): Promise<void> {
    await db.insert(aiCalls).values({
      sessionKey,
      chatId: sessionKey,
      requestId: randomUUID(),
      model: "claude-sonnet-4-6",
      systemPrompt: "sys",
      messages: [],
      responseText: "ok",
      toolCalls: null,
      promptTokens,
      completionTokens,
      cacheReadInputTokens,
      cacheCreationInputTokens,
      latencyMs: 100,
      createdAt,
    });
  }

  it("returns 0 when ai_calls is empty", async () => {
    const total = await loadDaily24hTokens(sql, silentLog);
    expect(total).toBe(0);
  });

  it("counts a row once: cached tokens are inside prompt_tokens", async () => {
    const key = await seedSession();
    await insertCall(key, 26_160, 67, new Date(), 26_018, 0);

    expect(await loadDaily24hTokens(sql, silentLog)).toBe(26_227);
  });

  it("excludes rows older than 24h", async () => {
    const key = await seedSession();
    const now = new Date();
    await insertCall(key, 100, 50, now); // counted
    await insertCall(
      key,
      999_999,
      999_999,
      new Date(now.getTime() - 25 * 60 * 60 * 1000) // 25h ago — excluded
    );

    const total = await loadDaily24hTokens(sql, silentLog);
    expect(total).toBe(150);
  });

  it("returns 0 and logs warn on connection error (fail-open)", async () => {
    const warnSpy = vi.fn();
    const log: PinoLike = {
      debug: vi.fn(),
      info: vi.fn(),
      warn: warnSpy,
      error: vi.fn(),
    };
    const badSql = postgres("postgresql://bad:bad@127.0.0.1:1/nope", {
      connect_timeout: 1,
      idle_timeout: 1,
      max: 1,
    });
    try {
      const total = await loadDaily24hTokens(badSql, log);
      expect(total).toBe(0);
      expect(warnSpy).toHaveBeenCalledWith(
        expect.objectContaining({ error: expect.anything() }),
        expect.stringContaining("budget seed query failed")
      );
    } finally {
      await badSql.end({ timeout: 1 });
    }
  });
});
