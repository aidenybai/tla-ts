import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const packageDir = process.env.FFMPEG_SERVER_DIR;
const entry = packageDir ? join(packageDir, "index.js") : "";
if (!entry || !existsSync(entry)) {
  console.error("Set FFMPEG_SERVER_DIR to an install containing ffmpeg-server@1.1.0");
  process.exit(1);
}

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = 33140;
const server = spawn(process.execPath, [entry], {
  cwd: packageDir,
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});

try {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://${hostAddress}:${port}/`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.status === 400) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  const injected = await fetch(
    `http://${hostAddress}:${port}/?playlist=${encodeURIComponent("x;id;#")}`,
  );
  console.log(`listener=${hostAddress}:${port}`);
  console.log(
    `injectedStatus=${injected.status} contentType=${injected.headers.get("content-type")}`,
  );
  console.log(`injectedBody=${(await injected.text()).trim()}`);
  const control = await fetch(`http://${hostAddress}:${port}/?playlist=x`);
  const controlBody = await control.text();
  console.log(
    `controlStatus=${control.status} controlLength=${Buffer.byteLength(controlBody)} controlBody=${JSON.stringify(controlBody)}`,
  );
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 2000);
    server.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
}
