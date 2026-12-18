import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";

const packageDir = process.env.YOUTUBE_DL_SERVER_DIR;
const entry = packageDir ? join(packageDir, "dist/app.js") : "";
if (!entry || !existsSync(entry)) {
  console.error("Set YOUTUBE_DL_SERVER_DIR to an install containing youtube-dl-server@1.2.6");
  process.exit(1);
}

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = 33160;
const lab = mkdtempSync(join(tmpdir(), "youtube-dl-server-repro-"));
const marker = join(lab, "marker.txt");
const server = spawn(process.execPath, [entry], {
  cwd: packageDir,
  env: { ...process.env, PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});

try {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://${hostAddress}:${port}/v1/video`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.status === 400) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  const control = await fetch(`http://${hostAddress}:${port}/v1/video?url=x`);
  const controlBody = await control.json();
  console.log(`listener=${hostAddress}:${port}`);
  console.log(`controlStatus=${control.status} controlMarkerPresent=${existsSync(marker)}`);
  console.log(`controlStderrHasUid=${JSON.stringify(controlBody.stderr ?? "").includes("uid=")}`);
  const query = new URLSearchParams({
    url: "x",
    options: `;id>${marker};id 1>&2;#`,
  });
  const injected = await fetch(`http://${hostAddress}:${port}/v1/video?${query}`);
  const body = await injected.json();
  const uidLine = body.stderr.match(/uid=\d+\([^)]*\)[^\n]*/)?.[0] ?? "ABSENT";
  console.log(`injectedStatus=${injected.status}`);
  console.log(`injectedStderrUid=${uidLine}`);
  console.log(`marker=${existsSync(marker) ? readFileSync(marker, "utf8").trim() : "ABSENT"}`);
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(resolve, 2000);
    server.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  rmSync(lab, { recursive: true, force: true });
}
