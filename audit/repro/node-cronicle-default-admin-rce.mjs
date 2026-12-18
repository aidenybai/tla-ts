import { execFileSync, spawn } from "node:child_process";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";

const packageDir = process.env.NODE_CRONICLE_DIR;
const entry = packageDir ? join(packageDir, "bin/cronicle.js") : "";
if (!entry || !existsSync(entry)) {
  console.error("Set NODE_CRONICLE_DIR to an install containing node-cronicle@1.10.0-6/dist");
  process.exit(1);
}

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = 33170;
const lab = mkdtempSync(join(tmpdir(), "node-cronicle-repro-"));
const distDir = join(lab, "dist");
const marker = join(lab, "marker.txt");
cpSync(packageDir, distDir, { recursive: true });

const setupOutput = execFileSync(process.execPath, ["bin/storage-cli.js", "setup"], {
  cwd: distDir,
  encoding: "utf8",
});

const server = spawn(process.execPath, ["bin/cronicle.js", "--foreground", "--manager"], {
  cwd: distDir,
  env: {
    ...process.env,
    CRONICLE_WebServer__http_port: String(port),
    CRONICLE_base_app_url: `http://localhost:${port}`,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverOutput = "";
server.stdout.on("data", (chunk) => (serverOutput += chunk));
server.stderr.on("data", (chunk) => (serverOutput += chunk));

const post = async (path, body) => {
  const response = await fetch(`http://${hostAddress}:${port}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(5000),
  });
  return response.json();
};

try {
  let login;
  const deadline = Date.now() + 30000;
  while (Date.now() < deadline) {
    try {
      const candidate = await post("/api/user/login", { username: "admin", password: "admin" });
      if (candidate.code === 0) {
        login = candidate;
        break;
      }
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  console.log(`listener=${hostAddress}:${port}`);
  console.log(`setupDefaultAdmin=${setupOutput.includes("username 'admin' and password 'admin'")}`);
  if (!login) throw new Error(`cronicle did not become ready: ${serverOutput}`);

  const wrongPassword = await post("/api/user/login", { username: "admin", password: "wrong" });
  console.log(
    `wrongPasswordCode=${wrongPassword.code} wrongPasswordDescription=${JSON.stringify(wrongPassword.description)}`,
  );

  const payload = {
    session_id: login.session_id,
    title: "proof-shell",
    enabled: 1,
    category: "general",
    target: "allgrp",
    plugin: "shellplug",
    params: {
      script: `id\nprintf CRONICLE_PROOF > ${marker}\necho DONE_CRONICLE\n`,
    },
    timing: { minutes: [0] },
    max_children: 1,
    timeout: 30,
    catch_up: 0,
    queue_max: 10,
  };
  const unauthenticatedPayload = { ...payload };
  delete unauthenticatedPayload.session_id;
  const unauthenticated = await post("/api/app/create_event", unauthenticatedPayload);
  console.log(
    `unauthenticatedCreateCode=${unauthenticated.code} description=${JSON.stringify(unauthenticated.description)}`,
  );

  const created = await post("/api/app/create_event", payload);
  console.log(`loginCode=${login.code} createCode=${created.code} eventId=${created.id}`);
  const ran = await post("/api/app/run_event", { session_id: login.session_id, id: created.id });
  console.log(`runCode=${ran.code} jobId=${ran.ids[0]}`);

  let markerText = "ABSENT";
  const markerDeadline = Date.now() + 15000;
  while (Date.now() < markerDeadline) {
    if (existsSync(marker)) {
      markerText = readFileSync(marker, "utf8").trim();
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 150));
  }
  console.log(`marker=${markerText}`);

  for (let attempt = 0; attempt < 20; attempt++) {
    const response = await fetch(
      `http://${hostAddress}:${port}/api/app/get_job_log?id=${ran.ids[0]}&session_id=${login.session_id}`,
    );
    const log = await response.text();
    const uidLine = log.match(/uid=\d+\([^)]*\)[^\n]*/)?.[0];
    if (uidLine) {
      console.log(`jobLogUid=${uidLine}`);
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => {
    const timer = setTimeout(() => {
      server.kill("SIGKILL");
      resolve();
    }, 3000);
    server.once("exit", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  rmSync(lab, { recursive: true, force: true });
}
