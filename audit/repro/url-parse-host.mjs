import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const Url = require("url-parse");

const server = http.createServer((req, res) => res.end(`hit ${req.headers.host}`));
await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;

const raw = `http://%31%32%37%2e%30%2e%30%2e%31:${port}/secret`;
const parsed = new Url(raw);
const builtin = new URL(raw);
console.log("url-parse hostname:", parsed.hostname);
console.log("WHATWG hostname:  ", builtin.hostname);
const isLoopback = (host) => host === "127.0.0.1" || host === "localhost" || host === "::1";
console.log("guard says loopback (url-parse):", isLoopback(parsed.hostname));
console.log("guard says loopback (WHATWG):  ", isLoopback(builtin.hostname));
const body = await new Promise((resolve, reject) => {
  http
    .get(raw, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => resolve(data));
    })
    .on("error", reject);
});
console.log("node http connected to:", body.replace(/:\d+$/, ""));
server.close();
