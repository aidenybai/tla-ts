import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import net from "node:net";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const nodeModulesDir = process.env.CONNECT_NODE_MODULES;
const packageJsonPath = nodeModulesDir
  ? join(nodeModulesDir, "@connectrpc/connect-node/package.json")
  : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error(
    "Set CONNECT_NODE_MODULES to a node_modules containing @connectrpc/connect-node@2.4.1",
  );
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (installedVersion !== "2.4.1") {
  console.error(`Expected @connectrpc/connect-node@2.4.1, found ${installedVersion}`);
  process.exit(1);
}

const host =
  process.env.CONNECT_HOST ??
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ??
  "127.0.0.1";
const port = Number(process.env.CONNECT_PORT ?? 34317);
const lab = mkdtempSync(join(tmpdir(), "connect-node-host-repro-"));
symlinkSync(resolve(nodeModulesDir), join(lab, "node_modules"), "dir");
writeFileSync(
  join(lab, "server.cjs"),
  `const http = require("node:http");
const { create, toBinary } = require("@bufbuild/protobuf");
const wkt = require("@bufbuild/protobuf/wkt");
const { fileDesc } = require("@bufbuild/protobuf/codegenv2");
const { connectNodeAdapter } = require("@connectrpc/connect-node");
const fd = create(wkt.FileDescriptorProtoSchema, {
  name: "demo.proto",
  package: "demo",
  syntax: "proto3",
  messageType: [
    { name: "Req", field: [{ name: "text", number: 1, label: 1, type: 9, jsonName: "text" }] },
    { name: "Res", field: [{ name: "text", number: 1, label: 1, type: 9, jsonName: "text" }] },
  ],
  service: [{ name: "Echo", method: [{ name: "Say", inputType: ".demo.Req", outputType: ".demo.Res" }] }],
});
const file = fileDesc(Buffer.from(toBinary(wkt.FileDescriptorProtoSchema, fd)).toString("base64"));
const service = file.services[0];
const handler = connectNodeAdapter({
  routes(router) {
    router.rpc(service.method.say, (request) => ({ text: "echo:" + request.text }));
  },
});
const server = http.createServer(handler);
server.listen(Number(process.env.REPRO_PORT), process.env.REPRO_HOST, () => {
  console.log("READY http://" + process.env.REPRO_HOST + ":" + process.env.REPRO_PORT + "/" + service.typeName + "/" + service.method.say.name);
});
`,
);

const child = spawn(process.execPath, [join(lab, "server.cjs")], {
  cwd: lab,
  env: { ...process.env, REPRO_HOST: host, REPRO_PORT: String(port) },
  stdio: ["ignore", "pipe", "pipe"],
});
let stdout = "";
let stderr = "";
let hasExited = false;
child.stdout.on("data", (chunk) => {
  stdout += chunk;
});
child.stderr.on("data", (chunk) => {
  stderr += chunk;
});
const exitPromise = new Promise((resolveExit) => {
  child.once("exit", (code, signal) => {
    hasExited = true;
    resolveExit({ code, signal });
  });
});

for (let attempt = 0; attempt < 200 && !stdout.includes("READY") && !hasExited; attempt++) {
  await new Promise((resolveWait) => setTimeout(resolveWait, 25));
}
if (!stdout.includes("READY")) {
  console.error("server failed to start:", stderr);
  child.kill("SIGKILL");
  rmSync(lab, { recursive: true, force: true });
  process.exit(1);
}

const sendRaw = (raw) =>
  new Promise((resolveResponse) => {
    const socket = net.connect(port, host, () => socket.write(raw));
    let response = "";
    socket.on("data", (chunk) => {
      response += chunk.toString("latin1");
    });
    socket.on("close", () => resolveResponse(response));
    socket.on("error", (error) => resolveResponse(`SOCKET ERROR: ${error.code}`));
  });

const route = new URL(stdout.trim().split(" ")[1]).pathname;
const body = '{"text":"hi"}';
const normalResponse = await sendRaw(
  `POST ${route} HTTP/1.1\r\nHost: ${host}:${port}\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
);
const [normalHead, normalBody] = normalResponse.split("\r\n\r\n");
console.log("normal_status_line=" + normalHead.split("\r\n")[0]);
console.log("normal_body=" + normalBody);

const malformedResponse = await sendRaw(
  `POST ${route} HTTP/1.1\r\nHost: a b\r\nContent-Type: application/json\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`,
);
console.log("malformed_host_response=" + JSON.stringify(malformedResponse));

const timer = setTimeout(() => {
  if (!hasExited) child.kill("SIGKILL");
}, 3000);
const outcome = await exitPromise;
clearTimeout(timer);
console.log("server_exit_code=" + outcome.code);
console.log("server_exit_signal=" + outcome.signal);
console.log("server_stderr_first_lines=");
console.log(stderr.split("\n").slice(0, 5).join("\n"));
rmSync(lab, { recursive: true, force: true });
process.exit(outcome.code === 1 && malformedResponse === "" ? 0 : 1);
