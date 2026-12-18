import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const packageDir = process.env.WEBTUN_PACKAGE_DIR;
if (!packageDir || !existsSync(join(packageDir, "package.json"))) {
  console.error("Set WEBTUN_PACKAGE_DIR to an install of webtun@2.4.5");
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).version;
if (installedVersion !== "2.4.5") {
  console.error(`Expected webtun@2.4.5, found ${installedVersion}`);
  process.exit(1);
}

const require = createRequire(join(packageDir, "package.json"));
const WebSocket = require("ws");
const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const lab = mkdtempSync("/tmp/opencode/webtun-repro-");
const markerPath = `/tmp/opencode/webtun-write-marker-${process.pid}.txt`;
const markerText = `WEBTUN_WRITE_${process.pid}`;
const port = 33260;
const base = `http://${hostAddress}:${port}`;

const server = spawn(
  process.execPath,
  [join(packageDir, "bin/webtun.js"), "--port", String(port)],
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
    const socket = new WebSocket(`ws://${hostAddress}:${port}/ws`);
    const command = `id; echo WEBTUN_REPRO_${process.pid}\r`;
    let output = "";
    let isComplete = false;
    const timer = setTimeout(() => {
      socket.terminate();
      resolve({ output, isComplete });
    }, 6000);
    socket.on("open", () => {
      setTimeout(() => {
        socket.send(Buffer.concat([Buffer.from([0]), Buffer.from(command)]));
      }, 500);
    });
    socket.on("message", (data) => {
      const frame = Buffer.from(data);
      if (frame.length > 1 && frame[0] === 0) output += frame.toString("utf8", 1);
      if (output.includes(`WEBTUN_REPRO_${process.pid}`) && /uid=\d+\([^)]+\)/.test(output)) {
        isComplete = true;
        clearTimeout(timer);
        socket.close();
        resolve({ output, isComplete });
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
      const response = await fetch(`${base}/api/auth/required`);
      if (response.status === 200) {
        isReady = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!isReady) throw new Error(`webtun did not start on ${base}: ${serverOutput}`);
  console.log(`listener=${base}`);

  const authRequired = await fetch(`${base}/api/auth/required`);
  console.log(`authRequiredStatus=${authRequired.status} body=${await authRequired.text()}`);

  const readResponse = await fetch(`${base}/api/files/read?path=/etc/passwd`);
  const readJson = await readResponse.json();
  console.log(
    `readPasswdStatus=${readResponse.status} firstLine=${JSON.stringify(readJson.content.split("\n")[0])}`,
  );

  const writeResponse = await fetch(`${base}/api/files/write`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ path: markerPath, content: markerText }),
  });
  console.log(`writeStatus=${writeResponse.status} body=${await writeResponse.text()}`);
  console.log(
    `writeMarker=${existsSync(markerPath) ? readFileSync(markerPath, "utf8") : "ABSENT"}`,
  );

  const shell = await probeShell();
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
  rmSync(markerPath, { force: true });
  rmSync(lab, { recursive: true, force: true });
}
