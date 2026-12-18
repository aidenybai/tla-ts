import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const packageDir = process.env.PLMBR_WEBTERM_PACKAGE_DIR;
if (!packageDir || !existsSync(join(packageDir, "package.json"))) {
  console.error("Set PLMBR_WEBTERM_PACKAGE_DIR to an install of @plmbr/webterm@1.1.0");
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).version;
if (installedVersion !== "1.1.0") {
  console.error(`Expected @plmbr/webterm@1.1.0, found ${installedVersion}`);
  process.exit(1);
}

const require = createRequire(join(packageDir, "package.json"));
const WebSocket = require("ws");
const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const lab = mkdtempSync("/tmp/opencode/plmbr-repro-");
const port = 33261;
const base = `http://${hostAddress}:${port}`;

const server = spawn(
  process.execPath,
  [join(packageDir, "dist/server/server.js"), "--port", String(port)],
  {
    cwd: lab,
    env: { PATH: process.env.PATH, HOME: lab, SHELL: "/bin/sh", TERM: "xterm-256color" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let serverOutput = "";
server.stdout.on("data", (chunk) => (serverOutput += chunk));
server.stderr.on("data", (chunk) => (serverOutput += chunk));

const probeShell = () =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://${hostAddress}:${port}/pty`);
    let initResponse = "";
    let output = "";
    let isComplete = false;
    const timer = setTimeout(() => {
      socket.terminate();
      resolve({ initResponse, output, isComplete });
    }, 6000);
    socket.on("open", () => {
      socket.send(JSON.stringify({ type: "init", cols: 100, rows: 30 }));
    });
    socket.on("message", (data) => {
      const message = JSON.parse(data.toString());
      if (message.type === "init") {
        initResponse = JSON.stringify(message);
        setTimeout(() => {
          socket.send(
            JSON.stringify({
              type: "input",
              data: `id; echo PLMBR_REPRO_${process.pid}\r`,
            }),
          );
        }, 600);
      }
      if (message.type === "data") output += message.data;
      if (output.includes(`PLMBR_REPRO_${process.pid}`) && /uid=\d+\([^)]+\)/.test(output)) {
        isComplete = true;
        clearTimeout(timer);
        socket.close();
        resolve({ initResponse, output, isComplete });
      }
    });
    socket.on("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });

try {
  let isReady = false;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) break;
    try {
      const response = await fetch(`${base}/health`);
      if (response.status === 200) {
        isReady = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!isReady) throw new Error(`webterm did not start on ${base}: ${serverOutput}`);
  console.log(`listener=${base}`);
  const health = await fetch(`${base}/health`);
  console.log(`healthStatus=${health.status} body=${await health.text()}`);

  const shell = await probeShell();
  console.log(`initResponse=${shell.initResponse}`);
  console.log(`shellComplete=${shell.isComplete} output=${JSON.stringify(shell.output)}`);
} finally {
  try {
    process.kill(-server.pid, "SIGTERM");
  } catch {}
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      try {
        process.kill(-server.pid, "SIGKILL");
      } catch {}
      resolve();
    }, 3000);
    server.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  rmSync(lab, { recursive: true, force: true });
}
