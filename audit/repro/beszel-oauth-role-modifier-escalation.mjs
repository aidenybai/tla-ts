import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { spawnSync } from "node:child_process";
import { connect } from "node:net";

const IP = "172.31.2.11";
const HUB_PORT = 39531;
const OIDC_PORT = 39532;
const HUB = `http://${IP}:${HUB_PORT}`;
const OIDC_PUBLIC = `http://${IP}:${OIDC_PORT}`;
const OIDC_INTERNAL = `http://host.docker.internal:${OIDC_PORT}`;
const HUB_REDIRECT = `${HUB}/api/oauth2-redirect`;
const HUB_CONTAINER = "repro-beszel-hub";
const NETWORK = "repro-beszel-net";
const SUPERUSER_EMAIL = "bootstrap@lab.test";
const SUPERUSER_PASSWORD = "LabPassword12345!";
const OWNER_EMAIL = "owner@lab.test";
const AGENT_TOKEN = "agent-secret-token-1234567890";

const subjects = {
  control: {
    sub: "control-user",
    email: "control@lab.test",
    email_verified: true,
    name: "Control User",
    preferred_username: "control",
  },
  direct: {
    sub: "direct-user",
    email: "direct@lab.test",
    email_verified: true,
    name: "Direct Role User",
    preferred_username: "direct",
  },
  modifier: {
    sub: "modifier-user",
    email: "modifier@lab.test",
    email_verified: true,
    name: "Modifier Role User",
    preferred_username: "modifier",
  },
};

const codes = new Map();

const runDocker = (...args) => {
  const result = spawnSync("docker", args, { encoding: "utf8" });
  if (result.status !== 0) {
    throw new Error(`docker ${args.join(" ")} failed: ${result.stderr.trim()}`);
  }
  return result.stdout.trim();
};

const runDockerQuiet = (...args) => spawnSync("docker", args, { encoding: "utf8" });

const isPortClosed = (port) =>
  new Promise((resolve) => {
    const socket = connect({ host: IP, port });
    const done = (closed) => {
      socket.destroy();
      resolve(closed);
    };
    socket.setTimeout(500, () => done(true));
    socket.once("connect", () => done(false));
    socket.once("error", () => done(true));
  });

const cleanup = () => {
  runDockerQuiet("rm", "-f", HUB_CONTAINER);
  runDockerQuiet("network", "rm", NETWORK);
};

const readBody = (request) =>
  new Promise((resolve) => {
    let body = "";
    request.on("data", (chunk) => {
      body += chunk;
    });
    request.on("end", () => resolve(body));
  });

const sendJson = (response, status, payload) => {
  const body = JSON.stringify(payload);
  response.writeHead(status, {
    "Content-Type": "application/json",
    "Content-Length": Buffer.byteLength(body),
  });
  response.end(body);
};

const oidcServer = createServer(async (request, response) => {
  const url = new URL(request.url, OIDC_PUBLIC);
  if (request.method === "GET" && url.pathname === "/default/authorize") {
    const state = url.searchParams.get("state") ?? "";
    const body = `<!doctype html><form method="post"><input name="username"><input type="hidden" name="state" value="${state}"><button>Login</button></form>`;
    response.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Content-Length": Buffer.byteLength(body),
    });
    response.end(body);
    return;
  }
  if (request.method === "POST" && url.pathname === "/default/authorize") {
    const form = new URLSearchParams(await readBody(request));
    const subject = form.get("username") ?? "";
    if (!(subject in subjects)) {
      sendJson(response, 400, { error: "unknown_subject" });
      return;
    }
    const code = `code-${subject}-${randomBytes(12).toString("base64url")}`;
    codes.set(code, subject);
    const redirect = new URL(url.searchParams.get("redirect_uri") ?? HUB_REDIRECT);
    redirect.searchParams.set("code", code);
    redirect.searchParams.set("state", url.searchParams.get("state") ?? "");
    response.writeHead(302, { Location: redirect.toString(), "Content-Length": "0" });
    response.end();
    return;
  }
  if (request.method === "POST" && url.pathname === "/default/token") {
    const form = new URLSearchParams(await readBody(request));
    const code = form.get("code") ?? "";
    const subject = codes.get(code);
    if (!subject) {
      sendJson(response, 400, { error: "invalid_grant" });
      return;
    }
    sendJson(response, 200, {
      access_token: `access-${subject}`,
      token_type: "Bearer",
      expires_in: 3600,
    });
    return;
  }
  if (request.method === "GET" && url.pathname === "/default/userinfo") {
    const authorization = request.headers.authorization ?? "";
    const subject = authorization.startsWith("Bearer access-")
      ? authorization.slice("Bearer access-".length)
      : "";
    if (!(subject in subjects)) {
      sendJson(response, 401, { error: "invalid_token" });
      return;
    }
    sendJson(response, 200, subjects[subject]);
    return;
  }
  sendJson(response, 404, { error: "not_found" });
});

const requestJson = async (url, options = {}) => {
  const response = await fetch(url, options);
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {}
  return { status: response.status, text, data, headers: response.headers };
};

const pkcePair = () => {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  return { verifier, challenge };
};

const getAuthorizationCode = async (subject) => {
  const { verifier, challenge } = pkcePair();
  const authorize = new URL(`${OIDC_PUBLIC}/default/authorize`);
  authorize.searchParams.set("client_id", "beszel-lab");
  authorize.searchParams.set("response_type", "code");
  authorize.searchParams.set("scope", "openid email profile");
  authorize.searchParams.set("redirect_uri", HUB_REDIRECT);
  authorize.searchParams.set("code_challenge", challenge);
  authorize.searchParams.set("code_challenge_method", "S256");
  authorize.searchParams.set("state", `state-${subject}`);
  const page = await fetch(authorize);
  if (page.status !== 200) {
    throw new Error(`authorize GET returned ${page.status}`);
  }
  const login = await fetch(authorize, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: subject }),
    redirect: "manual",
  });
  if (login.status !== 302) {
    throw new Error(`authorize POST returned ${login.status}`);
  }
  const location = new URL(login.headers.get("location") ?? "");
  const code = location.searchParams.get("code");
  if (!code) {
    throw new Error(`missing code in redirect ${location}`);
  }
  return { code, verifier };
};

const signup = async (subject, createData) => {
  const { code, verifier } = await getAuthorizationCode(subject);
  const result = await requestJson(`${HUB}/api/collections/users/auth-with-oauth2`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: "oidc",
      code,
      codeVerifier: verifier,
      redirectURL: HUB_REDIRECT,
      createData,
    }),
  });
  const record = result.data?.record ?? {};
  console.log(
    `  subject=${subject.padEnd(8)} createData=${JSON.stringify(createData).padEnd(24)} HTTP=${result.status} recorded_role='${record.role}' email=${record.email}`,
  );
  if (result.status !== 200) {
    throw new Error(`signup ${subject} failed: ${result.text}`);
  }
  return { status: result.status, role: record.role, token: result.data.token };
};

const main = async () => {
  cleanup();
  if (!(await isPortClosed(HUB_PORT)) || !(await isPortClosed(OIDC_PORT))) {
    throw new Error("target port already open");
  }
  const imageInspect = runDocker(
    "image",
    "inspect",
    "henrygd/beszel:0.21.2",
    "--format",
    '{{.Id}} {{json .RepoDigests}} {{.Created}} {{index .Config.Labels "org.opencontainers.image.revision"}}',
  );
  console.log(`Image inspect: ${imageInspect}`);

  await new Promise((resolve) => oidcServer.listen(OIDC_PORT, "0.0.0.0", resolve));
  console.log(`Mock OIDC provider on ${OIDC_PUBLIC} (container view ${OIDC_INTERNAL})`);

  try {
    runDocker("network", "create", NETWORK);
    runDocker(
      "run",
      "-d",
      "--name",
      HUB_CONTAINER,
      "--network",
      NETWORK,
      "--add-host",
      "host.docker.internal:host-gateway",
      "-p",
      `${IP}:${HUB_PORT}:8090`,
      "-e",
      `APP_URL=${HUB}`,
      "-e",
      "USER_CREATION=true",
      "-e",
      `USER_EMAIL=${SUPERUSER_EMAIL}`,
      "-e",
      `USER_PASSWORD=${SUPERUSER_PASSWORD}`,
      "henrygd/beszel:0.21.2",
    );

    const deadline = Date.now() + 30000;
    for (;;) {
      try {
        const health = await requestJson(`${HUB}/api/health`);
        if (health.status === 200) {
          console.log(`Hub health: ${health.text}`);
          break;
        }
      } catch {}
      if (Date.now() > deadline) {
        throw new Error(`hub not ready: ${runDockerQuiet("logs", HUB_CONTAINER).stderr}`);
      }
      await new Promise((resolve) => setTimeout(resolve, 250));
    }

    const auth = await requestJson(`${HUB}/api/collections/_superusers/auth-with-password`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ identity: SUPERUSER_EMAIL, password: SUPERUSER_PASSWORD }),
    });
    if (auth.status !== 200) {
      throw new Error(`superuser auth failed: ${auth.text}`);
    }
    const superuserToken = auth.data.token;
    console.log("Superuser bootstrap login: HTTP=200");

    const owner = await requestJson(`${HUB}/api/collections/users/records`, {
      method: "POST",
      headers: { Authorization: superuserToken, "Content-Type": "application/json" },
      body: JSON.stringify({
        email: OWNER_EMAIL,
        password: SUPERUSER_PASSWORD,
        passwordConfirm: SUPERUSER_PASSWORD,
        verified: true,
      }),
    });
    if (owner.status !== 200) {
      throw new Error(`owner create failed: ${owner.text}`);
    }
    const ownerId = owner.data.id;
    console.log(`Seeded regular owner ${OWNER_EMAIL} (${ownerId})`);

    const system = await requestJson(`${HUB}/api/collections/systems/records`, {
      method: "POST",
      headers: { Authorization: superuserToken, "Content-Type": "application/json" },
      body: JSON.stringify({
        name: "prod-db",
        host: "10.0.0.5",
        port: "45876",
        users: [ownerId],
      }),
    });
    if (system.status !== 200) {
      throw new Error(`system create failed: ${system.text}`);
    }
    const fingerprint = await requestJson(`${HUB}/api/collections/fingerprints/records`, {
      method: "POST",
      headers: { Authorization: superuserToken, "Content-Type": "application/json" },
      body: JSON.stringify({ system: system.data.id, token: AGENT_TOKEN }),
    });
    if (fingerprint.status !== 200) {
      throw new Error(`fingerprint create failed: ${fingerprint.text}`);
    }
    console.log(`Seeded system ${system.data.id} with agent token ${AGENT_TOKEN}`);

    const patch = await requestJson(`${HUB}/api/collections/users`, {
      method: "PATCH",
      headers: { Authorization: superuserToken, "Content-Type": "application/json" },
      body: JSON.stringify({
        oauth2: {
          enabled: true,
          mappedFields: {
            id: "",
            name: "name",
            username: "preferred_username",
            email: "email",
          },
          providers: [
            {
              name: "oidc",
              clientId: "beszel-lab",
              clientSecret: "beszel-lab-secret",
              authURL: `${OIDC_PUBLIC}/default/authorize`,
              tokenURL: `${OIDC_INTERNAL}/default/token`,
              userInfoURL: `${OIDC_INTERNAL}/default/userinfo`,
            },
          ],
        },
      }),
    });
    console.log(`PATCH /api/collections/users oauth2 provider: ${patch.status}`);
    if (patch.status !== 200) {
      throw new Error(`provider PATCH failed: ${patch.text}`);
    }

    const methods = await requestJson(`${HUB}/api/collections/users/auth-methods`);
    const providerNames = (methods.data?.oauth2?.providers ?? []).map((provider) => provider.name);
    console.log(`OAuth2 providers advertised: ${JSON.stringify(providerNames)}`);
    if (!providerNames.includes("oidc")) {
      throw new Error("oidc provider missing");
    }

    console.log("OAuth self-registration tests:");
    const results = {
      control: await signup("control", {}),
      direct: await signup("direct", { role: "admin" }),
      modifier: await signup("modifier", { "role+": "admin" }),
    };

    const users = await requestJson(`${HUB}/api/collections/users/records?perPage=50`, {
      headers: { Authorization: superuserToken },
    });
    console.log("Stored users (superuser read):");
    for (const user of users.data?.items ?? []) {
      if ((user.email ?? "").endsWith("@lab.test")) {
        console.log(`  id=${user.id} email=${user.email} role='${user.role}'`);
      }
    }

    console.log("Admin-only endpoint checks:");
    let configContainsToken = false;
    let configContainsOwner = false;
    for (const subject of ["control", "direct", "modifier"]) {
      const response = await requestJson(`${HUB}/api/beszel/config-yaml`, {
        headers: { Authorization: results[subject].token },
      });
      console.log(
        `  subject=${subject.padEnd(8)} GET /api/beszel/config-yaml -> HTTP=${response.status} body='${response.text.replaceAll("\n", "\\n").slice(0, 120)}'`,
      );
      if (response.status === 200) {
        const config = response.data?.config ?? "";
        configContainsToken = config.includes(AGENT_TOKEN);
        configContainsOwner = config.includes(OWNER_EMAIL);
        console.log(
          `    config_yaml_contains_agent_token=${configContainsToken} contains_owner_email=${configContainsOwner}`,
        );
      }
    }

    if (
      results.control.role !== "user" ||
      results.direct.role !== "user" ||
      results.modifier.role !== "admin" ||
      !configContainsToken ||
      !configContainsOwner
    ) {
      throw new Error("expected differential result not observed");
    }
    console.log(
      "RESULT: role+ modifier created admin; direct role=admin blocked; admin config leaked agent token and owner email",
    );
  } finally {
    await new Promise((resolve) => oidcServer.close(resolve));
    oidcServer.closeAllConnections();
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 300));
  }
  const hubClosed = await isPortClosed(HUB_PORT);
  const oidcClosed = await isPortClosed(OIDC_PORT);
  console.log(
    `Cleanup: hub container and network removed; ports ${HUB_PORT}/${OIDC_PORT} closed=${hubClosed && oidcClosed}`,
  );
};

main().catch((error) => {
  console.error(error.stack || error.message);
  cleanup();
  process.exitCode = 1;
});
