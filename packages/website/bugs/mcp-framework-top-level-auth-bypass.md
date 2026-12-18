# mcp-framework 0.2.22 ignores top-level auth for HTTP and SSE servers

`mcp-framework@0.2.22` documents top-level `auth` as being used by `start()` when the transport has no auth configured. The implementation stores it in `_authConfig`, but `createTransportFromConfig()` only reads `config.auth ?? options.auth`, so `start()` launches HTTP and SSE transports with `auth: undefined`. An unauthenticated client can initialize a session and call every tool while the server advertises wildcard CORS.

## The bug

The package's exported type contract (`dist/core/MCPServer.d.ts:32-34`) promises:

```ts
    /** Top-level auth config. Used by handleRequest() and createLambdaHandler().
     *  Also used by start() if transport.auth is not set. */
    auth?: AuthConfig;
```

The constructor stores it at `dist/core/MCPServer.js:72`:

```js
        this._authConfig = config.auth;
```

The constructor only injects auth from each transport's own `tc.auth` (`MCPServer.js:81-89`), and `createTransportFromConfig()` sets the transport auth at `MCPServer.js:172,179,192` without consulting `_authConfig`:

```js
        const authConfig = config.auth ?? options.auth;
```

Both `sse` and `http-stream` then receive `auth: authConfig`. The serverless `handleRequest()` path does use `this._authConfig` (`MCPServer.js:906`), making the omission specific to `start()`. Default CORS has `allowOrigin: "*"` (`MCPServer.js:178-190`), and the origin validator permits any `Origin` when no allowed origins are configured.

The repro creates an `MCPServer` with top-level `auth` and a `run_command` tool, leaving `transport.auth` unset, then sends unauthenticated requests over the non-loopback address `172.31.2.11`:

```console
$ MCP_FRAMEWORK_DIR=…/node_modules/mcp-framework node audit/repro/mcp-framework-top-level-auth-bypass.mjs
listener=172.31.2.11:33120
cors=*
initStatus=200 init={"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"auth-bypass-proof","version":"1.0.0"}},"jsonrpc":"2.0","id":1}
callStatus=200 call={"result":{"content":[{"type":"text","text":"\"uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\\n\""}]},"jsonrpc":"2.0","id":2}
marker=MCP_FRAMEWORK_UNAUTH
nestedNoKeyStatus=401 nestedNoKeyBody={"error":"Invalid API key","status":401,"type":"authentication_error"}
nestedKeyStatus=200 nestedKeyBody={"result":{"protocolVersion":"2025-06-18","capabilities":{"tools":{}},"serverInfo":{"name":"auth-bypass-proof","version":"1.0.0"}},"jsonrpc":"2.0","id":1}
```

The caller supplied no `X-API-Key`, yet initialization returned `200` with `Access-Control-Allow-Origin: *` and the `run_command` tool ran `id` and wrote the marker. The nested-auth control server returned `401 {"error":"Invalid API key","status":401,"type":"authentication_error"}` without a key and `200` with `X-API-Key: correct-api-key`. A top-level-auth server also answered an `OPTIONS` preflight for `https://evil.example` with `204`.

`mcp-framework@0.2.22` is the latest npm release as of 2026-12-18. OSV returned `{}` and the repository had no matching GitHub security advisory or issue. The default HTTP-stream/SSE bind is `127.0.0.1`; remote exposure requires setting a non-loopback host (common in containers or behind a proxy), or a browser page reaching loopback because the default CORS allows `*` and any `Origin`. The impact depends on the registered tools; the repro tool runs commands, while the framework bug itself is the silent missing authentication. CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for a network-exposed server whose tools have high confidentiality, integrity, and availability impact, and 10.0 with `S:C` only when the exposed tools cross a shell/host boundary.

## The model

Authentication configured at the top level must be enforced before a tool call. The invariant: a tool that runs requires an authentication check.

```ts
let requested = false;
let authConfigured = false;
let authChecked = false;
let toolRan = false;

export function callToolWithTopLevelAuth(): void {
  if (requested) return;
  requested = true;
  authConfigured = true;
  toolRan = true;
}

export function toolCallRequiresAuth(): boolean {
  return !toolRan || authChecked;
}
```

## What TLA-ts found

```text
Error: Invariant toolCallRequiresAuth is violated.

State 1: <Initial predicate>
/\ requested = FALSE
/\ authConfigured = FALSE
/\ authChecked = FALSE
/\ toolRan = FALSE

State 2: <callToolWithTopLevelAuth()>
/\ requested = TRUE
/\ authConfigured = TRUE
/\ authChecked = FALSE
/\ toolRan = TRUE
```

## The fix

Fall back to the server's stored top-level auth when building each transport:

```diff
--- a/dist/core/MCPServer.js
+++ b/dist/core/MCPServer.js
@@ -169,5 +169,5 @@
     createTransportFromConfig(config) {
         logger.debug(`Creating transport: ${config.type}`);
         let transport;
         const options = config.options || {};
-        const authConfig = config.auth ?? options.auth;
+        const authConfig = config.auth ?? options.auth ?? this._authConfig;
```
