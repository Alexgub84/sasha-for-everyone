// A tiny stand-in for the assistant, only to prove the kit: it receives a signed
// WhatsApp message, asks the model, stores both sides and answers.
import { createHmac, timingSafeEqual } from "node:crypto";
import { createServer } from "node:http";
import { createAnthropic } from "@ai-sdk/anthropic";
import { createDbClient } from "@sasha/db/client";
import { generateText } from "ai";

const env = process.env;
const { sql } = createDbClient(env.DATABASE_URL);
const anthropic = createAnthropic({ apiKey: env.ANTHROPIC_API_KEY });

function signed(header, raw) {
  const mine = createHmac("sha256", env.META_APP_SECRET).update(raw);
  const expected = Buffer.from(`sha256=${mine.digest("hex")}`);
  const given = Buffer.from(header ?? "");
  return given.length === expected.length && timingSafeEqual(given, expected);
}

async function answer(from, text) {
  await sql`insert into sessions (key, phone_number, chat_id) values (${from}, ${from}, ${from}) on conflict do nothing`;
  await sql`insert into session_messages (session_key, role, content) values (${from}, 'user', ${text})`;
  const result = await generateText({
    model: anthropic("claude-sonnet-4-5"),
    prompt: text,
    maxRetries: 2,
  });
  await sql`insert into session_messages (session_key, role, content) values (${from}, 'assistant', ${result.text})`;
  await fetch(
    `https://graph.facebook.com/v25.0/${env.META_PHONE_NUMBER_ID}/messages`,
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${env.META_ACCESS_TOKEN}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        messaging_product: "whatsapp",
        to: from,
        type: "text",
        text: { body: result.text },
      }),
    }
  );
}

createServer(async (request, response) => {
  if (request.url === "/health") return response.end("ok");
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const raw = Buffer.concat(chunks);
  if (!signed(request.headers["x-hub-signature-256"], raw)) {
    return response.writeHead(401).end();
  }
  response.end("ok");
  const message = JSON.parse(raw).entry[0].changes[0].value.messages[0];
  answer(message.from, message.text.body).catch((error) =>
    console.error("answer failed:", error.message)
  );
}).listen(Number(env.PORT), "127.0.0.1");
