import { spawn } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const reproDir = process.env.SBOT_DIR;
if (!reproDir || !existsSync(join(reproDir, "node_modules/@qingfeng346/sbot/dist/index.js"))) {
  console.error("Set SBOT_DIR to an install containing @qingfeng346/sbot@0.3.0");
  process.exit(1);
}
const host =
  process.env.SBOT_TARGET_HOST ??
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;
if (!host) {
  console.error("Set SBOT_TARGET_HOST to a non-loopback address of this machine");
  process.exit(1);
}
const port = Number(process.env.SBOT_PORT ?? "28996");
const base = `http://${host}:${port}`;
const home = `/tmp/sbot-home-${process.pid}`;
const httpMarker = `/tmp/sbot-http-${process.pid}.txt`;
const ptyMarker = `/tmp/sbot-pty-${process.pid}.txt`;
mkdirSync(home, { recursive: true });

const server = spawn(
  process.execPath,
  [join(reproDir, "node_modules/@qingfeng346/sbot/dist/index.js"), "-p", String(port)],
  {
    cwd: reproDir,
    env: { ...process.env, HOME: home },
    stdio: ["ignore", "pipe", "pipe"],
  },
);
let serverOutput = "";
server.stdout.on("data", (chunk) => {
  serverOutput += chunk;
});
server.stderr.on("data", (chunk) => {
  serverOutput += chunk;
});

try {
  const deadline = Date.now() + 15000;
  let about;
  while (Date.now() < deadline && !about) {
    try {
      const response = await fetch(`${base}/api/about`, { signal: AbortSignal.timeout(2000) });
      if (response.ok) about = await response.json();
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!about) throw new Error(`sbot did not start: ${serverOutput}`);

  const portHex = port.toString(16).toUpperCase().padStart(4, "0");
  const listeners = [];
  for (const table of ["/proc/net/tcp", "/proc/net/tcp6"]) {
    for (const line of readFileSync(table, "utf8").trim().split("\n").slice(1)) {
      const fields = line.trim().split(/\s+/);
      if (fields[1].endsWith(`:${portHex}`) && fields[3] === "0A") {
        listeners.push({ table, localAddress: fields[1].split(":")[0] });
      }
    }
  }
  console.log(`listeners=${JSON.stringify(listeners)}`);
  console.log(`aboutVersion=${about.data?.version}`);

  const hostname = await fetch(`${base}/api/fs/entry/raw?path=/etc/hostname`);
  console.log(`hostnameStatus=${hostname.status}`);
  console.log(`hostnameBody=${JSON.stringify((await hostname.text()).trim())}`);

  const markerText = `SBOT_HTTP_${process.pid}`;
  const create = await fetch(`${base}/api/fs/entry`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path: httpMarker, content: `${markerText}\n` }),
  });
  console.log(`createStatus=${create.status}`);
  console.log(`createBody=${await create.text()}`);
  console.log(`httpMarkerExists=${existsSync(httpMarker)}`);

  const output = await new Promise((resolve, reject) => {
    const ws = new WebSocket(`ws://${host}:${port}/ws/pty`);
    let captured = "";
    let sent = false;
    const timer = setTimeout(() => reject(new Error("PTY timeout")), 15000);
    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ type: "open", shell: "/bin/bash", cols: 120, rows: 30 }));
    });
    ws.addEventListener("message", (event) => {
      if (typeof event.data !== "string") return;
      let control;
      try {
        control = JSON.parse(event.data);
      } catch {
        return;
      }
      if (control?.type === "ready" && !sent) {
        sent = true;
        console.log(
          `ptyControl=${JSON.stringify({ type: control.type, shell: control.shell, cwd: control.cwd })}`,
        );
        const command = `id; echo WSUSER=$(whoami); touch ${ptyMarker}; echo PTY_MARKER=SBOT_PTY_${process.pid}; exit\n`;
        ws.send(JSON.stringify({ type: "input", data: command }));
      } else if (control?.type === "exit") {
        clearTimeout(timer);
        ws.close();
        resolve(captured);
      }
    });
    ws.addEventListener("error", (event) =>
      reject(new Error(`WS error: ${event.message ?? event}`)),
    );
    const append = (event) => {
      captured += event.data;
    };
    ws.addEventListener("message", append);
  });
  console.log(`ptyOutput=${JSON.stringify(output.trim().split("\n").slice(-4).join("\n"))}`);
  console.log(`ptyMarkerExists=${existsSync(ptyMarker)}`);
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => {
    if (server.exitCode !== null) resolve();
    else server.once("exit", resolve);
  });
  rmSync(httpMarker, { force: true });
  rmSync(ptyMarker, { force: true });
  rmSync(home, { recursive: true, force: true });
}
