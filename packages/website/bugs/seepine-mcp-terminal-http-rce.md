# `@seepine/mcp-terminal` 0.2.0 HTTP transport binds all interfaces with no authentication and exposes shell execution

`@seepine/mcp-terminal@0.2.0` is the latest npm release and ships an HTTP MCP server at `dist/streamableHttp.js`. That entrypoint listens with `app.listen(PORT)` and no host argument, binding all interfaces, and accepts unauthenticated `POST /mcp` requests. Its `exec_command` tool runs `spawn(command, args, { shell: true })`. A remote client that can reach the HTTP listener can initialize an MCP session and execute arbitrary shell commands as the server process user. The package's default binary is the stdio transport (`dist/stdio.js`); the HTTP entrypoint is selected explicitly via `node dist/streamableHttp.js`/`npm run start:streamableHttp` or the repository Dockerfile, whose default `CMD` starts `streamableHttp.js`.

## The bug

`dist/streamableHttp.js` derives a session ID from optional request headers but never verifies it and has no rejection path (`dist/streamableHttp.js:8-23,38-70`):

```js
const sessionIdGenerator = (req) => {
    let token = req.header('authorization');
    if (token) {
        return token.startsWith('Bearer ') ? token.slice(7) : token;
    }
    token = req.header('api-key');
    if (token) {
        return token;
    }
    const userAgent = req.header('user-agent');
    const ip = req.header('x-forwarded-for') || req.ip;
    return crypto
        .createHash('md5')
        .update(`${userAgent || crypto.randomUUID()}-${ip || 'unknown'}`)
        .digest('hex');
};
...
app.post('/mcp', async (req, res) => {
    try {
        const transport = await useTransport(req, res);
        await transport.handleRequest(req, res, req.body);
```

Any `Authorization` or `api-key` value is accepted as a session key. With neither header, the session ID is an attacker-computable MD5 of the client-supplied User-Agent and IP. The server listens on every interface because `app.listen(PORT)` omits a host (`streamableHttp.js:93-102`):

```js
const PORT = process.env.PORT || 3000;
app.listen(PORT, (error) => {
```

The registered `exec_command` tool passes the client-supplied `command` to `child_process.spawn` with `shell: true` (`dist/server/index.js:86-105`):

```js
server.registerTool('exec_command', {
    description: 'exec command in terminal',
...
}, async ({ command, args = [], timeout = 10000, env, cwd }) => {
    const func = new Promise((resolve, reject) => {
        const ls = spawn(command, args, {
            timeout,
            cwd: cwd || process.env['DEFAULT_CWD'] || process.cwd(),
            shell: true,
```

The npm metadata makes the stdio entrypoint the default (`package.json:8,14-16,35-36`): `"main": "dist/stdio.js"`, `"bin": {"mcp-terminal": "dist/stdio.js"}`, while `start:streamableHttp` is `"node dist/streamableHttp.js"`. The repository `Dockerfile:12-16` starts `node streamableHttp.js` by default, and `docker-compose.yml:7-8` publishes port `3000:3000`. The README documents only the stdio configuration and does not mention the HTTP transport or authentication (`README.md:12-28`).

A fresh install of `@seepine/mcp-terminal@0.2.0` was started under Node with `PORT=28995` and probed from non-loopback `172.31.2.11` with no credentials. `/proc/net/tcp6` showed a wildcard listener (`00000000000000000000000000000000`). An unauthenticated `initialize` request returned HTTP 200 and a session ID, and `tools/call exec_command` returned `id` output and the marker content written outside the server working directory:

```console
$ SEEPINE_MCP_DIR=…/verify-seepine node audit/repro/seepine-mcp-terminal-http-rce.mjs
initializeStatus=200
initializeSessionId=79f2c51af595d8a83fa7395a29ece3aa
initializeBody=event: message
data: {"result":{"protocolVersion":"2025-03-26","capabilities":{"tools":{"listChanged":true}},"serverInfo":{"name":"Terminal Mcp Server","version":"0.1.0"}},"jsonrpc":"2.0","id":1}

listeners=[{"table":"/proc/net/tcp6","localAddress":"00000000000000000000000000000000"}]
callStatus=200
callBody=event: message
data: {"result":{"content":[{"type":"text","text":"uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\nSEEPINE_MCP_RCE_VERIFIED"}]},"jsonrpc":"2.0","id":2}

markerExists=true
serverOutput=["Weather MCP Server listening on port 28995","URI prefix: /mcp","The endpoint: http://localhost:28995/mcp","初始化sessionId 79f2c51af595d8a83fa7395a29ece3aa"]
```

OSV returned `{}` for `@seepine/mcp-terminal@0.2.0`. The package version remains `0.2.0` (last modified 2026-03-01), with no later release or upstream advisory matching this endpoint.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for the exposed HTTP entrypoint: one unauthenticated network request initializes the session and one invokes `exec_command` as the server's OS user. It is `S:U` because execution stays in the MCP server process/user context; no container escape is claimed. The Docker image runs as root inside the container, but host escape was not proven. The major precondition is that the HTTP entrypoint is running: `npx @seepine/mcp-terminal` uses stdio and has no network listener. Requiring a bearer token and binding `127.0.0.1` by default removes the remote exposure.

## The model

A network MCP HTTP server that exposes shell execution must authenticate clients and avoid binding beyond loopback by default. The invariant: shell command execution cannot happen for an unauthenticated remote client.

```ts
let httpListening = false;
let boundToLoopback = false;
let authRequired = false;
let clientAuthenticated = false;
let toolCalled = false;
let commandExecuted = false;

export function startHttpServer(): void {
  if (httpListening) return;
  httpListening = true;
}

export function bindWildcardInterface(): void {
  if (!httpListening || boundToLoopback) return;
  boundToLoopback = false;
}

export function acceptUnauthenticatedClient(): void {
  if (!httpListening || clientAuthenticated) return;
  clientAuthenticated = false;
}

export function callExecCommand(): void {
  if (!httpListening || toolCalled) return;
  toolCalled = true;
}

export function executeShellCommand(): void {
  if (!toolCalled || commandExecuted) return;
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
/\ httpListening = FALSE
/\ boundToLoopback = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ toolCalled = FALSE
/\ commandExecuted = FALSE

State 2: <startHttpServer()>
/\ httpListening = TRUE
/\ boundToLoopback = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ toolCalled = FALSE
/\ commandExecuted = FALSE

State 3: <bindWildcardInterface()>
/\ httpListening = TRUE
/\ boundToLoopback = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ toolCalled = FALSE
/\ commandExecuted = FALSE

State 4: <acceptUnauthenticatedClient()>
/\ httpListening = TRUE
/\ boundToLoopback = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ toolCalled = FALSE
/\ commandExecuted = FALSE

State 5: <callExecCommand()>
/\ httpListening = TRUE
/\ boundToLoopback = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ toolCalled = TRUE
/\ commandExecuted = FALSE

State 6: <executeShellCommand()>
/\ httpListening = TRUE
/\ boundToLoopback = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ toolCalled = TRUE
/\ commandExecuted = TRUE
```

## The fix

Fail closed unless `MCP_HTTP_TOKEN` is configured and supplied, and bind loopback unless `HOST` is set explicitly:

```diff
--- a/dist/streamableHttp.js
+++ b/dist/streamableHttp.js
@@ -24,3 +24,11 @@
 const app = express();
 app.use(express.json());
+app.use((req, res, next) => {
+    const expected = process.env.MCP_HTTP_TOKEN;
+    if (!expected || req.header('authorization') !== `Bearer ${expected}`) {
+        res.status(401).json({ error: 'Unauthorized' });
+        return;
+    }
+    next();
+});
 const map = new Map();
@@ -92,5 +100,5 @@
 // Start the server
 const PORT = process.env.PORT || 3000;
-app.listen(PORT, (error) => {
+app.listen(PORT, process.env.HOST || '127.0.0.1', (error) => {
     if (error) {
         console.error('Failed to start server:', error);
```
