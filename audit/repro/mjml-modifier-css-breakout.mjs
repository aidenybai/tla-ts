import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { request } from "node:http";
import { networkInterfaces, tmpdir } from "node:os";
import { join, resolve } from "node:path";

const nodeModulesDir = process.env.MJML_NODE_MODULES;
const packageJsonPath = nodeModulesDir ? join(nodeModulesDir, "mjml/package.json") : "";
if (!packageJsonPath || !existsSync(packageJsonPath)) {
  console.error("Set MJML_NODE_MODULES to a node_modules containing mjml@6.0.0-alpha.1");
  process.exit(1);
}
const installedVersion = JSON.parse(readFileSync(packageJsonPath, "utf8")).version;
if (installedVersion !== "6.0.0-alpha.1") {
  console.error(`Expected mjml@6.0.0-alpha.1, found ${installedVersion}`);
  process.exit(1);
}

const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = Number(process.env.MJML_PORT ?? 33232);
const base = `http://${hostAddress}:${port}`;
const lab = mkdtempSync(join(tmpdir(), "mjml-modifier-repro-"));
symlinkSync(resolve(nodeModulesDir), join(lab, "node_modules"), "dir");

writeFileSync(
  join(lab, "server.mjs"),
  `import http from "node:http";
import mjml2html from "mjml";

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://localhost");
  const darkColor = String(url.searchParams.get("dark") ?? "#222222");
  const input = \`<mjml support-dark-mode="true"><mj-body><mj-section background-color="#eeeeee" background-color--dark="\${darkColor}"><mj-column><mj-text>hello</mj-text></mj-column></mj-section></mj-body></mjml>\`;
  try {
    const result = await mjml2html(input, {});
    res.writeHead(200, { "Content-Type": "text/html" });
    res.end(result.html);
  } catch (error) {
    res.writeHead(500, { "Content-Type": "text/plain" });
    res.end(String(error));
  }
});
server.listen(Number(process.env.PORT), process.env.BIND_HOST, () => {
  console.log("READY " + process.env.PUBLIC_BASE);
});
`,
);

const child = spawn(process.execPath, [join(lab, "server.mjs")], {
  cwd: lab,
  env: {
    ...process.env,
    NODE_ENV: "production",
    PORT: String(port),
    BIND_HOST: hostAddress,
    PUBLIC_BASE: base,
  },
  stdio: ["ignore", "pipe", "pipe"],
});
let serverOutput = "";
child.stdout.on("data", (chunk) => {
  serverOutput += chunk;
});
child.stderr.on("data", (chunk) => {
  serverOutput += chunk;
});

const get = (path) =>
  new Promise((resolveRequest, rejectRequest) => {
    const req = request({ host: hostAddress, port, path, method: "GET" }, (response) => {
      let body = "";
      response.on("data", (chunk) => {
        body += chunk;
      });
      response.on("end", () => {
        resolveRequest({ status: response.statusCode, body });
      });
    });
    req.on("error", rejectRequest);
    req.end();
  });

const declaration = (html) => /^[^\n]*\.mj-dark-1[^\n]*$/m.exec(html)?.[0] ?? "";

try {
  const deadline = Date.now() + 15000;
  while (Date.now() < deadline && !serverOutput.includes("READY ")) {
    if (child.exitCode !== null) break;
    await new Promise((resolveWait) => setTimeout(resolveWait, 100));
  }
  if (!serverOutput.includes("READY ")) throw new Error(`Server did not start: ${serverOutput}`);
  console.log(`mjml=${installedVersion} listening=${base}`);
  console.log("validation=default options (validationLevel soft)");

  const cases = [
    ["baseline", "#222222"],
    ["css injection", "red; color: blue"],
    ["html breakout", "red</style><b id=mjml-injected>MJML_INJECTED_MARKER</b><style>"],
    [
      "script breakout",
      "red</style><script>document.documentElement.dataset.mjmlXss='MJML_XSS_MARKER'</script><style>",
    ],
  ];
  for (const [name, value] of cases) {
    const path = `/render?dark=${encodeURIComponent(value)}`;
    const response = await get(path);
    console.log(`case=${name}`);
    console.log(`request=GET ${path}`);
    console.log(`status=${response.status}`);
    console.log(`styleLine=${JSON.stringify(declaration(response.body))}`);
    console.log(`valueInterpolatedRaw=${declaration(response.body).includes(value)}`);
  }
} finally {
  child.kill("SIGTERM");
  await new Promise((resolveExit) => {
    const timer = setTimeout(() => {
      child.kill("SIGKILL");
      resolveExit();
    }, 3000);
    child.once("exit", () => {
      clearTimeout(timer);
      resolveExit();
    });
  });
  rmSync(lab, { recursive: true, force: true });
}
