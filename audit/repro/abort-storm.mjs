// Clients that hang up in the middle of an action or a render. An abort that
// leaves work running can surface as an unhandled rejection, which ends the
// process on modern Node and takes every other user's request with it.
//
//   node audit/repro/abort-storm.mjs <port> <action-id> [count]
import net from "node:net";

const port = Number(process.argv[2] ?? 3210);
const actionId = process.argv[3];
const count = Number(process.argv[4] ?? 300);

const body = "--B\r\nContent-Disposition: form-data; name=\"0\"\r\n\r\n[1]\r\n--B--\r\n";

const hangUp = (request, afterMs) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    socket.on("error", () => resolve());
    socket.on("connect", () => {
      socket.write(request);
      setTimeout(() => {
        socket.destroy();
        resolve();
      }, afterMs);
    });
  });

const actionRequest =
  `POST /deep HTTP/1.1\r\nHost: 127.0.0.1\r\nNext-Action: ${actionId}\r\n` +
  `Content-Type: multipart/form-data; boundary=B\r\nContent-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`;
const renderRequest =
  "GET /deep HTTP/1.1\r\nHost: 127.0.0.1\r\nRSC: 1\r\nAccept: text/x-component\r\n\r\n";
const partialRequest = `POST /deep HTTP/1.1\r\nHost: 127.0.0.1\r\nNext-Action: ${actionId}\r\nContent-Type: multipart/form-data; boundary=B\r\nContent-Length: 400\r\n\r\n--B\r\nContent-`;

const health = () =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    let text = "";
    socket.setTimeout(3000, () => {
      socket.destroy();
      resolve("TIMEOUT");
    });
    socket.on("error", (error) => resolve(`ERR:${error.code}`));
    socket.on("data", (chunk) => {
      text += chunk.toString("latin1");
      if (text.includes("ACTION RAN") || text.includes("digest") || text.includes("</body>")) {
        socket.destroy();
        resolve("up");
      }
    });
    socket.on("connect", () =>
      socket.write("GET /who HTTP/1.1\r\nHost: 127.0.0.1\r\nConnection: close\r\n\r\n"),
    );
  });

for (const [name, request] of [
  ["action", actionRequest],
  ["render", renderRequest],
  ["partial", partialRequest],
]) {
  const began = Date.now();
  const storm = [];
  for (let index = 0; index < count; index += 1) {
    storm.push(hangUp(request, index % 5));
  }
  await Promise.all(storm);
  const state = await health();
  console.log(`${name}: ${count} hangups in ${Date.now() - began}ms, server=${state}`);
}
