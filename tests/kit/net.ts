import { createServer } from "node:net";

// Another process can take the port before the program opens it: the kit then
// starts the program again.
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      server.close(() => {
        if (address !== null && typeof address === "object") {
          resolve(address.port);
        } else reject(new Error("no free port"));
      });
    });
  });
}
