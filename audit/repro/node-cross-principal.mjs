// Two users behind one intermediary that keeps a pooled connection to an app
// which writes both framing headers. The app's first response is read at its
// Content-Length, so the bytes it leaves behind become the head of the second
// user's response: one user's data reaches the other, and the second request
// fails, on one bug.
//
//   node audit/repro/node-cross-principal.mjs
import http from "node:http";
import net from "node:net";

const alice = "ALICE-SESSION-TOKEN-4242";
const bob = "BOB-PROFILE";
const settled = (value) => new Promise((resolve) => resolve(value));
const listen = (server) =>
  new Promise((resolve) => server.listen(0, "127.0.0.1", () => resolve(server.address().port)));
const close = (server) => new Promise((resolve) => server.close(resolve));

// The app under test. /both forwards an origin's 9-byte Content-Length onto its
// own 25-byte body, which is what copying an upstream header object does.
const app = (both) =>
  http.createServer((request, response) => {
    if (request.url === "/a") {
      const length = both ? "9" : String(alice.length);
      response.writeHead(200, {
        "Content-Type": "text/plain",
        "Content-Length": length,
        ...(both ? { "Transfer-Encoding": "chunked" } : {}),
      });
      response.end(alice);
      return;
    }
    response.writeHead(200, { "Content-Type": "text/plain", "Content-Length": String(bob.length) });
    response.end(bob);
  });

// A minimal intermediary: one pooled upstream connection for every downstream
// user, and a Content-Length preference when a response declares one.
const intermediary = (upstreamPort, log) => {
  const upstream = { socket: null, buffer: "", wake: null };
  const wake = () =>
    new Promise((resolve) => (upstream.wake = () => (upstream.wake = null) ?? resolve()));
  const take = async (count) => {
    while (upstream.buffer.length < count) await wake();
    const out = upstream.buffer.slice(0, count);
    upstream.buffer = upstream.buffer.slice(count);
    return out;
  };
  const takeUntil = async (separator) => {
    let index = upstream.buffer.indexOf(separator);
    while (index === -1) {
      await wake();
      index = upstream.buffer.indexOf(separator);
    }
    const out = upstream.buffer.slice(0, index + separator.length);
    upstream.buffer = upstream.buffer.slice(index + separator.length);
    return out;
  };

  const queue = [];
  let isDraining = false;
  const drain = async () => {
    if (isDraining) return;
    isDraining = true;
    while (queue.length > 0) {
      const { downstream, path } = queue.shift();
      if (upstream.socket === null) {
        upstream.socket = net.connect(upstreamPort, "127.0.0.1");
        upstream.socket.on("data", (chunk) => {
          upstream.buffer += chunk.toString("latin1");
          upstream.wake?.();
        });
        await new Promise((resolve) => upstream.socket.on("connect", resolve));
      }
      upstream.socket.write(
        `GET ${path} HTTP/1.1\r\nHost: upstream\r\nConnection: keep-alive\r\n\r\n`,
      );
      const head = await takeUntil("\r\n\r\n");
      if (!head.startsWith("HTTP/1.1")) {
        log(`${path}: the proxy expected a status line and read ${JSON.stringify(head)}`);
        downstream.end(
          `HTTP/1.1 502 Bad Gateway\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(head)}\r\n\r\n${head}`,
        );
        continue;
      }
      const length = Number(/^content-length:\s*(\d+)/im.exec(head)?.[1] ?? 0);
      const body = await take(length);
      log(`${path}: the proxy read Content-Length: ${length} and sent ${JSON.stringify(body)}`);
      downstream.end(`HTTP/1.1 200 OK\r\nContent-Length: ${length}\r\n\r\n${body}`);
    }
    isDraining = false;
  };

  const server = net.createServer((downstream) => {
    let buffer = "";
    downstream.on("data", (chunk) => {
      buffer += chunk.toString("latin1");
      const end = buffer.indexOf("\r\n\r\n");
      if (end === -1) return;
      queue.push({ downstream, path: buffer.slice(0, end).split("\r\n")[0].split(" ")[1] });
      buffer = buffer.slice(end + 4);
      drain();
    });
  });
  return server;
};

const visit = (port, path) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    let text = "";
    socket.setTimeout(3000, () => socket.destroy());
    socket.on("error", () => resolve(text));
    socket.on("close", () => resolve(text));
    socket.on("data", (chunk) => (text += chunk.toString("latin1")));
    socket.on("connect", () =>
      socket.write(`GET ${path} HTTP/1.1\r\nHost: proxy\r\nConnection: close\r\n\r\n`),
    );
  });

const show = (label, text) => {
  const head = text.slice(0, text.indexOf("\r\n"));
  const body = text.slice(text.indexOf("\r\n\r\n") + 4);
  console.log(`  ${label}: ${head || "no response"}`);
  console.log(`    body ${JSON.stringify(body.slice(0, 96))}`);
};

console.log(`node ${process.version}, llhttp ${process.versions.llhttp}`);
for (const [name, both] of [
  ["Content-Length only", false],
  ["Content-Length and Transfer-Encoding", true],
]) {
  const backend = app(both);
  const backendPort = await listen(backend);
  const proxyPort = await listen(
    intermediary(backendPort, (line) => console.log(`  upstream ${line}`)),
  );
  console.log(`\n$ # the app answers /a with ${name}`);
  const first = await visit(proxyPort, "/a");
  await settled();
  const second = await visit(proxyPort, "/b");
  show("user A asks /a", first);
  show("user B asks /b", second);
  console.log(
    `  verdict: ${second.includes(bob) ? "B got its own body" : "B never saw its own body"}${second.includes("SESSION-TOKEN") && !first.includes("SESSION-TOKEN") ? ", and A's token reached B" : ""}\n`,
  );
  await close(backend);
}
process.exit(0);
