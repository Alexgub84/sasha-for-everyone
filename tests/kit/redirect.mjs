// Sends every web call that would leave the computer to one local server, which
// plays the outside world. The programs under test contain no code for this.
import { BatchInterceptor } from "@mswjs/interceptors";
import { ClientRequestInterceptor } from "@mswjs/interceptors/ClientRequest";
import { FetchInterceptor } from "@mswjs/interceptors/fetch";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]", "::1", "0.0.0.0"]);

export const isLocal = (host) => LOCAL.has(host);

/**
 * @param {string} outsideUrl where the fake outside world listens
 * @returns {() => void} puts the real network back
 */
export function intercept(outsideUrl) {
  const realFetch = globalThis.fetch;
  const interceptor = new BatchInterceptor({
    name: "test-kit",
    interceptors: [new ClientRequestInterceptor(), new FetchInterceptor()],
  });
  interceptor.apply();
  interceptor.on("request", async ({ request, controller }) => {
    const url = new URL(request.url);
    if (isLocal(url.hostname)) return;
    const headers = new Headers(request.headers);
    headers.delete("host");
    headers.set("x-original-url", request.url);
    const body = ["GET", "HEAD"].includes(request.method)
      ? undefined
      : await request.arrayBuffer();
    try {
      const answer = await realFetch(outsideUrl, {
        method: request.method,
        headers,
        body,
        signal: request.signal,
      });
      const empty = answer.status === 204;
      controller.respondWith(
        // A status above 599 does not exist, and 204 takes no body.
        new Response(empty ? null : await answer.arrayBuffer(), {
          status: answer.status,
          headers: answer.headers,
        })
      );
    } catch (error) {
      controller.errorWith(error);
    }
  });
  return () => interceptor.dispose();
}
