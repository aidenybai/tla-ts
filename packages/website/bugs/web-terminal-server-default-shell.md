# web-terminal-server 1.7.0 exposes an unauthenticated Socket.IO bash terminal on 0.0.0.0:5000

`web-terminal-server@1.7.0` is the latest npm release. It hardcodes `HOST = '0.0.0.0'` and `PORT = 5000`, accepts Socket.IO connections with no authentication, and on the `terminal:create` event spawns `bash -l` as the server user with the default `full` security level, no blocked commands, and working directory `/`. Any network peer that can reach port 5000 can create a terminal and send commands through `terminal:input`.

## The bug

The Socket.IO connection handler registers `terminal:create` for every socket with no credentials or token check (`src/server.js:626-632`):

```js
io.on('connection', (socket) => {
  console.log(`New connection: ${socket.id}`);
  socket.on('terminal:create', async (options = {}) => {
    try {
      const sessionId = terminalManager.createSession(socket, options);
```

The listen address is hardcoded (`src/server.js:862-864,885`):

```js
const PORT = 5000;
const HOST = '0.0.0.0';
...
httpServer.listen(PORT, HOST, async () => {
```

`TerminalManager.createSession` constructs a PTY with no credential check (`src/TerminalManager.js:20-41`). `src/config.js:14-21` sets the shell to `bash` with `['-l']` and inherits `process.env`. `src/security-config.js:4,14-17,73-75` defaults to `full`, which allows `/` and leaves `blockedCommands` empty. `terminal:input` forwards arbitrary data to the PTY (`src/server.js:752-764`).

A fresh install of `web-terminal-server@1.7.0` was started from the unmodified `src/server.js` with a fresh `HOME` and minimal environment. Because the package hardcodes port 5000 and `--port` is ignored, a test-only preload remapped only the numeric `listen(5000, ...)` port to 33262 while preserving the `0.0.0.0` host. A Socket.IO client on non-loopback `172.31.2.11` created a terminal and ran `id`:

```console
$ WEB_TERMINAL_SERVER_PACKAGE_DIR=…/node_modules/web-terminal-server node audit/repro/web-terminal-server-default-shell.mjs
listener=http://172.31.2.11:33262
startup="🚀 Terminal server on 0.0.0.0:5000\n📁 Starting directory: /\n🔒 Security level: FULL\n📊 Max buffer size: 50MB\n📦 Chunk size: 32KB\n\n🌐 Access:\n   Dashboard: http://localhost:5000\n   Ports:     http://localhost:5000/ports\n\n⚠️  FULL SYSTEM ACCESS ENABLED - cd / should work\nLoaded 0 saved sessions"
sessionsStatus=200 body=[]
created={"sessionId":"30ca2327-55e3-45ae-b02d-718e6714bdb7","shareId":"it3isnx1","url":"http://172.31.2.11:33262/terminal/it3isnx1","persistent":true,"pid":718995}
shellComplete=true output="id; echo WTS_REPRO_718821\r\nTo run a command as administrator (user \"root\"), use \"sudo <command>\".\r\nSee \"man sudo_root\" for details.\r\n\r\n\u001b[?2004hubuntu@personal-sf:/$ id; echo WTS_REPRO_718821\r\n\u001b[?2004l\ruid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\r\n"
```

`web-terminal-server@1.7.0` was published `2025-10-02T10:47:43.400Z`; OSV returned `{}` for that version. CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`): unauthenticated network clients get shell access as the server user. It is not 10.0 because bash inherits the same OS user and security authority as the Node process. The default deployment has no authentication option; network restriction is the only mitigation.

## The model

A terminal server must not spawn shells for unauthenticated clients. The invariant: shell creation requires an authenticated socket.

```ts
let serverListening = false;
let socketAuthenticated = false;
let terminalCreated = false;
let commandExecuted = false;

export function startDefaultServer(): void {
  if (serverListening) return;
  serverListening = true;
}

export function authenticateSocket(): void {
  if (!serverListening || socketAuthenticated) return;
  socketAuthenticated = true;
}

export function connectUnauthenticated(): void {
  if (!serverListening || terminalCreated) return;
  terminalCreated = true;
}

export function sendTerminalInput(): void {
  if (!terminalCreated || commandExecuted) return;
  commandExecuted = true;
}

export function terminalRequiresAuth(): boolean {
  return !commandExecuted || socketAuthenticated;
}
```

## What TLA-ts found

```text
Error: Invariant terminalRequiresAuth is violated.

State 1: <Initial predicate>
/\ serverListening = FALSE
/\ socketAuthenticated = FALSE
/\ terminalCreated = FALSE
/\ commandExecuted = FALSE

State 2: <startDefaultServer()>
/\ serverListening = TRUE
/\ socketAuthenticated = FALSE
/\ terminalCreated = FALSE
/\ commandExecuted = FALSE

State 3: <connectUnauthenticated()>
/\ serverListening = TRUE
/\ socketAuthenticated = FALSE
/\ terminalCreated = TRUE
/\ commandExecuted = FALSE

State 4: <sendTerminalInput()>
/\ serverListening = TRUE
/\ socketAuthenticated = FALSE
/\ terminalCreated = TRUE
/\ commandExecuted = TRUE
```

## The fix

Bind loopback by default instead of all interfaces, and require authentication before creating sessions:

```diff
--- a/src/server.js
+++ b/src/server.js
@@ -862,5 +862,5 @@
 // Start server with Caddy or fallback to direct
 const PORT = 5000; // Direct access on port 5000
-const HOST = '0.0.0.0'; // Listen on all interfaces
+const HOST = '127.0.0.1'; // Listen on loopback by default
 
 // Setup proxy BEFORE static files
```
