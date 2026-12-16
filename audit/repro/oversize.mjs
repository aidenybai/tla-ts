// An action body past `serverActions.bodySizeLimit`, on one keep-alive socket:
//
//   node audit/repro/oversize.mjs <port> <bytes> <action-id>
//
// The server answers while the body is still in flight, then resets the socket.
import net from "node:net";

const port = Number(process.argv[2]);
const size = Number(process.argv[3]);
const actionId = process.argv[4];
const start = Date.now();
const at = () => `${String(Date.now() - start).padStart(5)}ms`;
const socket = net.connect(port, "127.0.0.1");
let replies = 0;
let sentSecond = false;
socket.on("data", (chunk) => {
  const text = chunk.toString("latin1");
  replies += (text.match(/HTTP\/1\.1/g) ?? []).length;
  console.log(`${at()} data ${JSON.stringify(text.slice(0, 80))}`);
  if (!sentSecond && text.includes("0\r\n\r\n")) {
    sentSecond = true;
    console.log(`${at()} sending GET /who`);
    socket.write("GET /who HTTP/1.1\r\nHost: h\r\nConnection: close\r\n\r\n");
  }
});
socket.on("error", (error) =>
  console.log(`${at()} socket error ${error.code}, replies ${replies}`),
);
socket.on("close", () => console.log(`${at()} server closed the socket, replies ${replies}`));
socket.on("connect", () => {
  const body = Buffer.alloc(size, " ");
  body.write("[[]]", 0);
  console.log(`${at()} sending POST /deep with ${size} bytes`);
  socket.write(
    `POST /deep HTTP/1.1\r\nHost: h\r\nNext-Action: ${actionId}\r\nContent-Type: text/plain\r\nContent-Length: ${size}\r\nConnection: keep-alive\r\n\r\n`,
  );
  socket.write(body);
});
setTimeout(() => console.log(`${at()} still open, replies ${replies}`), 8000);
