import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";

const nodeModulesDir = process.env.CSV_PARSE_NODE_MODULES;
const packageJsonPath = nodeModulesDir ? join(nodeModulesDir, "csv-parse/package.json") : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error("Set CSV_PARSE_NODE_MODULES to a node_modules containing csv-parse@7.0.3");
  process.exit(1);
}
const version = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (version !== "7.0.3") {
  console.error(`Expected csv-parse@7.0.3, found ${version}`);
  process.exit(1);
}
const require = createRequire(join(nodeModulesDir, "placeholder.js"));
const { parse } = require("csv-parse/sync");

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = Number(process.env.CSV_PARSE_PORT ?? 39641);

const duplicateCsv = (count) => {
  const header = Array(count).fill("FIELD_1").join(",");
  const row = Array.from({ length: count }, (_, index) => `${index}`).join(",");
  return `${header}\n${row}`;
};
const uniqueCsv = (count) => {
  const header = Array.from({ length: count }, (_, index) => `FIELD_${index}`).join(",");
  const row = Array.from({ length: count }, (_, index) => `${index}`).join(",");
  return `${header}\n${row}`;
};

const payloads = new Map([
  ...[4000, 8000, 16000, 32000].map((count) => [`/duplicate-${count}.csv`, duplicateCsv(count)]),
  ["/unique-16000.csv", uniqueCsv(16000)],
]);

const server = createServer((req, res) => {
  const payload = payloads.get(req.url);
  console.log(`server request ${req.method} ${req.url} from=${req.socket.remoteAddress}`);
  if (!payload) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": "text/csv; charset=utf-8" });
  res.end(payload);
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, hostAddress, resolve);
});
console.log(`csv-parse=${version} listening=http://${hostAddress}:${port}`);

try {
  for (const count of [4000, 8000, 16000, 32000]) {
    const url = `http://${hostAddress}:${port}/duplicate-${count}.csv`;
    const response = await fetch(url);
    const input = await response.text();
    const start = performance.now();
    const records = parse(input, { columns: true, group_columns_by_name: true });
    const elapsed = performance.now() - start;
    console.log(
      `duplicate n=${count} bytes=${Buffer.byteLength(input)} ms=${elapsed.toFixed(1)} grouped=${records[0].FIELD_1.length}`,
    );
  }
  const url = `http://${hostAddress}:${port}/unique-16000.csv`;
  const response = await fetch(url);
  const input = await response.text();
  const start = performance.now();
  parse(input, { columns: true, group_columns_by_name: true });
  console.log(`unique n=16000 bytes=${Buffer.byteLength(input)} ms=${(performance.now() - start).toFixed(1)}`);
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  console.log("serverClosed=true");
}
