import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const packageDir = process.env.WEB_TERMINAL_SERVER_PACKAGE_DIR;
if (!packageDir || !existsSync(join(packageDir, "package.json"))) {
  console.error("Set WEB_TERMINAL_SERVER_PACKAGE_DIR to an install of web-terminal-server@1.7.0");
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(join(packageDir, "package.json"), "utf8")).version;
if (installedVersion !== "1.7.0") {
  console.error(`Expected web-terminal-server@1.7.0, found ${installedVersion}`);
  process.exit(1);
}

const require = createRequire(join(packageDir, "..", "..", "package.json"));
const ioClient = require("socket.io-client");
const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const lab = mkdtempSync("/tmp/opencode/wts-repro-");
const port = 33262;
const base = `http://${hostAddress}:${port}`;
const redirectPath = join(lab, "listen-redirect.cjs");
writeFileSync(
  redirectPath,
  `const net = require("node:net");
const originalListen = net.Server.prototype.listen;
net.Server.prototype.listen = function (...args) {
  if (typeof args[0] === "number" && args[0] === 5000) args[0] = ${port};
  return originalListen.apply(this, args);
};
`,
);

const server = spawn(process.execPath, [join(packageDir, "src/server.js")], {
  cwd: packageDir,
  env: {
    PATH: process.env.PATH,
    HOME: lab,
    SHELL: "/bin/sh",
    TERM: "xterm-256color",
    NODE_OPTIONS: `--require ${redirectPath}`,
  },
  detached: true,
  stdio: ["ignore", "pipe", "pipe"],
});
let serverOutput = "";
server.stdout.on("data", (chunk) => (serverOutput += chunk));
server.stderr.on("data", (chunk) => (serverOutput += chunk));

const probeShell = () =>
  new Promise((resolve, reject) => {
    const socket = ioClient(base, { transports: ["websocket"] });
    let created = "";
    let output = "";
    let isComplete = false;
    const timer = setTimeout(() => {
      socket.close();
      resolve({ created, output, isComplete });
    }, 8000);
    socket.on("connect_error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    socket.on("connect", () => {
      socket.emit("terminal:create", { name: "repro" });
    });
    socket.on("terminal:error", (error) => {
      clearTimeout(timer);
      reject(new Error(JSON.stringify(error)));
    });
    socket.on("terminal:created", (info) => {
      created = JSON.stringify(info);
      socket.emit("terminal:input", {
        sessionId: info.sessionId,
        data: `id; echo WTS_REPRO_${process.pid}\r`,
      });
    });
    socket.on("terminal:data", (packet) => {
      output += typeof packet.data === "string" ? packet.data : String(packet.data);
      if (output.includes(`WTS_REPRO_${process.pid}`) && /uid=\d+\([^)]+\)/.test(output)) {
        isComplete = true;
        clearTimeout(timer);
        socket.close();
        resolve({ created, output, isComplete });
      }
    });
  });

try {
  let isReady = false;
  const deadline = Date.now() + 25000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) break;
    try {
      const response = await fetch(`${base}/api/config`);
      if (response.status === 200) {
        isReady = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!isReady) throw new Error(`web-terminal-server did not start on ${base}: ${serverOutput}`);
  console.log(`listener=${base}`);
  console.log(`startup=${JSON.stringify(serverOutput.trim())}`);
  const sessions = await fetch(`${base}/api/sessions`);
  console.log(`sessionsStatus=${sessions.status} body=${await sessions.text()}`);

  const shell = await probeShell();
  console.log(`created=${shell.created}`);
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
  rmSync(join(packageDir, "data/sessions.json"), { force: true });
  rmSync(lab, { recursive: true, force: true });
}
