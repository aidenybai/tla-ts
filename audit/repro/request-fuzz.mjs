// Malformed-request sweep against a lab from audit/lab.sh. After every case it
// health-checks the server, so a case that kills or wedges the process is
// reported with the bytes that did it.
//
//   node audit/repro/request-fuzz.mjs <port> <action-id>
import net from "node:net";

const port = Number(process.argv[2] ?? 3210);
const actionId = process.argv[3];
const host = "127.0.0.1";

const raw = (bytes, { timeout = 3000 } = {}) =>
  new Promise((resolve) => {
    const socket = net.connect(port, host);
    let text = "";
    let done = false;
    const finish = (note) => {
      if (done) return;
      done = true;
      socket.destroy();
      resolve(`${note ?? ""}${text}`);
    };
    socket.setTimeout(timeout, () => finish("TIMEOUT "));
    socket.on("connect", () => socket.write(bytes));
    socket.on("data", (chunk) => {
      text += chunk.toString("latin1");
      if (text.length > 200_000) finish("");
    });
    socket.on("close", () => finish(""));
    socket.on("error", (error) => finish(`ERR:${error.code} `));
  });

const get = (path, headers = {}) => {
  const lines = [
    `GET ${path} HTTP/1.1`,
    `Host: ${host}:${port}`,
    "Connection: close",
    ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`),
  ];
  return `${lines.join("\r\n")}\r\n\r\n`;
};
const post = (path, headers, body) => {
  const given = Object.keys(headers).some((key) => /content-length|transfer-encoding/i.test(key));
  const length = given ? [] : [`Content-Length: ${Buffer.byteLength(body, "latin1")}`];
  const lines = [
    `POST ${path} HTTP/1.1`,
    `Host: ${host}:${port}`,
    "Connection: close",
    ...length,
    ...Object.entries(headers).map(([key, value]) => `${key}: ${value}`),
  ];
  return `${lines.join("\r\n")}\r\n\r\n${body}`;
};
const multipart = (parts) =>
  parts
    .map(
      ([name, value]) =>
        `--B\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`,
    )
    .join("") + "--B--\r\n";
const action = (body, headers = {}) =>
  post(
    "/deep",
    { "Next-Action": actionId, "Content-Type": "multipart/form-data; boundary=B", ...headers },
    body,
  );

const cases = {
  "empty multipart": action("--B--\r\n"),
  "field 0 is not json": action(multipart([["0", "not-json"]])),
  "field 0 is truncated": action(multipart([["0", "["]])),
  "arg unresolved promise": action(multipart([["0", '["$@1"]']])),
  "root is a promise": action(multipart([["0", "$@1"]])),
  "chunk without root": action(multipart([["1", '"x"']])),
  "root without its $K part": action(multipart([["0", '["$K1"]']])),
  "part without root": action(multipart([["_1_a", "b"]])),
  "number overflow": action(multipart([["0", "[1e999]"]])),
  "minus only": action(multipart([["0", "[-]"]])),
  "duplicate root": action(
    multipart([
      ["0", '["a"]'],
      ["0", '["b"]'],
    ]),
  ),
  "urlencoded to an action": post(
    "/deep",
    { "Next-Action": actionId, "Content-Type": "application/x-www-form-urlencoded" },
    "0=%5B%5D",
  ),
  "json to an action": post(
    "/deep",
    { "Next-Action": actionId, "Content-Type": "application/json" },
    "[]",
  ),
  "action with no content type": post("/deep", { "Next-Action": actionId }, '0=["a"]'),
  "chunk extension": post(
    "/deep",
    {
      "Next-Action": actionId,
      "Content-Type": "multipart/form-data; boundary=B",
      "Transfer-Encoding": "chunked",
    },
    "5;foo=bar\r\nhello\r\n0\r\n\r\n",
  ),
  "short content length": post(
    "/deep",
    { "Next-Action": actionId, "Content-Length": "100" },
    "0=[]",
  ),
  "two pipelined requests": `${get("/who")}${get("/who")}`,
  "bad router state tree": get("/", { RSC: "1", "Next-Router-State-Tree": "!!!notbase64" }),
  "rsc query with bad tree": `${get("/?_rsc=abc", { RSC: "1", "Next-Router-State-Tree": "%%%%" })}`,
  "image url is percent junk": get("/_next/image?url=%ZZ&w=abc&q=abc"),
  "image url is empty": get("/_next/image?url=&w=0&q=0"),
  "image is a data url": get("/_next/image?url=data:image/png;base64,AAAA&w=1&q=1"),
  "image is the lab itself": get("/_next/image?url=http://127.0.0.1:3210/who&w=64&q=75"),
  "image width is huge": get("/_next/image?url=http://127.0.0.1:3210/who&w=999999&q=75"),
  "10kb header": get("/who", { "X-Pad": "a".repeat(10_000) }),
  "duplicate content type": get("/who", { "Content-Type": "text/plain", "X-Dup": "a" }),
  "head with range": `HEAD / HTTP/1.1\r\nHost: ${host}:${port}\r\nRange: bytes=0-\r\nConnection: close\r\n\r\n`,
  "odd accept encoding": get("/who", { "Accept-Encoding": "gzip, br, zstd, nonsense" }),
  "8kb path": get(`/${"a".repeat(8000)}`),
  "nul and dots in path": get("/%00/../who%2f"),
  "50 duplicate cookie headers": `${["GET /admin/auth HTTP/1.1", `Host: ${host}:${port}`, "Connection: close", ...Array.from({ length: 50 }, () => "Cookie: constructor=1")].join("\r\n")}\r\n\r\n`,
  "2000 cookies": get("/admin/auth", {
    Cookie: Array.from({ length: 2000 }, (_, index) => `c${index}=v`).join("; "),
  }),
  "orders without a body": post("/api/orders", {}, ""),
  "orders with a chunked body": post(
    "/api/orders",
    { "Transfer-Encoding": "chunked", "x-tenant": "acme" },
    "4\r\nbody\r\n0\r\n\r\n",
  ),
  "bare lf request": "GET /who HTTP/1.1\nHost: 127.0.0.1\nConnection: close\n\n",
  "paused upload then fin":
    "POST /deep HTTP/1.1\r\nHost: 127.0.0.1\r\nNext-Action: " +
    actionId +
    "\r\nContent-Type: multipart/form-data; boundary=B\r\nContent-Length: 1000\r\n\r\n--B\r\n",
  "absolute form target": `GET http://${host}:${port}/who HTTP/1.1\r\nHost: ${host}:${port}\r\nConnection: close\r\n\r\n`,
  "header without value": `GET /who HTTP/1.1\r\nHost: ${host}:${port}\r\nX-Empty:\r\nConnection: close\r\n\r\n`,
  "space before colon": `GET /who HTTP/1.1\r\nHost: ${host}:${port}\r\nX-Bad : 1\r\nConnection: close\r\n\r\n`,
};

const health = async () => {
  const response = await raw(get("/who"), { timeout: 2000 });
  return response.includes("who.") ? "up" : `BROKEN (${JSON.stringify(response.slice(0, 80))})`;
};

let failures = 0;
for (const [name, bytes] of Object.entries(cases)) {
  const began = Date.now();
  const response = await raw(bytes);
  const status = /HTTP\/1\.[01] (\d{3})/.exec(response)?.[1] ?? "none";
  const state = await health();
  const slow = Date.now() - began > 2000 ? ` SLOW ${Date.now() - began}ms` : "";
  if (state !== "up") failures += 1;
  console.log(`${name.padEnd(30)} status=${status} server=${state}${slow}`);
}
console.log(failures === 0 ? "server survived every case" : `${failures} cases broke the server`);
