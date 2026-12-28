// Healthy, then as a test asks: exits, or hangs so that only a kill ends it.
import { createServer } from "node:http";

createServer((request, response) => {
  response.end("ok");
  if (request.url === "/exit") process.exit(0);
  if (request.url === "/spin")
    setImmediate(() => {
      for (;;);
    });
}).listen(Number(process.env.PORT), "127.0.0.1");
