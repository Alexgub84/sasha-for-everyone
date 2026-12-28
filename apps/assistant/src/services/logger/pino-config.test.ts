import { describe, it, expect } from "vitest";
import { pino, type LoggerOptions } from "pino";
import { Writable } from "node:stream";
import { createRequire } from "node:module";
import { APICallError, RetryError } from "ai";
import { getPinoLoggerOptions } from "./pino-config.js";

function makeLogger() {
  const captured: string[] = [];
  const sink = new Writable({
    write(chunk, _enc, cb) {
      captured.push(chunk.toString());
      cb();
    },
  });
  const opts: LoggerOptions = getPinoLoggerOptions({
    LOG_LEVEL: "debug",
    LOGTAIL_TOKEN: undefined,
  });
  // Drop transport for unit test — pino with a transport spawns a worker
  const safeOpts: LoggerOptions = { ...opts };
  delete safeOpts.transport;
  const logger = pino(safeOpts, sink);
  return { logger, getOutput: () => captured.join("") };
}

describe("getPinoLoggerOptions — redact", () => {
  it("redacts apiKey at root", () => {
    const { logger, getOutput } = makeLogger();
    logger.info({ apiKey: "sk-secret-123" }, "test");
    const out = getOutput();
    expect(out).not.toContain("sk-secret-123");
    expect(out).toContain("[Redacted]");
  });

  it("redacts ANTHROPIC_API_KEY at root", () => {
    const { logger, getOutput } = makeLogger();
    logger.info({ ANTHROPIC_API_KEY: "anthropic-secret" }, "test");
    expect(getOutput()).not.toContain("anthropic-secret");
  });

  it("redacts AI_FALLBACK_API_KEY at root", () => {
    const { logger, getOutput } = makeLogger();
    logger.info({ AI_FALLBACK_API_KEY: "sk-openai-secret" }, "test");
    expect(getOutput()).not.toContain("sk-openai-secret");
  });

  it("redacts TELEGRAM_ALERT_BOT_TOKEN at root", () => {
    const { logger, getOutput } = makeLogger();
    logger.info({ TELEGRAM_ALERT_BOT_TOKEN: "123:telegram-secret" }, "test");
    const out = getOutput();
    expect(out).not.toContain("123:telegram-secret");
    expect(out).toContain("[Redacted]");
  });

  it("redacts TRANSCRIPTION_API_KEY at root", () => {
    const { logger, getOutput } = makeLogger();
    logger.info({ TRANSCRIPTION_API_KEY: "sk-stt-secret" }, "test");
    const out = getOutput();
    expect(out).not.toContain("sk-stt-secret");
    expect(out).toContain("[Redacted]");
  });

  it("redacts OPEN_AI_KEY at root", () => {
    const { logger, getOutput } = makeLogger();
    logger.info({ OPEN_AI_KEY: "sk-open-ai-secret" }, "test");
    const out = getOutput();
    expect(out).not.toContain("sk-open-ai-secret");
    expect(out).toContain("[Redacted]");
  });

  it("redacts token one level deep", () => {
    const { logger, getOutput } = makeLogger();
    logger.info({ outer: { token: "nested-secret" } }, "test");
    expect(getOutput()).not.toContain("nested-secret");
  });

  it("redacts authorization header in req.headers", () => {
    const { logger, getOutput } = makeLogger();
    logger.info({ req: { headers: { authorization: "Bearer xyz" } } }, "test");
    expect(getOutput()).not.toContain("Bearer xyz");
  });

  it("does NOT redact normal fields (sanity check)", () => {
    const { logger, getOutput } = makeLogger();
    logger.info(
      { chatId: "972500000029@c.us", typeMsg: "textMessage" },
      "test"
    );
    const out = getOutput();
    expect(out).toContain("972500000029@c.us");
    expect(out).toContain("textMessage");
  });
});

describe("getPinoLoggerOptions — Meta Cloud API secrets", () => {
  it.each([
    ["META_WA_TOKEN", "EAAG-meta-system-user-token"],
    ["META_APP_SECRET", "meta-app-secret-value"],
    ["META_WEBHOOK_VERIFY_TOKEN", "meta-verify-token-value"],
  ])("redacts %s at root and one level deep", (key, value) => {
    const { logger, getOutput } = makeLogger();
    logger.info({ [key]: value }, "root");
    logger.info({ config: { [key]: value } }, "nested");
    const out = getOutput();
    expect(out).not.toContain(value);
    expect(out).toContain("[Redacted]");
  });

  it("redacts raw Cloud API inbound text in the webhook body", () => {
    const { logger, getOutput } = makeLogger();
    logger.info(
      {
        body: {
          object: "whatsapp_business_account",
          entry: [
            {
              id: "100000000000031",
              changes: [
                {
                  field: "messages",
                  value: {
                    messages: [
                      {
                        from: "972500000029",
                        id: "wamid.X",
                        type: "text",
                        text: { body: "my private medical question" },
                      },
                    ],
                  },
                },
              ],
            },
          ],
        },
      },
      "inbound"
    );
    const out = getOutput();
    expect(out).not.toContain("my private medical question");
  });
});

describe("getPinoLoggerOptions — AI SDK error sanitization", () => {
  const SYSTEM_PROMPT = "SECRET-SYSTEM-PROMPT-7f3a: you are Sasha";
  const CUSTOMER_TEXT = "CUSTOMER-TEXT-9c1d";
  const HEADER_VALUE = "HDR-VALUE-55aa";

  function apiError(): APICallError {
    return new APICallError({
      message: "Your credit balance is too low to access the Anthropic API.",
      url: "https://api.anthropic.com/v1/messages",
      requestBodyValues: {
        model: "claude-sonnet-4-6",
        system: SYSTEM_PROMPT,
        messages: [{ role: "user", content: CUSTOMER_TEXT }],
        tools: [{ name: "book_meeting", input_schema: { type: "object" } }],
      },
      statusCode: 400,
      responseHeaders: {
        "request-id": "req_abc123",
        "x-internal": HEADER_VALUE,
      },
      responseBody: `{"type":"error","error":{"type":"invalid_request_error","message":"credit balance too low"},"echo":"${CUSTOMER_TEXT}"}`,
      isRetryable: false,
      data: {
        type: "error",
        error: {
          type: "invalid_request_error",
          message: "credit balance too low",
        },
      },
    });
  }

  function lastLine(out: string): Record<string, unknown> {
    const lines = out.trim().split("\n");
    return JSON.parse(lines[lines.length - 1]!) as Record<string, unknown>;
  }

  it("an APICallError logged as `err` carries no prompt, messages, tools, headers or body", () => {
    const { logger, getOutput } = makeLogger();
    logger.error(
      { err: apiError(), chatId: "972500000000@c.us" },
      "ai call failed"
    );
    const out = getOutput();
    expect(out).not.toContain(SYSTEM_PROMPT);
    expect(out).not.toContain(CUSTOMER_TEXT);
    expect(out).not.toContain("book_meeting");
    expect(out).not.toContain(HEADER_VALUE);
    expect(out).not.toContain("requestBodyValues");
    expect(out).not.toContain("responseBody");
    expect(out).not.toContain("responseHeaders");
    expect(out).not.toContain('"stack"');
    const err = lastLine(out)["err"] as Record<string, unknown>;
    expect(err["name"]).toBe("AI_APICallError");
    // The provider's own words can quote the request.
    expect(err["message"]).toBeUndefined();
    expect(err["statusCode"]).toBe(400);
    expect(err["url"]).toBe("https://api.anthropic.com/v1/messages");
    expect(err["requestId"]).toBe("req_abc123");
    expect(err["providerErrorType"]).toBe("invalid_request_error");
    expect(err["isRetryable"]).toBe(false);
  });

  it("nested APICallErrors inside a RetryError (errors[] + lastError) are sanitized too", () => {
    const { logger, getOutput } = makeLogger();
    const retry = new RetryError({
      message: "Failed after 5 attempts. Last error: credit balance too low",
      reason: "maxRetriesExceeded",
      errors: [apiError(), apiError()],
    });
    logger.error({ err: retry }, "ai call failed");
    const out = getOutput();
    expect(out).not.toContain(SYSTEM_PROMPT);
    expect(out).not.toContain(CUSTOMER_TEXT);
    expect(out).not.toContain(HEADER_VALUE);
    const err = lastLine(out)["err"] as Record<string, unknown>;
    expect(err["name"]).toBe("AI_RetryError");
    expect(err["reason"]).toBe("maxRetriesExceeded");
    const nested = err["errors"] as Array<Record<string, unknown>>;
    expect(nested).toHaveLength(2);
    expect(nested[0]!["statusCode"]).toBe(400);
    expect(nested[0]!["requestId"]).toBe("req_abc123");
  });

  it("an APICallError logged under a different key is still redacted (defence in depth)", () => {
    const { logger, getOutput } = makeLogger();
    logger.warn({ error: apiError() }, "side call failed");
    const out = getOutput();
    expect(out).not.toContain(SYSTEM_PROMPT);
    expect(out).not.toContain(CUSTOMER_TEXT);
    expect(out).not.toContain(HEADER_VALUE);
  });

  it("an error of another library keeps its name and code, not its words", () => {
    const { logger, getOutput } = makeLogger();
    const err = Object.assign(new TypeError("972500000021 said canary boom"), {
      code: "E1",
    });
    logger.error({ err }, "x");
    expect(lastLine(getOutput())["err"]).toEqual({
      name: "TypeError",
      code: "E1",
    });
  });
});

describe("getPinoLoggerOptions — Meta leads secrets", () => {
  it.each([
    "META_LEADS_PAGE_TOKEN",
    "META_LEADS_APP_SECRET",
    "META_LEADS_VERIFY_TOKEN",
  ])("redacts %s at root and one level deep", (key) => {
    const { logger, getOutput } = makeLogger();
    logger.info({ [key]: "leads-secret-root" }, "t");
    logger.info({ cfg: { [key]: "leads-secret-nested" } }, "t");
    const out = getOutput();
    expect(out).not.toContain("leads-secret-root");
    expect(out).not.toContain("leads-secret-nested");
    expect(out).toContain("[Redacted]");
  });

  it.each(["field_data", "fieldData"])(
    "redacts %s (lead form answers) at root and one level deep",
    (key) => {
      const { logger, getOutput } = makeLogger();
      const answers = [{ name: "phone_number", values: ["+972500000029"] }];
      logger.info({ [key]: answers }, "t");
      logger.info({ lead: { [key]: answers } }, "t");
      const out = getOutput();
      expect(out).not.toContain("+972500000029");
      expect(out).toContain("[Redacted]");
    }
  );
});

describe("getPinoLoggerOptions — transports", () => {
  it("names only transports that are installed", () => {
    const opts = getPinoLoggerOptions({
      LOG_LEVEL: "info",
      LOGTAIL_TOKEN: "test-token",
    });
    const targets = (
      opts.transport as { targets: { target: string }[] }
    ).targets.map((t) => t.target);
    const require = createRequire(import.meta.url);
    expect(targets).toContain("@logtail/pino");
    for (const target of targets) {
      expect(() => require.resolve(target)).not.toThrow();
    }
  });
});
