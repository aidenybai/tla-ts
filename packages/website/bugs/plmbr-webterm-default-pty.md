# @plmbr/webterm 1.1.0 exposes an unauthenticated login-shell WebSocket on all interfaces

`@plmbr/webterm@1.1.0` is the latest npm release of the package. Its server creates the HTTP listener and a WebSocket server at `/pty`, binds all interfaces by calling `server.listen(port)` without a host, and spawns `process.env.SHELL || "bash"` with `-l` when a client sends an `init` message. No authentication or token mechanism exists: any remote client that reaches the port receives an interactive shell as the server user.

## The bug

The server starts the WebSocket endpoint without auth and selects a login shell (`dist/server/server.js:76-82`):

```js
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/pty' });
const isWindows = os.platform() === 'win32';
const shell = isWindows ? 'powershell.exe' : process.env.SHELL || 'bash';
const shellArgs = isWindows ? [] : ['-l'];
```

Each `Session` spawns that shell with the server's `process.env` (`dist/server/server.js:120-132`). The connection handler parses every message; the first `init` message creates a new `Session` immediately when no valid session ID is supplied (`dist/server/server.js:220-274`), and later `input` messages write attacker data directly to the PTY (`dist/server/server.js:277-281`). The listener omits the host argument (`dist/server/server.js:310`):

```js
server.listen(port, () => {
    console.log(`webterm terminal available at http://localhost:${port}`);
});
```

Node therefore binds wildcard IPv4/IPv6 even though the log reports `localhost`.

A fresh install of `@plmbr/webterm@1.1.0` was started with a fresh `HOME`, minimal environment, and `--port 33261`. Connecting from non-loopback `172.31.2.11` to `ws://172.31.2.11:33261/pty` returned a new session and ran `id` over the unauthenticated PTY:

```console
$ PLMBR_WEBTERM_PACKAGE_DIR=…/node_modules/@plmbr/webterm node audit/repro/plmbr-webterm-default-pty.mjs
listener=http://172.31.2.11:33261
healthStatus=200 body={"status":"ok"}
initResponse={"type":"init","sessionId":"168187f6-a028-42a2-b18a-3a2e078ffdd0","resumed":false}
shellComplete=true output="$ id; echo PLMBR_REPRO_718820\r\nuid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\r\n"
```

`@plmbr/webterm@1.1.0` was published `2026-05-25T17:46:17.415Z`; OSV returned `{}` for that version. Its older published name `@notebook-intelligence/webterm@1.0.6` shares the same upstream code and reporting, but only `@plmbr/webterm@1.1.0` was re-verified here. CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`): unauthenticated network clients obtain shell command execution as the server user. It is not 10.0 because the PTY runs under the same OS user and security authority as the server process.

## The model

A web terminal server must not grant shell sessions to unauthenticated clients. The invariant: every shell session has been authenticated.

```ts
let serverStarted = false;
let clientAuthenticated = false;
let ptySpawned = false;
let commandExecuted = false;

export function startServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function authenticateClient(): void {
  if (!serverStarted || clientAuthenticated) return;
  clientAuthenticated = true;
}

export function connectWithoutAuth(): void {
  if (!serverStarted || ptySpawned) return;
  ptySpawned = true;
}

export function executeCommand(): void {
  if (!ptySpawned || commandExecuted) return;
  commandExecuted = true;
}

export function shellExecutionRequiresAuth(): boolean {
  return !commandExecuted || clientAuthenticated;
}
```

## What TLA-ts found

```text
Error: Invariant shellExecutionRequiresAuth is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ clientAuthenticated = FALSE
/\ ptySpawned = FALSE
/\ commandExecuted = FALSE

State 2: <startServer()>
/\ serverStarted = TRUE
/\ clientAuthenticated = FALSE
/\ ptySpawned = FALSE
/\ commandExecuted = FALSE

State 3: <connectWithoutAuth()>
/\ serverStarted = TRUE
/\ clientAuthenticated = FALSE
/\ ptySpawned = TRUE
/\ commandExecuted = FALSE

State 4: <executeCommand()>
/\ serverStarted = TRUE
/\ clientAuthenticated = FALSE
/\ ptySpawned = TRUE
/\ commandExecuted = TRUE
```

## The fix

Bind the listener to loopback by default, and require authentication before creating a PTY session:

```diff
--- a/dist/server/server.js
+++ b/dist/server/server.js
@@ -308,5 +308,5 @@
 server.on('error', handleListenError);
 wss.on('error', handleListenError);
-server.listen(port, () => {
+server.listen(port, '127.0.0.1', () => {
     console.log(`webterm terminal available at http://localhost:${port}`);
 });
```
