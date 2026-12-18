import { spawn } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const nodeModulesDir = process.env.CLIZ_NODE_MODULES;
const packageJsonPath = nodeModulesDir
  ? join(nodeModulesDir, "@cliz/web-terminal/package.json")
  : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error("Set CLIZ_NODE_MODULES to a node_modules containing @cliz/web-terminal@1.2.3");
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (installedVersion !== "1.2.3") {
  console.error(`Expected @cliz/web-terminal@1.2.3, found ${installedVersion}`);
  process.exit(1);
}

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = 33250;
const base = `http://${hostAddress}:${port}`;
const server = spawn(
  process.execPath,
  [
    join(nodeModulesDir, "@cliz/web-terminal/lib/cli.js"),
    "simple",
    "--noopen",
    "--port",
    String(port),
  ],
  {
    env: { ...process.env, SHELL: "/bin/sh" },
    detached: true,
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let serverOutput = "";
server.stdout.on("data", (chunk) => (serverOutput += chunk));
server.stderr.on("data", (chunk) => (serverOutput += chunk));

const connect = (path, command) =>
  new Promise((resolve, reject) => {
    const socket = new WebSocket(`ws://${hostAddress}:${port}${path}`);
    let output = "";
    let isOpen = false;
    const timer = setTimeout(() => {
      socket.close();
      resolve({ output, isOpen });
    }, 3500);
    socket.addEventListener("open", () => {
      isOpen = true;
      setTimeout(() => socket.send(`${command}\n`), 700);
    });
    socket.addEventListener("message", (event) => {
      output += typeof event.data === "string" ? event.data : String(event.data);
    });
    socket.addEventListener("error", (event) => {
      clearTimeout(timer);
      reject(new Error(`WebSocket error: ${event.message ?? event}`));
    });
    socket.addEventListener("close", () => {
      clearTimeout(timer);
      resolve({ output, isOpen });
    });
  });

try {
  let isReady = false;
  const deadline = Date.now() + 20000;
  while (Date.now() < deadline) {
    if (server.exitCode !== null) break;
    try {
      const response = await fetch(`${base}/`);
      if (response.status === 200) {
        isReady = true;
        break;
      }
    } catch {}
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  if (!isReady) throw new Error(`web-terminal did not start on ${base}: ${serverOutput}`);
  console.log(`listener=${base}`);
  console.log(`startup=${JSON.stringify(serverOutput.trim())}`);

  const rejected = await connect("?token=wrong", "echo WRONG_TOKEN_SHOULD_NOT_RUN");
  console.log(
    `wrongTokenRegex=${/Token is invalid/.test(rejected.output)} markerPresent=${/WRONG_TOKEN_SHOULD_NOT_RUN/.test(
      rejected.output,
    )}`,
  );

  const marker = `CLIZ_FRESH_UNAUTH_${process.pid}`;
  const shell = await connect("/", `echo ${marker}; id`);
  console.log(`noTokenOutput=${JSON.stringify(shell.output)}`);
  console.log(
    `markerPresent=${shell.output.includes(marker)} idPresent=${/uid=\d+\([^)]+\)/.test(
      shell.output,
    )}`,
  );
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
}
