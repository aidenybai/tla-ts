import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { randomBytes } from "node:crypto";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";
import net from "node:net";

const packageDir = process.env.VAMHI_CODE_RUNNER_DIR;
const entry = packageDir ? join(packageDir, "index.js") : "";
if (!entry || !existsSync(entry)) {
  console.error("Set VAMHI_CODE_RUNNER_DIR to an install containing vamhi-code-runner@1.0.14");
  process.exit(1);
}

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = 3000;
const lab = mkdtempSync(join(tmpdir(), "vamhi-code-runner-repro-"));
const marker = join(lab, "marker.txt");
const server = spawn(process.execPath, [entry, "run-server"], {
  cwd: packageDir,
  env: { ...process.env, HOME: lab },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverOutput = "";
server.stdout.on("data", (chunk) => (serverOutput += chunk));
server.stderr.on("data", (chunk) => (serverOutput += chunk));

const sendClientFrame = (socket, payload, opcode = 1) => {
  const data = Buffer.from(payload);
  const header =
    data.length < 126
      ? Buffer.from([0x80 | opcode, 0x80 | data.length])
      : data.length < 65536
        ? Buffer.concat([
            Buffer.from([0x80 | opcode, 0x80 | 126]),
            Buffer.from([data.length >> 8, data.length & 0xff]),
          ])
        : Buffer.concat([
            Buffer.from([0x80 | opcode, 0x80 | 127]),
            (() => {
              const length = Buffer.alloc(8);
              length.writeBigUInt64BE(BigInt(data.length));
              return length;
            })(),
          ]);
  const mask = randomBytes(4);
  const masked = Buffer.alloc(data.length);
  for (let index = 0; index < data.length; index++) masked[index] = data[index] ^ mask[index % 4];
  socket.write(Buffer.concat([header, mask, masked]));
};

try {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`http://${hostAddress}:${port}/`, {
        signal: AbortSignal.timeout(1000),
      });
      if (response.status === 404) break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 150));
    }
  }
  const control = await fetch(`http://${hostAddress}:${port}/`);
  console.log(`listener=${hostAddress}:${port}`);
  console.log(`controlStatus=${control.status}`);

  const socket = net.connect({ host: hostAddress, port });
  let handshake = Buffer.alloc(0);
  let output = "";
  let upgraded = false;
  await new Promise((resolve, reject) => {
    const timer = setTimeout(
      () => reject(new Error(`websocket timed out: ${serverOutput}`)),
      15000,
    );
    socket.on("connect", () => {
      socket.write(
        [
          "GET /pty HTTP/1.1",
          `Host: ${hostAddress}:${port}`,
          "Upgrade: websocket",
          "Connection: Upgrade",
          `Sec-WebSocket-Key: ${randomBytes(16).toString("base64")}`,
          "Sec-WebSocket-Version: 13",
          "",
          "",
        ].join("\r\n"),
      );
    });
    let frameBuffer = Buffer.alloc(0);
    socket.on("data", (chunk) => {
      if (!upgraded) {
        handshake = Buffer.concat([handshake, chunk]);
        const end = handshake.indexOf("\r\n\r\n");
        if (end === -1) return;
        upgraded = true;
        const statusLine = handshake.subarray(0, end).toString().split("\r\n")[0];
        console.log(`upgradeStatus=${statusLine.replace(/^HTTP\/1\.1 /, "")}`);
        frameBuffer = handshake.subarray(end + 4);
        handshake = handshake.subarray(0, end + 4);
        const command = `id; printf VAMHI_PROOF > ${marker}; echo __DONE__`;
        sendClientFrame(socket, JSON.stringify({ type: "run", cmd: command }));
      } else {
        frameBuffer = Buffer.concat([frameBuffer, chunk]);
      }
      while (upgraded && frameBuffer.length >= 2) {
        const opcode = frameBuffer[0] & 0x0f;
        const masked = (frameBuffer[1] & 0x80) !== 0;
        let length = frameBuffer[1] & 0x7f;
        let offset = 2;
        if (length === 126) {
          if (frameBuffer.length < 4) return;
          length = frameBuffer.readUInt16BE(2);
          offset = 4;
        } else if (length === 127) {
          if (frameBuffer.length < 10) return;
          length = Number(frameBuffer.readBigUInt64BE(2));
          offset = 10;
        }
        if (masked) offset += 4;
        if (frameBuffer.length < offset + length) return;
        const payload = frameBuffer.subarray(offset, offset + length);
        frameBuffer = frameBuffer.subarray(offset + length);
        if (opcode === 1) output += payload.toString("utf8");
        if (opcode === 9) sendClientFrame(socket, payload, 10);
        if (opcode === 8) {
          clearTimeout(timer);
          socket.end();
          resolve();
          return;
        }
      }
      if (
        output.includes("uid=") &&
        existsSync(marker) &&
        readFileSync(marker, "utf8") === "VAMHI_PROOF"
      ) {
        clearTimeout(timer);
        socket.end();
        resolve();
      }
    });
    socket.on("error", reject);
  });
  const cleanOutput = output
    .replace(/\x1b\[[0-9;?]*[A-Za-z]/g, "")
    .replace(/\x1b\][^\x07]*(?:\x07|\x1b\\)/g, "")
    .replace(/\r/g, "");
  const uidLine = cleanOutput.match(/uid=\d+\([^)]*\)[^\n]*/)?.[0] ?? "ABSENT";
  console.log(`commandOutput=${uidLine}`);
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
