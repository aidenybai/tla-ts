# container-exec-mcp exposes unauthenticated Docker exec on wildcard HTTP

`container-exec-mcp@1.1.1` ships an HTTP MCP server as its `main` and `npm start` entry. It binds `*:4200` and skips authentication when `MCP_AUTH_TOKEN` is unset, which is the default. Any network client can call the `exec` tool to run `/bin/bash -c` as root inside any running container, read container mounts and environment variables, and, when a container has `/var/run/docker.sock` or a host bind mount, write host files and create a host-root container.

## The bug

The package `main` is `dist/http-server.js` and `npm start` runs it. The README documents the HTTP transport and says `MCP_AUTH_TOKEN` is optional with default `None`. The server listens without a host argument (`src/http-server.ts:156-164`):

```ts
const PORT = process.env.PORT ? parseInt(process.env.PORT) : 4200;
app.listen(PORT, () => {
  console.log(`🐳 Docker Container MCP Server listening on port ${PORT}`);
  if (process.env.MCP_AUTH_TOKEN) {
    console.log("🔒 Authentication enabled");
  } else {
    console.log("⚠️  No MCP_AUTH_TOKEN set - running without authentication");
  }
});
```

`app.listen(PORT)` binds the wildcard address (`*:4200`). `authMiddleware` returns `next()` when `MCP_AUTH_TOKEN` is absent (`http-server.ts:25-32`), and CORS allows every origin (`http-server.ts:97-101`). The stateless MCP route is mounted at `POST /mcp` (`http-server.ts:103-110`) with no session or Host/Origin validation.

The `exec` tool takes `container_id` and `command` and calls Docker `container.exec` with `Cmd: ['/bin/bash', '-c', command]` (`src/tools/exec.ts:36-45,125-160`). `get_container_info` returns all bind mounts and environment variables for any container (`src/tools/get_container_info.ts:72-88`).

The repro starts the latest package with no `MCP_AUTH_TOKEN`, creates a target container with a host bind mount and a second container with the host Docker socket, then sends raw unauthenticated HTTP to the non-loopback address `172.31.2.11:4200`:

```console
$ CONTAINER_EXEC_MCP_DIR=…/container-exec-mcp node audit/repro/container-exec-mcp-rce.mjs
listener=172.31.2.11:4200 init={"result":{"protocolVersion":"2025-03-26","capabilities":{"logging":{},"tools":{"listChanged":true}},"serverInfo":{"name":"docker-container-mcp-server","version":"1.0.0"}},"jsonrpc":"2.0","id":1}
exec={"result":{"content":[{"type":"text","text":"STDOUT:\nuid=0(root) gid=0(root) groups=0(root)\n\nExit Code: 0"}]},"jsonrpc":"2.0","id":5}
direct host share=DIRECT_CONTAINER_EXEC
pivot={"result":{"content":[{"type":"text","text":"STDOUT:\n{\"createStatus\":201,\"containerIdPrefix\":\"9429357f4e89\"}\n\nExit Code: 0"}]},"jsonrpc":"2.0","id":7}
hostroot proof=uid=0(root) gid=0(root) groups=0(root) | host-root-write-ok
```

The first `exec` call returned root identity in the target container and wrote the host bind-mounted share. The second `exec` call ran a script through the host Docker socket, created a temporary container with the host `/` mounted at `/hostroot`, wrote a host file, and removed the temporary container. The host file is owned by uid 0.

`container-exec-mcp@1.1.1` is the latest npm version as of 2026-12-18. OSV returned `{}`, and no published CVE or GHSA was found; the repository has no open issues. The HTTP server is the package `main` and `npm start` entry, while `container-exec-mcp` bin is the separate stdio server.

CVSS 3.1 for the proved network deployment with a host bind mount or Docker socket exposed to a container: `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**. Scope is changed because the request enters through the MCP HTTP server and reaches both container root and host root through the Docker daemon boundary. Without a container that has a host-writable mount or Docker socket, the direct primitive is unauthenticated root command execution inside running containers: `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` = **9.8**.

## The model

A Docker exec request checks the configured token before running. The invariant: an exec call that runs a command requires a valid token.

```ts
let tested = false;
let sentToken = false;
let checkedAuth = false;
let ranCommand = false;

export function callExec(withToken: boolean): void {
  if (tested) return;
  sentToken = withToken;
  checkedAuth = sentToken;
  ranCommand = true;
  tested = true;
}

export function execRequiresToken(): boolean {
  return !tested || !ranCommand || checkedAuth;
}
```

## What TLA-ts found

```text
Error: Invariant execRequiresToken is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ sentToken = FALSE
/\ checkedAuth = FALSE
/\ ranCommand = FALSE

State 2: <callExec()>
/\ tested = TRUE
/\ sentToken = FALSE
/\ checkedAuth = FALSE
/\ ranCommand = TRUE
```

## The fix

Fail closed when `MCP_AUTH_TOKEN` is unset and bind loopback unless network exposure is configured:

```diff
--- a/src/http-server.ts
+++ b/src/http-server.ts
@@ -24,7 +24,10 @@
 const authMiddleware = (req: Request, res: Response, next: () => void) => {
   const authToken = process.env.MCP_AUTH_TOKEN;

-  // If no auth token is configured, skip authentication
   if (!authToken) {
-    return next();
+    return res.status(503).json({
+      jsonrpc: '2.0',
+      error: { code: -32001, message: 'MCP_AUTH_TOKEN is not configured' },
+      id: null
+    });
   }
@@ -156,2 +159,2 @@
 const PORT = process.env.PORT ? parseInt(process.env.PORT) : 4200;
-app.listen(PORT, () => {
+app.listen(PORT, '127.0.0.1', () => {
```
