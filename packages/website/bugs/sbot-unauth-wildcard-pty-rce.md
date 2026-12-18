# `@qingfeng346/sbot` 0.3.0 exposes an unauthenticated wildcard admin API and PTY WebSocket that execute shell commands

`@qingfeng346/sbot@0.3.0` is the latest npm release of a self-hosted AI agent server. Its default CLI entrypoint starts an Express server on port `5500` with no host argument (`server.listen(port)`), so it binds all interfaces, and it installs no authentication middleware. The `/ws/pty` WebSocket accepts unauthenticated connections and spawns a client-selected shell; the `/api/fs/entry` routes allow arbitrary file creation, reading and deletion outside any workspace. A remote client that can reach port `5500` can run commands as the sbot process user and read or overwrite files with that user's permissions. Upstream `main` is 23 commits ahead of `0.3.0` and adds an optional `SBOT_HTTP_HOST` bind override, but still has no authentication; no fixed release is published.

## The bug

`dist/Server/HttpServer.js` registers JSON parsing and permissive CORS, mounts all route modules, attaches the WebSocket services, and listens on every interface without auth middleware (`HttpServer.js:91-145`):

```js
const app = (0, express_1.default)();
app.use(express_1.default.json());
// CORS
app.all(/(.*)/, (_req, res, next) => {
    res.header('Access-Control-Allow-Origin', '*');
    ...
    next();
});
...
system_1.systemRoutes.register(app, ctx);
filesystem_1.filesystemRoutes.register(app, ctx);
...
const server = this.server = http_1.default.createServer(app);
WebService_1.webService.attach(server, uploadDir, outgoingDir);
PtyService_1.ptyService.attach(server);
...
server.listen(port, () => {
    logger.info(`HTTP server started, admin UI available at: http://127.0.0.1:${port}`);
});
```

The `api()` wrapper only formats results and errors (`dist/utils.js:90-105`); it never checks credentials. The shell and filesystem routes then trust request input directly:

- `dist/Channel/web/PtyService.js:133-157` attaches `WebSocketServer({ noServer: true })` and accepts every `/ws/pty` upgrade with no token, cookie or origin check. `handleConnection` reads the `open` message's `shell`, `cwd`, `env` and dimensions (`PtyService.js:240-257`) and spawns a worker (`PtyService.js:266-271`). The worker spawns the requested shell through `node-pty` and forwards input frames.
- `dist/Server/FsApi.js:46-50` resolves client paths with `path.resolve` and no workspace root; `createFile` writes any path (`FsApi.js:97-103`), and `dist/Server/routes/filesystem.js:41-85` exposes create, read and raw download routes without auth.

A fresh npm install was started with `-p 5501` (port override; the default is `5500` from `@sbot/shared/settings.js:4` and `dist/Core/Config.js:382-383`) under an isolated `HOME`. `/proc/net/tcp6` showed a wildcard listener. Unauthenticated requests from non-loopback `172.31.2.11` read `/etc/hostname`, created a marker file, and ran shell commands over `/ws/pty`:

```console
$ SBOT_DIR=…/verify-sbot node audit/repro/sbot-unauth-pty-rce.mjs
listeners=[{"table":"/proc/net/tcp6","localAddress":"00000000000000000000000000000000"}]
aboutVersion=0.3.0
hostnameStatus=200
hostnameBody="personal-sf"
createStatus=200
createBody={"success":true,"data":{"path":"/tmp/sbot-http-938056.txt","size":17}}
httpMarkerExists=true
ptyControl={"type":"ready","shell":"/bin/bash","cwd":"/tmp/sbot-home-938056"}
ptyOutput="\u001b[?2004l\ruid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\r\nWSUSER=ubuntu\r\nPTY_MARKER=SBOT_PTY_938056\r\nexit"
ptyMarkerExists=true
```

OSV returned `{}` for `@qingfeng346/sbot@0.3.0`. npm still reports `latest: 0.3.0` (published 2026-08-28). The upstream `main` commit `02e20e53264d73cb93f28dc7a4761699873ad126` adds only `const host = process.env.SBOT_HTTP_HOST || undefined; server.listen(port, host, ...)` (`packages/backend/sbot/src/Server/HttpServer.ts:146-150`) and no auth check in `PtyService.ts`.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`). The only precondition is network reachability to the default port `5500` with the server running. Commands execute as the user running sbot (`ubuntu` in the proof), so confidentiality, integrity and availability of that user's files and processes are fully exposed; scope is unchanged because no boundary crossing beyond the server user was proven. Unauthenticated filesystem read/write also works when WebSocket is blocked by a proxy. Binding loopback by default and requiring an auth token for both HTTP routes and the `/ws/pty` upgrade removes the remote exposure.

## The model

An admin server with shell and filesystem access must authenticate every HTTP and WebSocket entrypoint, and bind loopback unless explicitly configured otherwise. The invariant: remote command execution cannot occur without authentication.

```ts
let serverStarted = false;
let wildcardBound = false;
let authRequired = false;
let clientAuthenticated = false;
let ptyOpened = false;
let commandExecuted = false;

export function startServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function bindWildcardInterface(): void {
  if (!serverStarted || wildcardBound) return;
  wildcardBound = true;
}

export function openPtyWithoutAuth(): void {
  if (!wildcardBound || ptyOpened) return;
  ptyOpened = true;
}

export function sendShellCommand(): void {
  if (!ptyOpened || commandExecuted) return;
  commandExecuted = true;
}

export function remoteExecutionRequiresAuth(): boolean {
  return !commandExecuted || authRequired || clientAuthenticated;
}
```

## What TLA-ts found

```text
Error: Invariant remoteExecutionRequiresAuth is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ wildcardBound = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ ptyOpened = FALSE
/\ commandExecuted = FALSE

State 2: <startServer()>
/\ serverStarted = TRUE
/\ wildcardBound = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ ptyOpened = FALSE
/\ commandExecuted = FALSE

State 3: <bindWildcardInterface()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ ptyOpened = FALSE
/\ commandExecuted = FALSE

State 4: <openPtyWithoutAuth()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ ptyOpened = TRUE
/\ commandExecuted = FALSE

State 5: <sendShellCommand()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ ptyOpened = TRUE
/\ commandExecuted = TRUE
```

## The fix

Require a shared token on HTTP routes and the PTY upgrade, and bind loopback unless `SBOT_HTTP_HOST` is set:

```diff
--- a/dist/Server/HttpServer.js
+++ b/dist/Server/HttpServer.js
@@ -90,5 +90,13 @@
         const port = Config_1.isDev ? 5510 : Config_1.config.getHttpPort();
         const app = (0, express_1.default)();
         app.use(express_1.default.json());
+        app.use((req, res, next) => {
+            const token = process.env.SBOT_AUTH_TOKEN;
+            if (!token || req.headers.authorization !== `Bearer ${token}`) {
+                res.status(401).json({ success: false, message: 'Unauthorized' });
+                return;
+            }
+            next();
+        });
         // CORS
         app.all(/(.*)/, (_req, res, next) => {
@@ -142,4 +150,4 @@
         ChannelManager_1.channelManager.registerService(shared_1.WEB_CHANNEL_ID, WebService_1.webService);
-        server.listen(port, () => {
+        server.listen(port, process.env.SBOT_HTTP_HOST || '127.0.0.1', () => {
             logger.info(`HTTP server started, admin UI available at: http://127.0.0.1:${port}`);
         });
--- a/dist/Channel/web/PtyService.js
+++ b/dist/Channel/web/PtyService.js
@@ -141,6 +141,12 @@
         server.on('upgrade', (req, socket, head) => {
             const url = req.url ?? '';
             const pathname = url.split('?')[0];
             if (pathname !== '/ws/pty')
                 return;
+            const token = process.env.SBOT_AUTH_TOKEN;
+            if (!token || req.headers.authorization !== `Bearer ${token}`) {
+                socket.write('HTTP/1.1 401 Unauthorized\\r\\n\\r\\n');
+                socket.destroy();
+                return;
+            }
             try {
```
