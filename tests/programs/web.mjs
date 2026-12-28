// A tiny web program for the kit's clients: a sign-in that sets a cookie, and a
// webhook that remembers the kind of each message it got.
import { createServer } from "node:http";

const kinds = [];
const ids = [];

createServer(async (request, response) => {
  const chunks = [];
  for await (const chunk of request) chunks.push(chunk);
  const body = Buffer.concat(chunks).toString("utf8");
  const url = new URL(request.url, "http://localhost");
  if (url.pathname === "/webhook/meta" && request.method === "GET") {
    const right =
      url.searchParams.get("hub.mode") === "subscribe" &&
      url.searchParams.get("hub.verify_token") ===
        process.env.META_VERIFY_TOKEN;
    return response
      .writeHead(right ? 200 : 403)
      .end(right ? url.searchParams.get("hub.challenge") : "");
  }
  if (url.pathname === "/webhook/meta") {
    const { value } = JSON.parse(body).entry[0].changes[0];
    const [message] = value.messages ?? [];
    kinds.push(message?.type ?? value.statuses[0].status);
    if (message) ids.push(message.id);
  }
  if (url.pathname === "/ids") return response.end(ids.join(","));
  if (request.url === "/login") {
    const name = new URLSearchParams(body).get("name");
    return response
      .writeHead(303, { "Set-Cookie": `who=${name}; Path=/`, Location: "/me" })
      .end();
  }
  if (request.url === "/me") {
    return response.end(`${request.method} ${request.headers.cookie}`);
  }
  response.end(url.pathname === "/kinds" ? kinds.join(",") : "ok");
}).listen(Number(process.env.PORT), "127.0.0.1");
