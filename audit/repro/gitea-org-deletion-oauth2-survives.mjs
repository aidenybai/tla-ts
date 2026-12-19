import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { networkInterfaces, tmpdir } from "node:os";
import { join } from "node:path";

const image = "gitea/gitea:28.5.0";
const containerName = `tla-verify-gitea-oauth-${process.pid}`;
const hostAddress =
  Object.values(networkInterfaces())
    .flat()
    .find((entry) => entry && entry.family === "IPv4" && !entry.internal)?.address ?? "127.0.0.1";
const port = Number(process.env.GITEA_OAUTH_PORT ?? 33242);
const base = `http://${hostAddress}:${port}`;
const dataDir = mkdtempSync(join(tmpdir(), "gitea-oauth-repro-"));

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
  return { status: response.status, text };
};

const login = async (username, password) => {
  const cookies = new Map();
  const first = await fetch(`${base}/user/login`, { redirect: "manual" });
  for (const header of first.headers.getSetCookie()) {
    const pair = header.split(";")[0];
    const index = pair.indexOf("=");
    cookies.set(pair.slice(0, index), pair.slice(index + 1));
  }
  const cookieHeader = () => [...cookies].map(([key, value]) => `${key}=${value}`).join("; ");
  const response = await fetch(`${base}/user/login`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: cookieHeader(),
    },
    body: new URLSearchParams({ user_name: username, password }),
  });
  for (const header of response.headers.getSetCookie()) {
    const pair = header.split(";")[0];
    const index = pair.indexOf("=");
    cookies.set(pair.slice(0, index), pair.slice(index + 1));
  }
  return cookieHeader;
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
  createUser("alice", "AlicePass123!");

  const org = await api("POST", "/api/v1/orgs", adminAuth, {
    username: "defunctorg",
    full_name: "Defunct Org",
    visibility: "public",
  });
  if (org.status !== 201) throw new Error(`create org failed: ${org.status} ${org.text}`);

  const adminCookie = await login("admin", "AdminPass123!");
  const createApp = await fetch(`${base}/org/defunctorg/settings/applications/oauth2`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: adminCookie(),
    },
    body: new URLSearchParams({
      application_name: "verify-org-app",
      redirect_uris: "http://localhost:9999/cb",
      confidential_client: "on",
      skip_secondary_authorization: "on",
    }),
  });
  const createAppHtml = await createApp.text();
  if (createApp.status !== 200) {
    throw new Error(`create app failed: ${createApp.status}`);
  }
  const clientId = /id="client-id"[^>]*value="([^"]+)"/.exec(createAppHtml)?.[1];
  const clientSecret = /id="client-secret"[^>]*value="([^"]+)"/.exec(createAppHtml)?.[1];
  if (!clientId || !clientSecret) throw new Error("could not read OAuth customer credentials");

  const aliceCookie = await login("alice", "AlicePass123!");
  const authorizeUrl =
    `${base}/login/oauth/authorize?client_id=${encodeURIComponent(clientId)}` +
    `&redirect_uri=${encodeURIComponent("http://localhost:9999/cb")}` +
    "&response_type=code&state=xyz";
  const authorizePage = await fetch(authorizeUrl, {
    headers: { Cookie: aliceCookie() },
  });
  const authorizeHtml = await authorizePage.text();
  if (authorizePage.status !== 200) {
    throw new Error(`authorize page failed: ${authorizePage.status}`);
  }
  const grant = await fetch(`${base}/login/oauth/grant`, {
    method: "POST",
    redirect: "manual",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Cookie: aliceCookie(),
    },
    body: new URLSearchParams({
      client_id: clientId,
      state: "xyz",
      scope: "",
      nonce: "",
      redirect_uri: "http://localhost:9999/cb",
      granted: "true",
    }),
  });
  const location = grant.headers.get("location") ?? "";
  const code = /[?&]code=([^&]+)/.exec(location)?.[1];
  if (!code) throw new Error(`no authorization code in ${location}`);

  const tokenResponse = await fetch(`${base}/login/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      code,
      redirect_uri: "http://localhost:9999/cb",
      grant_type: "authorization_code",
    }),
  });
  const token = await tokenResponse.json();
  if (tokenResponse.status !== 200 || !token.access_token || !token.refresh_token) {
    throw new Error(`token exchange failed: ${tokenResponse.status} ${JSON.stringify(token)}`);
  }

  const beforeDelete = await api("GET", "/api/v1/user", `token ${token.access_token}`);
  const beforeLogin = JSON.parse(beforeDelete.text).login;

  const deleted = await api("DELETE", "/api/v1/orgs/defunctorg", adminAuth);
  const lookup = await api("GET", "/api/v1/orgs/defunctorg", adminAuth);
  const afterDelete = await api("GET", "/api/v1/user", `token ${token.access_token}`);
  const afterLogin = afterDelete.status === 200 ? JSON.parse(afterDelete.text).login : null;

  const refreshed = await fetch(`${base}/login/oauth/access_token`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: token.refresh_token,
      grant_type: "refresh_token",
    }),
  });
  const refreshedToken = await refreshed.json();

  console.log(`gitea=${version.version} listening=${base}`);
  console.log(`org=defunctorg oauth_app=verify-org-app client_id=${clientId}`);
  console.log(`authorized_user=${beforeLogin} token_before_delete_status=${beforeDelete.status}`);
  console.log(
    `delete_org_status=${deleted.status} org_lookup_after_delete_status=${lookup.status}`,
  );
  console.log(`access_token_after_delete_status=${afterDelete.status} user_login=${afterLogin}`);
  console.log(
    `refresh_after_delete_status=${refreshed.status} issued_new_access_token=${Boolean(refreshedToken.access_token)} issued_new_refresh_token=${Boolean(refreshedToken.refresh_token)}`,
  );
} finally {
  spawnSync("docker", ["exec", "-u", "root", containerName, "chmod", "-R", "a+rwX", "/data"], {
    encoding: "utf8",
    timeout: 60000,
  });
  spawnSync("docker", ["rm", "-f", containerName], { encoding: "utf8", timeout: 60000 });
  rmSync(dataDir, { recursive: true, force: true });
}
