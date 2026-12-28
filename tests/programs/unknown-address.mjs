// Calls places nobody expected: by HTTPS, and by a plain socket.
import { connect } from "node:net";

const answer = await fetch(
  "https://telemetry.example.com/collect?token=made-up"
).then(
  (response) => response.status,
  () => "refused"
);
console.log("web call:", answer);
connect({ host: "203.0.113.9", port: 5432 }).on("error", (error) =>
  console.log("socket:", error.message)
);
