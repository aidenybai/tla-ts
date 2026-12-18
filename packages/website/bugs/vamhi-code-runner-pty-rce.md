# vamhi-code-runner 1.0.14 exposes an unauthenticated PTY shell on every interface

`vamhi-code-runner@1.0.14` listens on `0.0.0.0:3000` and exposes a WebSocket at `/pty` with no authentication. A client that sends `{"type":"run","cmd":"..."}` gets a login shell spawned through `@lydell/node-pty`, and its command runs as the server user.

## The bug

The package has one source file, `index.js`. Its WebSocket server registers the `/pty` path without any origin or credential check (`index.js:20`):

```js
const wss = new WebSocket.Server({ server, path: "/pty" });
```

On every `run` message it spawns the configured shell and writes the command to a PTY (`index.js:26-42`):

```js
ws.on("message", (message) => {
  try {
    const msg = JSON.parse(message);
    if (msg.type === "run") {
      ...
      ptyProcess = pty.spawn(process.env.SHELL || "bash", ["-l"], {
        name: "xterm-color",
        cols: 80,
        rows: 24,
        cwd: process.env.HOME,
        env: process.env,
      });
      ptyProcess.write(msg.cmd + "\r");
      ptyProcess.on("data", (data) => ws.send(data));
```

An `input` message also writes raw data to the running PTY (`index.js:44-46`). The HTTP server listens on the wildcard address with no option to restrict it (`index.js:57`):

```js
server.listen(3000, "0.0.0.0", () => {
```

The repro starts `index.js run-server` from a fresh `npm install vamhi-code-runner@1.0.14` and connects to the non-loopback address `172.31.2.11:3000`:

```console
$ VAMHI_CODE_RUNNER_DIR=…/node_modules/vamhi-code-runner node audit/repro/vamhi-code-runner-pty-rce.mjs
listener=172.31.2.11:3000
controlStatus=404
upgradeStatus=101 Switching Protocols
commandOutput=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
marker=VAMHI_PROOF
```

The WebSocket handshake returned `101 Switching Protocols`; after sending `{"type":"run","cmd":"id; printf VAMHI_PROOF > <marker>; echo __DONE__"}`, the server sent back the PTY output containing `uid=1000(ubuntu)` and wrote `VAMHI_PROOF` to the marker file. The plain HTTP `GET /` control returned `404` because no HTTP route handles `/pty`. The shell is taken from `process.env.SHELL || "bash"`; the repro was run with the host shell (`/usr/bin/fish`), showing that any configured login shell runs the supplied command.

`vamhi-code-runner@1.0.14` is the latest npm release as of 2026-12-18 (published 2025-12-26). OSV returned `{}`, npm audit reported zero advisories, and `package.json` has no repository URL. There is no later release or upstream fix. The package is small and its README describes it as under testing, so an operator must start the server first (`vamhi-code-runner install` or `run-server`); once started, the wildcard listener and unauthenticated PTY are unconditional.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for the default wildcard listener. A `S:C` vector gives **10.0** if the WebSocket service and host shell are scored as separate authorities. Commands run as the service user (`uid=1000(ubuntu)`); root escalation was not tested.

## The model

The PTY endpoint must authenticate a connection before it runs a command. The invariant: a command requires a prior authentication check.

```ts
let connected = false;
let authenticated = false;
let commandRan = false;

export function openSocketAndRun(): void {
  if (connected) return;
  connected = true;
  commandRan = true;
}

export function commandRequiresAuth(): boolean {
  return !commandRan || authenticated;
}
```

## What TLA-ts found

```text
Error: Invariant commandRequiresAuth is violated.

State 1: <Initial predicate>
/\ connected = FALSE
/\ authenticated = FALSE
/\ commandRan = FALSE

State 2: <openSocketAndRun()>
/\ connected = TRUE
/\ authenticated = FALSE
/\ commandRan = TRUE
```

## The fix

Require a bearer token during the WebSocket upgrade before accepting `/pty` connections:

```diff
--- a/index.js
+++ b/index.js
@@ -17,7 +17,12 @@
 
   const app = express();
   const server = http.createServer(app);
-  const wss = new WebSocket.Server({ server, path: "/pty" });
+  const token = process.env.VAMHI_TOKEN;
+  const wss = new WebSocket.Server({
+    server,
+    path: "/pty",
+    verifyClient: (info, done) => done(Boolean(token) && info.req.headers.authorization === `Bearer ${token}`),
+  });
 
   wss.on("connection", (ws) => {
     console.log("WS connected");
```
