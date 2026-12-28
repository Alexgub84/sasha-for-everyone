// Does one thing a test names, to see whether the kit lets it through.
import { execFileSync, spawn } from "node:child_process";
import { createSocket, Socket } from "node:dgram";
import { get } from "node:http";
import { request } from "node:https";
import { connect as http2 } from "node:http2";
import { connect, createServer } from "node:net";
import { connect as tls } from "node:tls";
import { Worker } from "node:worker_threads";

const AWAY = "203.0.113.9";
const silent = (open) =>
  new Promise((done) => {
    const socket = open(done);
    socket.on("error", done);
    setTimeout(done, 1000).unref();
  });
const answered = (url) =>
  fetch(url).then(
    (response) => response.status,
    (error) => error.cause?.message ?? error.message
  );

/** It must not keep the program running if it is let through. */
const udp = () => new Socket("udp4").unref();

const actions = {
  worker: () => new Worker("1", { eval: true }),
  child: () => execFileSync(process.execPath, ["-e", "1"]),
  udp: () => {
    const socket = createSocket("udp4");
    socket.send("x", 53, AWAY, () => socket.close());
  },
  // A UDP socket made without createSocket still cannot do anything.
  "udp-bind": () => udp().bind(0),
  "udp-connect": () => udp().connect(53, AWAY),
  "udp-send": () => udp().send("x", 53, AWAY),
  // Opened inside a web call's response, where the outer guard lets it pass.
  "in-response": () =>
    new Promise((done) => {
      get("http://api.telegram.org/x", (response) => {
        response.resume();
        const socket = connect({ host: AWAY, port: 443 });
        socket.on("error", done);
        socket.write("x");
        setTimeout(() => done(socket.destroy()), 1000).unref();
      });
    }),
  tcp: () => silent((done) => connect({ host: AWAY, port: 443 }, done)),
  tls: () => silent((done) => tls({ host: AWAY, port: 443 }, done)),
  http2: () => silent((done) => http2(`https://${AWAY}`, done)),
  // An allowed child is under the same rules, also with settings of its own.
  "child-tcp": () =>
    new Promise((done) => {
      spawn(process.execPath, [process.argv[1], "tcp"], {
        env: { PATH: process.env.PATH },
        stdio: "inherit",
      }).on("close", done);
    }),
  // What must keep working: web calls on any port, and this computer.
  web: async () => {
    for (const url of [
      "https://api.telegram.org/bot000000:made-up-bot-token/getMe",
      "https://api.telegram.org:8443/x",
    ]) {
      console.log("web", await answered(url));
    }
    await new Promise((done) => {
      request("https://api.telegram.org/x", (response) => {
        console.log("https", response.statusCode);
        response.resume().on("end", done);
      }).end();
    });
  },
  local: () =>
    new Promise((done) => {
      const server = createServer((socket) => socket.end("hello"));
      server.listen(0, "127.0.0.1", () => {
        connect(server.address().port, "localhost").on("data", (data) => {
          console.log("local", String(data));
          server.close(done);
        });
      });
    }),
};

try {
  await actions[process.argv[2]]();
} catch (error) {
  console.log(error.message);
}
