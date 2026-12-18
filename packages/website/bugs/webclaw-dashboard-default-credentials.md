# `webclaw-dashboard-server` 1.6.12 listens on `0.0.0.0:20000` and accepts default `admin:changeme` credentials

`webclaw-dashboard-server@1.6.12` is the latest npm release of the WebClaw dashboard server. With no config file or environment overrides, it binds all interfaces on port `20000`, enables HTTP Basic auth with the documented defaults `AUTH_USER=admin`, `AUTH_PASSWORD=changeme`, and uses the same `changeme` defaults for `VNC_PASSWORD` and `OPENCLAW_GATEWAY_TOKEN`. An unauthenticated network peer that tries the documented default credentials gets admin API access, a session cookie, and plaintext VNC and gateway tokens from `/api/iframe-urls`. The package ships compiled V8 bytecode (`dist/dashboard-server.jsc`), so only the launcher and README are plaintext; no host command execution was proven on a bare install.

## The bug

The published package ships `bin/start.js`, `lib/platform-loader.js`, `dist/dashboard-server.jsc`, and a README. The README documents the defaults and default port (`README.md:7-14,39`):

| Variable | Env | Default |
|---|---|---|
| `AUTH_USER` | `AUTH_USER` | `admin` |
| `AUTH_PASSWORD` | `AUTH_PASSWORD` | `changeme` |
| `VNC_PASSWORD` | `VNC_PASSWORD` | `changeme` |
| `OPENCLAW_GATEWAY_TOKEN` | `OPENCLAW_GATEWAY_TOKEN` | `changeme` |

`bin/start.js:1-5` loads `lib/platform-loader.js`, which requires the compiled `dist/dashboard-server.jsc` through `bytenode` (`lib/platform-loader.js:17,34`). The bytecode contains strings for `0.0.0.0`, `AUTH_PASSWORD`, `changeme`, `/api/config`, `/api/iframe-urls`, `/api/backup/create`, `/api/snapshot/create`, `/api/restart/`, `execFileSync` and `/home/ubuntu/.webclaw/config.json`. Basic auth rejects anonymous and wrong-password requests with 401, but no configuration is generated or default password forced, so `admin:changeme` is accepted on first start.

A fresh install was run under Node `22.22.1` with an isolated empty `HOME` and no `.webclaw/config.json`. `ss` showed `0.0.0.0:20000`. Requests from non-loopback `172.31.2.11` confirmed anonymous and wrong-password 401s, default-credential 200s, session cookie issuance, and secret disclosure:

```console
$ WEBCLAW_DIR=…/verify-webclaw WEBCLAW_NODE=…/node/bin/node node audit/repro/webclaw-default-credentials.mjs
anonymousStatus=401
anonymousBody="Authentication required"
wrongStatus=401
defaultStatus=200
defaultSetCookie="webclaw_session=3481e8ec-9004-4bf9-b2bf-dbe895713e49"
iframeUrls={"vncPassword":"changeme","openclawGatewayToken":"changeme"}
config={"AUTH_USER":"admin","AUTH_PASSWORD":"••••","VNC_PASSWORD":"••••","OPENCLAW_GATEWAY_TOKEN":"••••","GIT_USER_NAME":"","GIT_USER_EMAIL":"","CF_TUNNEL_TOKEN":"","ENABLE_KANBAN":"false","ENABLE_OPENCLAW":"true","ENABLE_CLAUDECODEUI":"false","MODE":"desktop"}
```

Unauthenticated `GET /api/ping` also returned `200 {"ok":true}` as the health probe. The package metadata has no `repository`, `homepage` or `bugs` fields and maintainer `land007`; no upstream source repository or public fix commit was found. OSV returned `{}` for `webclaw-dashboard-server@1.6.12`; npm still reports `latest: 1.6.12` (published 2026-09-09).

CVSS 3.1 is **9.1** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:N`): default admin credentials yield full dashboard/API access, plaintext VNC/OpenClaw secrets, and config/service-control routes. Preconditions: the dashboard is started with unmodified defaults (the documented README default) and port `20000` is reachable. On the bare fresh install, `/opt/backup.sh`, `/opt/snapshot.sh`, supervisor services and WebClaw containers were absent, so host command execution was not proven; if the intended deployment exposes service restart/delete actions, availability impact may also be high (`A:H` gives 9.8). The engine is `22.x` and the bytecode cache is Node-version-specific; the proof used Node `22.22.1`. Refusing to start with default credentials and binding loopback by default removes the exposure.

## The model

A dashboard server with admin configuration and secret access must not start in a remotely reachable state with a known default password. The invariant: secrets are not disclosed to a remote admin session before the default password has been changed.

```ts
let serverStarted = false;
let wildcardBound = false;
let passwordChanged = false;
let defaultCredentialsAccepted = false;
let adminApiAccessed = false;
let secretsDisclosed = false;

export function startServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function bindWildcardInterface(): void {
  if (!serverStarted || wildcardBound) return;
  wildcardBound = true;
}

export function acceptDefaultBasicAuth(): void {
  if (!wildcardBound || defaultCredentialsAccepted) return;
  defaultCredentialsAccepted = true;
}

export function readAdminApi(): void {
  if (!defaultCredentialsAccepted || adminApiAccessed) return;
  adminApiAccessed = true;
}

export function readPlaintextSecrets(): void {
  if (!adminApiAccessed || secretsDisclosed) return;
  secretsDisclosed = true;
}

export function secretDisclosureRequiresPasswordChange(): boolean {
  return !secretsDisclosed || passwordChanged;
}
```

## What TLA-ts found

```text
Error: Invariant secretDisclosureRequiresPasswordChange is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ wildcardBound = FALSE
/\ passwordChanged = FALSE
/\ defaultCredentialsAccepted = FALSE
/\ adminApiAccessed = FALSE
/\ secretsDisclosed = FALSE

State 2: <startServer()>
/\ serverStarted = TRUE
/\ wildcardBound = FALSE
/\ passwordChanged = FALSE
/\ defaultCredentialsAccepted = FALSE
/\ adminApiAccessed = FALSE
/\ secretsDisclosed = FALSE

State 3: <bindWildcardInterface()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ passwordChanged = FALSE
/\ defaultCredentialsAccepted = FALSE
/\ adminApiAccessed = FALSE
/\ secretsDisclosed = FALSE

State 4: <acceptDefaultBasicAuth()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ passwordChanged = FALSE
/\ defaultCredentialsAccepted = TRUE
/\ adminApiAccessed = FALSE
/\ secretsDisclosed = FALSE

State 5: <readAdminApi()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ passwordChanged = FALSE
/\ defaultCredentialsAccepted = TRUE
/\ adminApiAccessed = TRUE
/\ secretsDisclosed = FALSE

State 6: <readPlaintextSecrets()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ passwordChanged = FALSE
/\ defaultCredentialsAccepted = TRUE
/\ adminApiAccessed = TRUE
/\ secretsDisclosed = TRUE
```

## The fix

The server logic is compiled bytecode; the readable launcher can fail closed before loading it when no non-default password is configured:

```diff
--- a/bin/start.js
+++ b/bin/start.js
@@ -1,5 +1,15 @@
 #!/usr/bin/env node
 'use strict';
 const { loadCurrentPlatformPackage } = require('../lib/platform-loader');
+const fs = require('fs');
+const configPath = '/home/ubuntu/.webclaw/config.json';
+let configuredPassword = process.env.AUTH_PASSWORD;
+if (!configuredPassword && fs.existsSync(configPath)) {
+  configuredPassword = JSON.parse(fs.readFileSync(configPath, 'utf8')).AUTH_PASSWORD;
+}
+if (!configuredPassword || configuredPassword === 'changeme') {
+  console.error('Refusing to start with default dashboard credentials; set AUTH_PASSWORD');
+  process.exit(1);
+}
 
 loadCurrentPlatformPackage();
```
