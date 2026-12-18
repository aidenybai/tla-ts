# DbGate 7.4.0 Docker image runs anonymous by default and reaches root RCE through DuckDB SQL and plugin loading

The official `dbgate/dbgate:7.4.0` Docker image starts with no environment configuration, exposes port 3000, and selects the built-in anonymous auth provider (`none`). Any network client can log in without credentials, save a DuckDB connection definition, and run arbitrary DuckDB SQL through `/database-connections/query-data`. DuckDB can read files (`read_text`), overwrite a bundled plugin backend (`COPY ... TO`), and the public `/plugins/command` endpoint then `require()`s that overwritten backend, executing OS commands as `root` inside the container.

## The bug

`detectEnvAuthProviderCore` falls back to `'none'` when no auth environment variables are set (`packages/api/src/auth/authProvider.js:305-322`), and `createEnvAuthProvider` maps `'none'` to `AnonymousAuthProvider` (`authProvider.js:332-345`). `AnonymousAuthProvider.login()` signs a JWT with `amoid: 'none'` without checking credentials (`authProvider.js:89-100`), and `/auth/login` is public (`packages/api/src/controllers/auth.js:197-199,254-258`). When `PERMISSIONS` is unset, `hasPermission` allows every action (`packages/api/src/utility/hasPermission.js:17-21`), so the client-supplied connection definition is accepted by `/connections/save` (`packages/api/src/controllers/connections.js:241-246,449-455`).

`/database-connections/query-data` passes the attacker's SQL to the connection subprocess (`packages/api/src/controllers/databaseConnections.js:336-352`, `packages/api/src/proc/databaseConnectionProcess.js:262-267`). The bundled DuckDB driver calls `DuckDBInstance.create(databaseFile)` and `runAndReadAll(sql)` without a SQL sandbox (`plugins/dbgate-plugin-duckdb/src/backend/driver.js:45-60`). DuckDB SQL can therefore write to the packaged plugin backend path (`packages/api/src/utility/directories.js:113-123`), which `/plugins/command` loads with `__non_webpack_require__(modulePath)` (`packages/api/src/controllers/plugins.js:182-211`, `packages/api/src/shell/requirePlugin.js:22-57`):

```js
const modulePath = getPluginBackendPath(packageName);
pluginModule = __non_webpack_require__(modulePath);
```

The Docker image is built from `node:22-slim`, has no `USER` directive, runs `node bundle.js --listen-api` (`docker/Dockerfile:1-24`, `docker/entrypoint.sh:11`), and bundles `dbgate-plugin-duckdb` plus other plugin backends under `/home/dbgate-docker/plugins`.

A fresh container from the official image (`sha256:f418a3d654a1de7ec62a46f35d3ac0926c6e175a4c2193620fa1e3819ef25668`) was started without environment variables on non-loopback `172.31.2.11:18082`. Before the overwrite, an authenticated `/plugins/command` call for an unmodified plugin returned `500 Unknown plugin command: x` and the proof file was absent. After saving a DuckDB connection, reading `/etc/passwd`, overwriting `dbgate-plugin-excel/dist/backend.js`, and calling `/plugins/command` again, the endpoint returned `"ok"` and the proof file contained root `id`:

```console
$ node audit/repro/dbgate-default-anonymous-duckdb-rce.mjs
image=dbgate/dbgate:7.4.0 id=sha256:f418a3d654a1de7ec62a46f35d3ac0926c6e175a4c2193620fa1e3819ef25668
container=tla-verify-dbgate-731257 listener=http://172.31.2.11:18082
providersStatus=200 body={"providers":[{"amoid":"none","workflowType":"anonymous","name":"Anonymous"}],"default":"none"}
loginStatus=200 body={"accessToken":"eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.…"}
cleanTriggerStatus=500 body={"apiErrorMessage":"DBGM-00000 Unknown plugin command: x"}
proofBeforeExploit=ABSENT
saveConnectionStatus=200 body={"engine":"duckdb@dbgate-plugin-duckdb","databaseFile":"/root/.dbgate/files/repro.duckdb","singleDatabase":true,"defaultDatabase":"repro.duckdb","_id":"fcb47322-9c6b-40be-a747-1f17639454ff"}
readPasswdStatus=200 body={"msgtype":"response","rows":[{"content":"root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbin/nologin\nbin:x:2:2:bin:/bin:/usr/sbin/nologin\nsys"}],"columns":[{"columnName":"content","dataType":"VARCHAR"}]}
writePluginStatus=200 body={"msgtype":"response","rows":[{"Count":1}],"columns":[{"columnName":"Count","dataType":"BIGINT"}]}
exploitTriggerStatus=200 body="ok"
proofStatus=200 body={"msgtype":"response","rows":[{"content":"uid=0(root) gid=0(root) groups=0(root)\n"}],"columns":[{"columnName":"content","dataType":"VARCHAR"}]}
containerId=uid=0(root) gid=0(root) groups=0(root)
```

GitHub tags and releases list `v7.4.0` as latest (published 2026-12-17); the vulnerable `master` files match the tag byte for byte. OSV queries for version `7.4.0` of `dbgate`, `dbgate-api`, `dbgate-serve`, `dbgate-web`, and the bundled plugins returned `{}`. Older DbGate advisories cover different endpoints and root causes (runner `functionName` injection, zip-slip, reader path traversal, and missing connection permission checks fixed before `7.4.0`); none covers this DuckDB query plus plugin-backend overwrite chain.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`): unauthenticated network clients obtain root code execution inside the container. It is not claimed as 10.0 because the command runs as the container's own root user (no host escape was tested) and because the Docker image's default `none` auth provider is intentional anonymous mode; deployments that configure `AUTH_PROVIDER`, `STORAGE_DATABASE`, OAuth, AD, or `PERMISSIONS` are mitigated or require authentication (`PR:L`). The DuckDB plugin bundled in the Docker image is required; `dbgate-serve@7.4.0` on npm does not pull it by default. At least one lazily loaded plugin backend must not yet be cached in the API process; on a warm cache another bundled plugin can be targeted.

## The model

A fresh default DbGate Docker deployment must not allow an unauthenticated client to execute code as root. The invariant: anonymous access requires an explicit opt-in.

```ts
let serverStarted = false;
let anonymousAuthExplicitlyConfigured = false;
let anonymousSession = false;
let pluginOverwritten = false;
let codeExecutedAsRoot = false;

export function startDefaultContainer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function configureAuthExplicitly(): void {
  if (!serverStarted || anonymousAuthExplicitlyConfigured) return;
  anonymousAuthExplicitlyConfigured = true;
}

export function loginAnonymous(): void {
  if (!serverStarted || anonymousSession) return;
  anonymousSession = true;
}

export function overwritePluginBackend(): void {
  if (!anonymousSession || pluginOverwritten) return;
  pluginOverwritten = true;
}

export function requireOverwrittenPlugin(): void {
  if (!pluginOverwritten || codeExecutedAsRoot) return;
  codeExecutedAsRoot = true;
}

export function anonymousCodeExecutionRequiresExplicitOptIn(): boolean {
  return !codeExecutedAsRoot || anonymousAuthExplicitlyConfigured;
}
```

## What TLA-ts found

```text
Error: Invariant anonymousCodeExecutionRequiresExplicitOptIn is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ anonymousAuthExplicitlyConfigured = FALSE
/\ anonymousSession = FALSE
/\ pluginOverwritten = FALSE
/\ codeExecutedAsRoot = FALSE

State 2: <startDefaultContainer()>
/\ serverStarted = TRUE
/\ anonymousAuthExplicitlyConfigured = FALSE
/\ anonymousSession = FALSE
/\ pluginOverwritten = FALSE
/\ codeExecutedAsRoot = FALSE

State 3: <loginAnonymous()>
/\ serverStarted = TRUE
/\ anonymousAuthExplicitlyConfigured = FALSE
/\ anonymousSession = TRUE
/\ pluginOverwritten = FALSE
/\ codeExecutedAsRoot = FALSE

State 4: <overwritePluginBackend()>
/\ serverStarted = TRUE
/\ anonymousAuthExplicitlyConfigured = FALSE
/\ anonymousSession = TRUE
/\ pluginOverwritten = TRUE
/\ codeExecutedAsRoot = FALSE

State 5: <requireOverwrittenPlugin()>
/\ serverStarted = TRUE
/\ anonymousAuthExplicitlyConfigured = FALSE
/\ anonymousSession = TRUE
/\ pluginOverwritten = TRUE
/\ codeExecutedAsRoot = TRUE
```

## The fix

Fail closed when no auth provider or login environment is configured instead of issuing anonymous tokens:

```diff
--- a/packages/api/src/auth/authProvider.js
+++ b/packages/api/src/auth/authProvider.js
@@ -318,5 +318,5 @@
   if (hasEnvLogins()) {
     return 'logins';
   }
-  return 'none';
+  return 'denyall';
 }
```
