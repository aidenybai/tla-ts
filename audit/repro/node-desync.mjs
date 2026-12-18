// The desync, with a real client: the same connection carries a second request,
// and a Content-Length reader is left mid-chunk when the first response ends, so
// the bytes it does not consume become the head of the second response.
//
//   node audit/repro/node-desync.mjs
import http from "node:http";
import net from "node:net";

const server = http.createServer((request, response) => {
  if (request.url === "/both") {
    response.writeHead(200, { "Content-Length": "5", "Transfer-Encoding": "chunked" });
    response.end("hello");
    return;
  }
  response.writeHead(200, { "Content-Length": "6" });
  response.end("second");
});
server.keepAliveTimeout = 10_000;
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const stream = await new Promise((resolve) => {
  const socket = net.connect(port, "127.0.0.1");
  let data = "";
  socket.on("data", (chunk) => (data += chunk.toString("latin1")));
  socket.on("error", () => resolve(data));
  socket.on("connect", () => {
    socket.write("GET /both HTTP/1.1\r\nHost: h\r\nConnection: keep-alive\r\n\r\n");
    setTimeout(() => {
      socket.write("GET /second HTTP/1.1\r\nHost: h\r\nConnection: keep-alive\r\n\r\n");
    }, 150);
    setTimeout(() => {
      socket.destroy();
      resolve(data);
    }, 600);
  });
});
console.log("$ # two requests on one keep-alive connection, server log of the wire:");
console.log(JSON.stringify(stream));
console.log();

const firstHead = stream.indexOf("\r\n\r\n") + 4;
const firstBody = stream.slice(firstHead, firstHead + 5);
const leftover = stream.slice(firstHead + 5);
console.log("$ # what a Content-Length: 5 reader accepts as response 1:");
console.log(JSON.stringify(firstBody));
console.log("$ # and what it then reads as the start of response 2:");
console.log(JSON.stringify(leftover.slice(0, 24)));
console.log("$ # a chunked reader instead consumes the whole first message and finds response 2:");
console.log(
  JSON.stringify(
    stream.slice(
      stream.indexOf("HTTP/1.1 200 OK", stream.indexOf("HTTP/1.1 200 OK") + 1),
      stream.indexOf("HTTP/1.1 200 OK", stream.indexOf("HTTP/1.1 200 OK") + 1) + 24,
    ),
  ),
);
server.close();
