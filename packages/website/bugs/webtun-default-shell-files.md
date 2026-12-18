# WebTun 2.4.5 binds all interfaces with an empty default PIN, exposing a shell and full-filesystem read/write

`webtun@2.4.5` is the latest npm release. Started with its default options (`webtun --port …`), it binds `0.0.0.0`, accepts authentication-free HTTP and WebSocket clients when no PIN or user is configured, spawns a login shell for WebSocket connections, and exposes `/api/files/read` and `/api/files/write` with full-filesystem access enabled by default (`ALLOW_FULL_FS !== 'false'`). A remote unauthenticated client can run shell commands as the server user, read `/etc/passwd`, and write arbitrary files.

## The bug

The CLI documents `--host` as defaulting to `0.0.0.0` and `--pin` as defaulting to an unset `$PIN` (`bin/webtun.js:32-34`). `server.js:161-162` sets the network host and filesystem mode:

```js
const HOST = (process.env.HOST || '').trim() || '0.0.0.0';
const ALLOW_FULL_FS = process.env.ALLOW_FULL_FS !== 'false';
```

`startServer` binds that host (`server.js:1684,1700`), and `/api/auth/required` reports whether auth is active (`lib/server/auth.js:491-493`). `checkPin` skips authentication whenever neither `PIN` nor any user exists (`lib/server/auth.js:412-413`):

```js
function checkPin(req, res, next) {
  if (!PIN && users.size === 0) return next();
```

The WebSocket handler only checks a token inside `if (auth.pin || auth.multiUser)` (`lib/server/terminal.js:790-817`), then spawns the user's shell with `pty.spawn(SHELL, shellArgs, ...)` (`terminal.js:972-976`). Binary frame type `0x00` writes attacker data to the PTY (`terminal.js:1126`). The file endpoints are guarded only by `checkPin` and `requireWrite` (`lib/server/files.js:949-997`), and in full-filesystem mode reads and writes resolve any absolute path.

A fresh install of `webtun@2.4.5` was started with a minimal environment, fresh `HOME`, no PIN, and only `--port 33260`. Requests from non-loopback `172.31.2.11` returned `required:false`, read `/etc/passwd`, wrote a marker outside the workspace, and ran `id` over the WebSocket:

```console
$ WEBTUN_PACKAGE_DIR=…/node_modules/webtun node audit/repro/webtun-default-shell-files.mjs
listener=http://172.31.2.11:33260
authRequiredStatus=200 body={"required":false,"multiUser":false}
readPasswdStatus=200 firstLine="root:x:0:0:root:/root:/bin/bash"
writeStatus=200 body={"success":true}
writeMarker=WEBTUN_WRITE_725914
shellComplete=true output="$ id; echo WEBTUN_REPRO_725914\r\nuid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\r\nWEBTUN_REPRO_725914\r\n$ "
```

`webtun@2.4.5` was published `2026-12-15T10:28:57.508Z`; OSV returned `{}` for that version. CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`): unauthenticated network clients get command execution, arbitrary file read, and arbitrary file write as the server user. It is not 10.0 because the shell and file APIs run under the same OS user as the server process. Setting `PIN`/`--pin` enables authentication and `ALLOW_FULL_FS=false` restricts file access to the workspace, so the finding assumes default options as documented.

## The model

A default WebTun launch must not allow unauthenticated shell or file access. The invariant: remote shell execution requires authentication to be configured.

```ts
let serverStarted = false;
let pinConfigured = false;
let shellOpened = false;
let commandExecuted = false;

export function startDefaultServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function configurePin(): void {
  if (!serverStarted || pinConfigured) return;
  pinConfigured = true;
}

export function openShell(): void {
  if (!serverStarted || shellOpened) return;
  shellOpened = true;
}

export function executeCommand(): void {
  if (!shellOpened || commandExecuted) return;
  commandExecuted = true;
}

export function shellRequiresPin(): boolean {
  return !commandExecuted || pinConfigured;
}
```

## What TLA-ts found

```text
Error: Invariant shellRequiresPin is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ pinConfigured = FALSE
/\ shellOpened = FALSE
/\ commandExecuted = FALSE

State 2: <startDefaultServer()>
/\ serverStarted = TRUE
/\ pinConfigured = FALSE
/\ shellOpened = FALSE
/\ commandExecuted = FALSE

State 3: <openShell()>
/\ serverStarted = TRUE
/\ pinConfigured = FALSE
/\ shellOpened = TRUE
/\ commandExecuted = FALSE

State 4: <executeCommand()>
/\ serverStarted = TRUE
/\ pinConfigured = FALSE
/\ shellOpened = TRUE
/\ commandExecuted = TRUE
```

## The fix

Bind loopback by default instead of all interfaces:

```diff
--- a/server.js
+++ b/server.js
@@ -1682,5 +1682,5 @@
 function startServer(opts = {}) {
   const port = opts.port || PORT;
-  const host = (opts.host || HOST || '').trim() || '0.0.0.0';
+  const host = (opts.host || HOST || '').trim() || '127.0.0.1';
   migrateLegacyState();
   try { auditSync.loadPolicy(); } catch {}
```
