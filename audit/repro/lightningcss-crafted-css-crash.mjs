import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const nodeModulesDir = process.env.LIGHTNINGCSS_NODE_MODULES;
const packageJsonPath = nodeModulesDir ? join(nodeModulesDir, "lightningcss/package.json") : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error("Set LIGHTNINGCSS_NODE_MODULES to a node_modules containing lightningcss@1.33.0");
  process.exit(1);
}
const version = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (version !== "1.33.0") {
  console.error(`Expected lightningcss@1.33.0, found ${version}`);
  process.exit(1);
}
const require = createRequire(join(nodeModulesDir, "placeholder.js"));

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = Number(process.env.LIGHTNINGCSS_PORT ?? 39640);

const nestedCalcCss = (depth) => {
  let value = "var(--x)";
  for (let index = 0; index < depth; index++) value = `calc(${value} - 1px)`;
  return `.foo { width: ${value} }`;
};

const payloads = new Map([
  ["/segfault.css", ".my-class { width: calc((100dvh - 10.5rem) + (4vh + 230px)); }"],
  ["/panic.css", ".foo { background-image: linear-gradient(oklch(0% 0 0), light-dark(currentcolor, red)); }"],
  ...[14, 16, 18, 20].map((depth) => [`/calc-${depth}.css`, nestedCalcCss(depth)]),
]);

const mode = process.argv[2];
if (mode === "child") {
  const [url, targets] = process.argv.slice(3);
  const response = await fetch(url);
  const css = await response.text();
  const { transform } = require("lightningcss");
  console.log(`fetched url=${url} status=${response.status} bytes=${Buffer.byteLength(css)}`);
  const options = { filename: "x.css", code: Buffer.from(css), minify: true };
  if (targets === "chrome90") options.targets = { chrome: 90 << 16 };
  const start = performance.now();
  const result = transform(options);
  console.log(`OK ms=${(performance.now() - start).toFixed(1)} outBytes=${result.code.length}`);
  process.exit(0);
}

const server = createServer((req, res) => {
  const payload = payloads.get(req.url);
  console.log(`server request ${req.method} ${req.url} from=${req.socket.remoteAddress}`);
  if (!payload) {
    res.writeHead(404, { "content-type": "text/plain" });
    res.end("not found");
    return;
  }
  res.writeHead(200, { "content-type": "text/css; charset=utf-8" });
  res.end(payload);
});

await new Promise((resolve, reject) => {
  server.once("error", reject);
  server.listen(port, hostAddress, resolve);
});
console.log(`lightningcss=${version} listening=http://${hostAddress}:${port}`);

const runChild = (path, targets) =>
  new Promise((resolve, reject) => {
    const url = `http://${hostAddress}:${port}${path}`;
    const child = spawn(process.execPath, [process.argv[1], "child", url, targets ?? ""], {
      cwd: "/tmp/opencode",
      env: { ...process.env, LIGHTNINGCSS_NODE_MODULES: nodeModulesDir },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.once("error", reject);
    child.once("close", (status, signal) => resolve({ url, status, signal, stdout, stderr }));
  });

try {
  for (const [name, path, targets] of [
    ["segfault", "/segfault.css", ""],
    ["panic", "/panic.css", "chrome90"],
  ]) {
    const child = await runChild(path, targets);
    console.log(`case=${name} url=${child.url} status=${child.status} signal=${child.signal}`);
    if (child.stdout.trim()) console.log(`stdout: ${child.stdout.trim().split("\n").join(" | ")}`);
    if (child.stderr.trim()) console.log(`stderr: ${child.stderr.trim().split("\n").slice(0, 4).join(" | ")}`);
  }
  for (const depth of [14, 16, 18, 20]) {
    const child = await runChild(`/calc-${depth}.css`);
    if (child.stdout.trim()) console.log(`timing: ${child.stdout.trim().split("\n").join(" | ")}`);
  }
} finally {
  server.closeAllConnections();
  await new Promise((resolve) => server.close(resolve));
  console.log("serverClosed=true");
}
