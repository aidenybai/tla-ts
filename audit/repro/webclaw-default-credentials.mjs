import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { join } from "node:path";

const reproDir = process.env.WEBCLAW_DIR;
const nodeBin = process.env.WEBCLAW_NODE;
if (
  !reproDir ||
  !nodeBin ||
  !existsSync(join(reproDir, "node_modules/webclaw-dashboard-server/bin/start.js"))
) {
  console.error(
    "Set WEBCLAW_DIR to an install of webclaw-dashboard-server@1.6.12 and WEBCLAW_NODE to Node 22.22.1",
  );
  process.exit(1);
}
const host =
  process.env.WEBCLAW_TARGET_HOST ??
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address;
if (!host) {
  console.error("Set WEBCLAW_TARGET_HOST to a non-loopback address of this machine");
  process.exit(1);
}
const port = 20000;
const home = `/tmp/webclaw-home-${process.pid}`;
const server = spawn(
  nodeBin,
  [join(reproDir, "node_modules/webclaw-dashboard-server/bin/start.js")],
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
  const url = `http://${host}:${port}/api/iframe-urls`;
  const deadline = Date.now() + 15000;
  let reachable = false;
  while (Date.now() < deadline && !reachable) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.status > 0) reachable = true;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }
  if (!reachable) throw new Error(`webclaw did not start: ${serverOutput}`);

  const anonymous = await fetch(url);
  console.log(`anonymousStatus=${anonymous.status}`);
  console.log(`anonymousBody=${JSON.stringify((await anonymous.text()).trim())}`);

  const wrong = await fetch(url, {
    headers: { Authorization: `Basic ${Buffer.from("admin:wrong").toString("base64")}` },
  });
  console.log(`wrongStatus=${wrong.status}`);

  const defaults = await fetch(url, {
    headers: { Authorization: `Basic ${Buffer.from("admin:changeme").toString("base64")}` },
  });
  console.log(`defaultStatus=${defaults.status}`);
  console.log(
    `defaultSetCookie=${JSON.stringify(defaults.headers.get("set-cookie")?.split(";")[0])}`,
  );
  console.log(`iframeUrls=${JSON.stringify(await defaults.json())}`);

  const config = await fetch(`http://${host}:${port}/api/config`, {
    headers: { Authorization: `Basic ${Buffer.from("admin:changeme").toString("base64")}` },
  });
  console.log(`config=${JSON.stringify(await config.json())}`);
} finally {
  server.kill("SIGTERM");
  await new Promise((resolve) => {
    if (server.exitCode !== null) resolve();
    else server.once("exit", resolve);
  });
}
