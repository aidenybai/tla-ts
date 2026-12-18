import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const nodeModulesDir = process.env.LIQUIDJS_NODE_MODULES;
const packageJsonPath = nodeModulesDir ? join(nodeModulesDir, "liquidjs/package.json") : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error(
    "Set LIQUIDJS_NODE_MODULES to a node_modules containing liquidjs@10.31.0 and express",
  );
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (installedVersion !== "10.31.0") {
  console.error(`Expected liquidjs@10.31.0, found ${installedVersion}`);
  process.exit(1);
}
if (!existsSync(join(nodeModulesDir, "express/package.json"))) {
  console.error("The LIQUIDJS_NODE_MODULES directory also needs express installed");
  process.exit(1);
}

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = Number(process.env.LIQUIDJS_PORT ?? 33225);
const base = `http://${hostAddress}:${port}`;
const lab = mkdtempSync(join(tmpdir(), "liquidjs-own-property-repro-"));
symlinkSync(resolve(nodeModulesDir), join(lab, "node_modules"), "dir");

writeFileSync(
  join(lab, "server.mjs"),
  `import express from "express";
import { Liquid } from "liquidjs";

const engine = new Liquid({ ownPropertyOnly: true });
const app = express();

class Account {
  constructor() {
    this.name = "alice";
  }
  get size() {
    return "INHERITED_GETTER_SECRET";
  }
}

const account = new Account();
const sparse = [];
sparse.length = 1;
Object.setPrototypeOf(sparse, { 0: "INHERITED_INDEX_SECRET" });

app.get("/", async (_req, res) => {
  const template =
    "own={{ account.name }}|missing={{ account.secret }}|size={{ account.size }}|direct={{ sparse[0] }}|join={{ sparse | join: \\",\\" }}";
  res.type("text/plain").send(await engine.parseAndRender(template, { account, sparse }));
});
app.listen(Number(process.env.PORT), process.env.BIND_HOST, () => {
  console.log("READY " + process.env.PUBLIC_BASE);
});
`,
);

const child = spawn(process.execPath, [join(lab, "server.mjs")], {
  cwd: lab,
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    BIND_HOST: hostAddress,
    PUBLIC_BASE: base,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverOutput = "";
child.stdout.on("data", (chunk) => {
  serverOutput += chunk;
});
child.stderr.on("data", (chunk) => {
  serverOutput += chunk;
});

const get = () =>
  new Promise((resolveRequest, rejectRequest) => {
    const req = request({ host: hostAddress, port, path: "/", method: "GET" }, (response) => {
      let body = "";
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        resolveRequest({ status: response.statusCode, body });
      });
    });
    req.on("error", rejectRequest);
    req.end();
  });

try {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !serverOutput.includes("READY ")) {
    if (child.exitCode !== null) break;
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  if (!serverOutput.includes("READY ")) throw new Error(`Server did not start: ${serverOutput}`);
  console.log(`liquidjs=${installedVersion} express listening=${base} option=ownPropertyOnly:true`);
  const response = await get();
  console.log(`status=${response.status}`);
  console.log(`body=${JSON.stringify(response.body)}`);
} finally {
  child.kill("SIGTERM");
  await new Promise((resolveExit) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolveExit();
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolveExit();
    });
  });
  rmSync(lab, { recursive: true, force: true });
}
