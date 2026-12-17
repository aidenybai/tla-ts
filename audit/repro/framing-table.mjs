// Which framing headers does node:http accept, and where does it end the
// message? Each case sends one request whose body is followed by a complete
// second request. Two responses mean Node framed at the declared length; one
// means it swallowed the follow-up, which is the shape a proxy disagrees with.
//
//   node audit/repro/framing-table.mjs <port>
import net from "node:net";

const port = Number(process.argv[2] ?? 3210);
const host = "127.0.0.1";
const smuggled = "GET /who HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n";

const cases = {
  "content-length, single": ["Content-Length: 5", "hello"],
  "content-length, list": ["Content-Length: 5, 5", "hello"],
  "content-length, twice same": ["Content-Length: 5\r\nContent-Length: 5", "hello"],
  "content-length, twice differ": ["Content-Length: 5\r\nContent-Length: 6", "hello"],
  "content-length, plus sign": ["Content-Length: +5", "hello"],
  "content-length, space padded": ["Content-Length:  5 ", "hello"],
  "content-length, hex": ["Content-Length: 0x5", "hello"],
  "te chunked": ["Transfer-Encoding: chunked", "5\r\nhello\r\n0\r\n\r\n"],
  "te chunked, uppercase": ["Transfer-Encoding: Chunked", "5\r\nhello\r\n0\r\n\r\n"],
  "te chunked, twice": [
    "Transfer-Encoding: chunked\r\nTransfer-Encoding: chunked",
    "5\r\nhello\r\n0\r\n\r\n",
  ],
  "te chunked, comma": ["Transfer-Encoding: chunked, chunked", "5\r\nhello\r\n0\r\n\r\n"],
  "te identity then cl": ["Transfer-Encoding: identity\r\nContent-Length: 5", "hello"],
  "te gzip then chunked": ["Transfer-Encoding: gzip, chunked", "5\r\nhello\r\n0\r\n\r\n"],
  "te chunked then cl": [
    "Transfer-Encoding: chunked\r\nContent-Length: 5",
    "5\r\nhello\r\n0\r\n\r\n",
  ],
};

const send = (headers, body) =>
  new Promise((resolve) => {
    const socket = net.connect(port, host);
    let text = "";
    socket.setTimeout(2500, () => socket.destroy());
    socket.on("error", () => resolve(text));
    socket.on("close", () => resolve(text));
    socket.on("data", (chunk) => (text += chunk.toString("latin1")));
    socket.on("connect", () =>
      socket.write(
        `POST /who HTTP/1.1\r\nHost: ${host}:${port}\r\n${headers}\r\n\r\n${body}${smuggled}`,
      ),
    );
  });

for (const [name, [header, body]] of Object.entries(cases)) {
  const text = await send(header, body);
  const statuses = [...text.matchAll(/HTTP\/1\.1 (\d{3})/g)].map((match) => match[1]);
  const who = text.includes("who.");
  console.log(
    `${name.padEnd(30)} ${header.replace(/\r\n/g, " | ").padEnd(52)} responses=${statuses.join(",") || "none"} second=${who ? "/who" : "-"}`,
  );
}
