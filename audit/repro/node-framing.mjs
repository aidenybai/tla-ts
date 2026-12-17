// node:http writes `Content-Length` and `Transfer-Encoding` in the same message
// whenever the app sets both. RFC 9112 s6.1 forbids a sender to do that, and
// node:http's own parser rejects the bytes node:http's own writer produces.
//
//   node audit/repro/node-framing.mjs
import http from "node:http";
import net from "node:net";

const show = (bytes) => JSON.stringify(Buffer.from(bytes).toString("latin1"));

const rawRequest = (port, request) =>
  new Promise((resolve) => {
    const socket = net.connect(port, "127.0.0.1");
    let data = "";
    const finish = () => {
      socket.destroy();
      resolve(data);
    };
    const timer = setTimeout(finish, 300);
    socket.on("data", (chunk) => (data += chunk.toString("latin1")));
    socket.on("close", () => {
      clearTimeout(timer);
      finish();
    });
    socket.on("error", () => {
      clearTimeout(timer);
      finish();
    });
    socket.end(request);
  });

const responseServer = http.createServer((_request, response) => {
  // what an app does when it forwards an upstream's headers and also sets a length
  response.writeHead(200, { "Content-Length": "5", "Transfer-Encoding": "chunked" });
  response.end("hello");
});
await new Promise((resolve) => responseServer.listen(0, "127.0.0.1", resolve));
const responsePort = responseServer.address().port;

console.log("$ # a response whose app sets both headers, as node:http writes it");
console.log(
  show(
    await rawRequest(responsePort, "GET / HTTP/1.1\r\nHost: h\r\nConnection: keep-alive\r\n\r\n"),
  ),
);

try {
  const fetched = await fetch(`http://127.0.0.1:${responsePort}/`);
  console.log(`fetch: ${fetched.status} ${JSON.stringify(await fetched.text())}`);
} catch (error) {
  console.log(`fetch: ${error.cause?.code ?? error.name} ${error.cause?.message ?? error.message}`);
}

const clientVerdict = await new Promise((resolve) => {
  const request = http.get({ host: "127.0.0.1", port: responsePort, agent: false }, (response) => {
    response.resume();
    response.on("end", () => resolve(`node:http client: ${response.statusCode}`));
    response.on("error", (error) => resolve(`node:http client: ${error.code} ${error.message}`));
  });
  request.on("error", (error) => resolve(`node:http client: ${error.code} ${error.message}`));
});
console.log(clientVerdict);
responseServer.close();

let sentBytes = Buffer.alloc(0);
const sink = net.createServer((socket) => {
  const chunks = [];
  let answered = false;
  socket.on("data", (chunk) => {
    chunks.push(chunk);
    const all = Buffer.concat(chunks);
    if (answered || !all.includes("\r\n\r\n")) return;
    answered = true;
    sentBytes = all;
    socket.end("HTTP/1.1 200 OK\r\nContent-Length: 0\r\n\r\n");
  });
});
await new Promise((resolve) => sink.listen(0, "127.0.0.1", resolve));
await new Promise((resolve) => {
  const request = http.request(
    {
      host: "127.0.0.1",
      port: sink.address().port,
      method: "POST",
      path: "/a",
      agent: false,
      headers: { "Content-Length": "5", "Transfer-Encoding": "chunked" },
    },
    (response) => {
      response.resume();
      response.on("end", resolve);
    },
  );
  request.on("error", resolve);
  request.end("hello");
});
sink.close();

console.log("$ # a request whose app sets both headers, as node:http writes it");
console.log(show(sentBytes));

const parser = http.createServer((_request, response) => {
  response.end("ok");
});
await new Promise((resolve) => parser.listen(0, "127.0.0.1", resolve));
console.log("$ # node:http server handed those exact bytes");
console.log(show(await rawRequest(parser.address().port, sentBytes.toString("latin1"))));
parser.close();

console.log(
  "$ # a client that trusts Content-Length stops after 5 bytes, so the rest is the next message",
);
console.log(
  show(
    sentBytes.subarray(sentBytes.indexOf("\r\n\r\n") + 4, sentBytes.indexOf("\r\n\r\n") + 4 + 5),
  ),
);
