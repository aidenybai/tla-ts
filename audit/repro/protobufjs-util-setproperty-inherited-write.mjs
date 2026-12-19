import { createServer, request } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const nodeModulesDir = process.env.PROTOBUFJS_NODE_MODULES;
const packageJsonPath = nodeModulesDir ? join(nodeModulesDir, "protobufjs/package.json") : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error("Set PROTOBUFJS_NODE_MODULES to a node_modules containing protobufjs@8.8.1");
  process.exit(1);
}
const version = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (version !== "8.8.1") {
  console.error(`Expected protobufjs@8.8.1, found ${version}`);
  process.exit(1);
}
const require = createRequire(import.meta.url);
const protobuf = require(join(nodeModulesDir, "protobufjs"));

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = Number(process.env.PROTOBUFJS_PORT ?? 39637);
const base = `http://${hostAddress}:${port}`;

const payloads = new Map([
  ["/evil-a.proto", 'syntax = "proto2"; message TestA { option (foo).toString.injected = "x"; }'],
  ["/evil-b.proto", 'syntax = "proto2"; message TestB { option (foo).hasOwnProperty.call = "x"; }'],
]);

const server = createServer((req, res) => {
  const payload = payloads.get(req.url);
  console.log(`server request ${req.method} ${req.url} from=${req.socket.remoteAddress}`);
  if (!payload) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": "text/plain; charset=utf-8" });
  res.end(payload);
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, hostAddress, resolve);
});
console.log(`protobufjs=${version} listening=${base}`);

const get = (path) =>
  new Promise((resolve, reject) => {
    const req = request({ host: hostAddress, port, path, method: "GET" }, (response) => {
      const chunks = [];
      response.on("data", (chunk) => chunks.push(chunk));
      response.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    });
    req.on("error", reject);
    req.end();
  });

const payloadA = await get("/evil-a.proto");
const payloadB = await get("/evil-b.proto");
server.closeAllConnections();
await new Promise((resolve) => server.close(resolve));
console.log("serverClosed=true");

console.log(`A before Object.prototype.toString.injected=${String(Object.prototype.toString.injected)}`);
protobuf.parse(payloadA);
console.log(`A after Object.prototype.toString.injected=${String(Object.prototype.toString.injected)}`);
console.log(`A own prop on built-in Object.prototype.toString=${Object.prototype.hasOwnProperty.call(Object.prototype.toString, "injected")}`);

console.log(`B before typeof Object.prototype.hasOwnProperty.call=${typeof Object.prototype.hasOwnProperty.call}`);
protobuf.parse(payloadB);
console.log(`B after typeof Object.prototype.hasOwnProperty.call=${typeof Object.prototype.hasOwnProperty.call}`);
console.log(`B after Array.isArray(Object.prototype.hasOwnProperty.call)=${Array.isArray(Object.prototype.hasOwnProperty.call)}`);
try {
  Object.prototype.hasOwnProperty.call({}, "x");
} catch (error) {
  console.log(`B direct hasOwnProperty.call threw: ${error.name}: ${error.message}`);
}
try {
  protobuf.parse('syntax = "proto2"; message TestC { option (foo).bar = "y"; }');
} catch (error) {
  console.log(`B subsequent protobuf.parse threw: ${error.name}: ${error.message}`);
}
