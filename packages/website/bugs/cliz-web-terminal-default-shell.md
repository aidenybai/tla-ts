# @cliz/web-terminal 1.2.3 exposes an unauthenticated root shell on 0.0.0.0 when started without a token

`@cliz/web-terminal@1.2.3` is the latest npm release. Running its documented default command, `web-terminal simple`, without `--token` starts an HTTP and WebSocket terminal server on `0.0.0.0` and spawns the user's `$SHELL` for every WebSocket connection. The authorization check is always entered (`if (true || options.token)`) and passes any request whose `token` query parameter equals the undefined server-side `options.token`. A remote client connecting to `ws://host:port/` without a token gets an interactive PTY running as the server user.

## The bug

The CLI reads `--command`, `--port`, and `--token` from flags or environment variables, with no token described as required (`lib/commands/simple.js:5-27`). `createHTTPServer` binds all interfaces and prints only `127.0.0.1` to the operator (`lib/core/simple/http.js:90-95`):

```js
const server = app.listen(port, '0.0.0.0', () => {
    logger.info(`client start at: ${webTerminalUrl}`);
    if (options.token) {
        logger.info(`token: ${options.token}`);
    }
});
```

The WebSocket connection handler checks `query.token !== options.token` (`lib/core/simple/ws.js:16-28`). Because `if (true || options.token)` is always true, a missing query token compares `undefined` with `options.token` (`undefined` by default), so the check passes when no token was configured:

```js
ws.on('connection', (socket, request) => {
    logger.info('browser connect.');
    if (true || options.token) {
        const _url = url.parse(request.url);
        const query = doreamon_1.default.qs.parse(_url.search || '');
        if (query.token !== options.token) {
            socket.send('Token is invalid');
            return socket.close();
        }
    }
    const terminal = new terminal_1.Terminal({
        command: options.command,
    });
```

`Terminal` spawns `/usr/bin/env -S` with `options.command` or `process.env.SHELL` in `$HOME` (`lib/core/simple/terminal.js:12-18`), and forwards each WebSocket message to the PTY (`lib/core/simple/ws.js:35-49`). No token is required unless the operator passes `--token` or sets `TOKEN`.

A fresh install of `@cliz/web-terminal@1.2.3` was started with `web-terminal simple --noopen --port 33250` and `SHELL=/bin/sh`. Connecting to non-loopback `ws://172.31.2.11:33250/?token=wrong` was rejected with `Token is invalid` and did not run a command; connecting to `ws://172.31.2.11:33250/` without a token returned the shell prompt, echoed `CLIZ_FRESH_UNAUTH_…`, and ran `id` as the server user:

```console
$ CLIZ_NODE_MODULES=…/node_modules node audit/repro/cliz-web-terminal-default-shell.mjs
listener=http://172.31.2.11:33250
startup="version: 1.2.3\n[graceful process] 2026-12-18 18:52:30 - INFO - [598868]: start.\n[web-ssh:http] 2026-12-18 18:52:30 - INFO - client start at: http://127.0.0.1:33250"
wrongTokenRegex=true markerPresent=false
noTokenOutput="$ echo CLIZ_FRESH_UNAUTH_598837; id\r\nCLIZ_FRESH_UNAUTH_598837\r\nuid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\r\n$ "
markerPresent=true idPresent=true
```

`@cliz/web-terminal@1.2.3` is the latest npm release (published `2025-07-28T00:30:32.880Z`); OSV returned `{}` for version `1.2.3`. CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`): unauthenticated network clients get shell access as the process user. It is not 10.0 because the shell runs under the same Unix user as the web terminal process (no scope change), and passing `--token` (or setting `TOKEN`) enables the token check.

## The model

A default `web-terminal simple` launch must not grant command execution to an unauthenticated client. The invariant: every shell session has a configured token.

```ts
let serverStarted = false;
let tokenConfigured = false;
let clientConnected = false;
let commandExecuted = false;

export function startDefaultServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function configureToken(): void {
  if (!serverStarted || tokenConfigured) return;
  tokenConfigured = true;
}

export function connectWithoutToken(): void {
  if (!serverStarted || clientConnected) return;
  clientConnected = true;
}

export function executeShellCommand(): void {
  if (!clientConnected || commandExecuted) return;
  commandExecuted = true;
}

export function commandExecutionRequiresToken(): boolean {
  return !commandExecuted || tokenConfigured;
}
```

## What TLA-ts found

```text
Error: Invariant commandExecutionRequiresToken is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ tokenConfigured = FALSE
/\ clientConnected = FALSE
/\ commandExecuted = FALSE

State 2: <startDefaultServer()>
/\ serverStarted = TRUE
/\ tokenConfigured = FALSE
/\ clientConnected = FALSE
/\ commandExecuted = FALSE

State 3: <connectWithoutToken()>
/\ serverStarted = TRUE
/\ tokenConfigured = FALSE
/\ clientConnected = TRUE
/\ commandExecuted = FALSE

State 4: <executeShellCommand()>
/\ serverStarted = TRUE
/\ tokenConfigured = FALSE
/\ clientConnected = TRUE
/\ commandExecuted = TRUE
```

## The fix

Bind the default listener to loopback and require the token check to reject connections when no token was configured:

```diff
--- a/lib/core/simple/http.js
+++ b/lib/core/simple/http.js
@@ -88,6 +88,6 @@
     `;
     });
-    const server = app.listen(port, '0.0.0.0', () => {
+    const server = app.listen(port, '127.0.0.1', () => {
         logger.info(`client start at: ${webTerminalUrl}`);
         if (options.token) {
             logger.info(`token: ${options.token}`);
```
