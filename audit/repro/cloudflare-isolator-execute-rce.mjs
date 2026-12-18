import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const reproDir = process.env.ISOLATOR_DIR;
const binary =
  process.platform === "linux" && process.arch === "x64"
    ? join(
        reproDir ?? "",
        "node_modules/@sandboxxjs/cloudflare-isolator/dist/bin/cloudflare-isolator-linux-x64",
      )
    : undefined;
if (!reproDir || !binary || !existsSync(binary)) {
  console.error(
    "Set ISOLATOR_DIR to an install of @sandboxxjs/cloudflare-isolator@0.5.1 on linux-x64",
  );
  process.exit(1);
}
const host =
  process.env.ISOLATOR_TARGET_HOST ??
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;
if (!host) {
  console.error("Set ISOLATOR_TARGET_HOST to a non-loopback address of this machine");
  process.exit(1);
}
const port = Number(process.env.ISOLATOR_PORT ?? "28997");
const server = spawn(binary, [], {
  cwd: reproDir,
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverOutput = "";
server.stdout.on("data", (chunk) => {
  serverOutput += chunk;
});
server.stderr.on("data", (chunk) => {
  serverOutput += chunk;
});

try {
  const base = `http://${host}:${port}`;
  const deadline = Date.now() + 15000;
  let health;
  while (Date.now() < deadline && !health) {
    try {
      const response = await fetch(`${base}/health`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) health = await response.json();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!health) throw new Error(`isolator did not start: ${serverOutput}`);
  console.log(`health=${JSON.stringify(health)}`);

  const execute = await fetch(`${base}/execute`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      mode: "shell",
      runtime: "node",
      code: "id; echo SANDBOXX_RCE_MARKER; uname -a",
    }),
  });
  const body = await execute.json();
  console.log(`executeStatus=${execute.status}`);
  console.log(`executeStdout=${JSON.stringify(body.stdout)}`);
  console.log(`executeExitCode=${body.exitCode}`);
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => {
    if (server.exitCode !== null) resolve();
    else server.once("exit", resolve);
  });
}
