// The first TAKEN_TIMES starts die as when another process got the port first;
// the next one is healthy. Starts are counted in the run's own folder.
import { appendFileSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import { join } from "node:path";

const starts = join(process.env.HOME, "starts");
appendFileSync(starts, ".");

const listen = () =>
  createServer((_request, response) => response.end("ok")).listen(
    Number(process.env.PORT),
    "127.0.0.1"
  );
const first = listen();
if (readFileSync(starts, "utf8").length <= Number(process.env.TAKEN_TIMES)) {
  first.once("listening", listen);
}
