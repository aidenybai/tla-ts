import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";

const image = "gitea/gitea:28.5.0";
const containerName = `tla-verify-gitea-template-${process.pid}`;
const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = Number(process.env.GITEA_TEMPLATE_PORT ?? 33241);
const base = `http://${hostAddress}:${port}`;
const dataDir = mkdtempSync(join(tmpdir(), "gitea-template-repro-"));
const marker = "VERIFY_GITEA_PRIVATE_CODE_MARKER_7e4a2c";

const basic = (username, password) =>
  `Basic ${Buffer.from(`${username}:${password}`).toString("base64")}`;
const adminAuth = basic("admin", "AdminPass123!");

const docker = (args) => {
  const result = spawnSync("docker", args, { encoding: "utf8", timeout: 120000 });
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(" ")} failed: ${result.stderr || result.stdout}`);
  }
  return result.stdout.trim();
};

const createUser = (username, password) => {
  docker([
    "exec",
    "-u",
    "git",
    containerName,
    "gitea",
    "admin",
    "user",
    "create",
    "--username",
    username,
    "--password",
    password,
    "--email",
    `${username}@example.com`,
    "--must-change-password=false",
  ]);
};

const api = async (method, path, token, body) => {
  const response = await fetch(`${base}${path}`, {
    method,
    headers: {
      Authorization: token,
      ...(body === undefined ? {} : { "Content-Type": "application/json" }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, text, json };
};

const login = async (username, password) => {
  const first = await fetch(`${base}/user/login`, { redirect: "manual" });
  const cookies = new Map();
  for (const header of first.headers.getSetCookie()) {
    const pair = header.split(";")[0];
    const index = pair.indexOf("=");
    cookies.set(pair.slice(0, index), pair.slice(index + 1));
  }
  const cookie = () => [...cookies].map(([key, value]) => `${key}=${value}`).join("; ");
  const response = await fetch(`${base}/user/login`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookie(),
    },
    body: new URLSearchParams({ user_name: username, password }),
  });
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(";")[0];
    const index = pair.indexOf("=");
    cookies.set(pair.slice(0, index), pair.slice(index + 1));
  }
  return cookie;
};

const waitUntilReady = async () => {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(`${base}/api/v1/version`);
      if (response.ok) return await response.json();
    } catch {}
    await new Promise((resolveWait) => setTimeout(resolveWait, 500));
  }
  throw new Error("Gitea did not start");
};

const started = spawnSync(
  "docker",
  [
    "run",
    "-d",
    "--name",
    containerName,
    "-p",
    `${hostAddress}:${port}:3000`,
    "-v",
    `${dataDir}:/data`,
    "-e",
    "GITEA__database__DB_TYPE=sqlite3",
    "-e",
    "GITEA__security__INSTALL_LOCK=true",
    "-e",
    `GITEA__server__DOMAIN=${hostAddress}`,
    "-e",
    `GITEA__server__ROOT_URL=${base}/`,
    "-e",
    `GITEA__server__SSH_DOMAIN=${hostAddress}`,
    "-e",
    "GITEA__service__DISABLE_REGISTRATION=true",
    image,
  ],
  { encoding: "utf8", timeout: 120000 },
);
if (started.status !== 0) {
  throw new Error(started.stderr || started.stdout);
}

try {
  const version = await waitUntilReady();
  createUser("admin", "AdminPass123!");
  createUser("bob", "BobPass123!");

  await api("POST", "/api/v1/orgs", adminAuth, {
    username: "acme",
    full_name: "Acme",
    visibility: "public",
  });
  const repo = await api("POST", "/api/v1/orgs/acme/repos", adminAuth, {
    name: "app",
    private: true,
    auto_init: true,
  });
  if (repo.status !== 201) throw new Error(`create repo failed: ${repo.status} ${repo.text}`);
  const secret = `# Secret runbook\n\n${marker}\n\nDo not distribute.\n`;
  const file = await api("POST", "/api/v1/repos/acme/app/contents/secret.md", adminAuth, {
    content: Buffer.from(secret).toString("base64"),
    message: "add secret",
    branch: "main",
  });
  if (file.status !== 201) throw new Error(`add secret failed: ${file.status} ${file.text}`);
  const team = await api("POST", "/api/v1/orgs/acme/teams", adminAuth, {
    name: "issue-triage",
    permission: "none",
    units_map: { "repo.issues": "write" },
  });
  if (team.status !== 201) throw new Error(`create team failed: ${team.status} ${team.text}`);
  const teamId = team.json.id;
  await api("PUT", `/api/v1/teams/${teamId}/members/bob`, adminAuth);
  await api("PUT", `/api/v1/teams/${teamId}/repos/acme/app`, adminAuth);

  const bobAuth = basic("bob", "BobPass123!");
  const contents = await api("GET", "/api/v1/repos/acme/app/contents/secret.md", bobAuth);
  const bobCookie = await login("bob", "BobPass123!");
  const webFile = await fetch(`${base}/acme/app/src/branch/main/secret.md`, {
    headers: { Cookie: bobCookie() },
    redirect: "manual",
  });
  const webFileText = await webFile.text();
  const template = await fetch(`${base}/acme/app/issues/new?template=secret.md`, {
    headers: { Cookie: bobCookie() },
  });
  const templateText = await template.text();
  const markerIndex = templateText.indexOf(marker);
  const markerContext =
    markerIndex === -1 ? "" : templateText.slice(markerIndex - 20, markerIndex + marker.length + 5);

  console.log(`gitea=${version.version} listening=${base}`);
  console.log(`private_repo=acme/app file=secret.md marker=${marker}`);
  console.log(
    `bob_code_api_status=${contents.status} message_includes_denied=${contents.text.includes("specific read permission")}`,
  );
  console.log(`bob_web_file_status=${webFile.status} body=${JSON.stringify(webFileText.trim())}`);
  console.log(`bob_issue_template_status=${template.status}`);
  console.log(`bob_issue_template_contains_marker=${markerIndex !== -1}`);
  if (markerIndex !== -1) {
    console.log(`marker_context=${JSON.stringify(markerContext.replace(/\s+/g, " ").trim())}`);
  }
} finally {
  spawnSync("docker", ["exec", "-u", "root", containerName, "chmod", "-R", "a+rwX", "/data"], {
    encoding: "utf8",
    timeout: 60000,
  });
  spawnSync("docker", ["rm", "-f", containerName], { encoding: "utf8", timeout: 60000 });
  rmSync(dataDir, { recursive: true, force: true });
}
