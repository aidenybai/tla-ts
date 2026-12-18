# @agent-infra/mcp-server-commands exposes unauthenticated remote command execution

`@agent-infra/mcp-server-commands@1.2.29` documents a remote mode that starts its MCP HTTP server with `npx @agent-infra/mcp-server-commands --port 8089`. Its CLI help says the host defaults to localhost, but the CLI passes `undefined` to `mcp-http-server@1.2.4`, whose default host is `::`. The HTTP bridge has no authentication. Any network client can call the `run_command` and `run_script` tools and execute arbitrary OS commands as the server user.

## The bug

The latest npm package is `@agent-infra/mcp-server-commands@1.2.29`, and its dependency is `mcp-http-server@1.2.4`. The README documents the remote server as `npx @agent-infra/mcp-server-commands --port 8089` (`README.md:113-124`). The CLI advertises `--host` as defaulting to localhost but only passes `options.host` when the user provides it (`dist/index.cjs:5789-5800`):

```js
.option('--host <host>', 'host to bind server to. Default is localhost. Use 0.0.0.0 to bind to all interfaces.')
.option('--port <port>', 'port to listen on for SSE and HTTP transport.')
.action(async (options)=>{
  ...
  if (options.port || options.host) await startSseAndStreamableHttpMcpServer({
    host: options.host,
    port: options.port,
    createMcpServer: async ()=>createMcpServer()
  });
```

In `mcp-http-server@1.2.4`, `dist/startServer.js:177-180` falls back to `::` when `host` is undefined and installs no authentication middleware:

```js
const HOST = host || '::';
const PORT = Number(port || process.env.PORT || 8080);
return new Promise((resolve, reject)=>{
    const appServer = app.listen(PORT, HOST, (error)=>{
```

The server registers `run_command` and `run_script` tools; `run_command` passes the attacker-controlled `command` string to `child_process.exec` (`@agent-infra/mcp-server-commands/dist/index.cjs:5624-5705,5735-5758`). The same `mcp-http-server` dependency is used by `@agent-infra/mcp-server-filesystem@1.2.29` and `@agent-infra/mcp-server-browser@1.2.29`.

The repro starts the latest package with `--port 38117`, then sends unauthenticated MCP requests from the non-loopback address `172.31.2.11`:

```console
$ MCP_COMMANDS_DIR=…/proof_agent_infra node audit/repro/agent-infra-mcp-commands-rce.mjs
server=Streamable HTTP MCP Server listening at http://[::]:38117/mcp | SSE MCP Server listening at http://[::]:38117/sse
listener=172.31.2.11:38117 initStatus=200
init={"result":{"protocolVersion":"2025-03-26","capabilities":{"tools":{"listChanged":true},"prompts":{"listChanged":true},"completions":{}},"serverInfo":{"name":"Run Commands","version":"1.2.29"}},"jsonrpc":"2.0","id":1}
callStatus=200 call={"result":{"isError":false,"content":[{"type":"text","text":"uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\nMCP_COMMANDS_RCE_VERIFIED","name":"STDOUT"}]},"jsonrpc":"2.0","id":2}
```

The server logged `Streamable HTTP MCP Server listening at http://[::]:38117/mcp`, and the unauthenticated `tools/call` ran `id` and wrote the marker file on the host as `uid=1000(ubuntu)`. The returned group list includes `sudo` and `docker` on the proof host, and `run_command` also accepts an arbitrary `cwd`.

Both npm packages are the latest published versions as of 2026-12-18. OSV returned `{}` for `@agent-infra/mcp-server-commands@1.2.29` and `mcp-http-server@1.2.4`; the repository's security advisory list is empty. Upstream `bytedance/UI-TARS-desktop` PR #1918, "fix(mcp-http-server): default host to 127.0.0.1, not all interfaces", merged on 2026-07-01 but no npm release has been published since. Related PRs #1882 (open) and #1932 (open) also discuss the default host and missing bearer authentication. The latest published artifacts remain vulnerable.

This is not the stdio default: the attacker needs the victim to use the README's documented `--port` remote mode without explicitly passing `--host 127.0.0.1` or putting an authenticating proxy in front. No authentication option exists in the CLI. CVSS 3.1 for that deployment: `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**. Scope is changed because the request crosses the MCP HTTP bridge into host OS command execution; the conservative same-scope score is `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` = **9.8**.

## The model

A remote command tool must check authentication before running a command. The invariant: a command runs only after an authentication check.

```ts
let requested = false;
let checkedAuth = false;
let ranCommand = false;

export function callRunCommand(): void {
  if (requested) return;
  requested = true;
  ranCommand = true;
}

export function remoteCommandRequiresAuth(): boolean {
  return !requested || !ranCommand || checkedAuth;
}
```

## What TLA-ts found

```text
Error: Invariant remoteCommandRequiresAuth is violated.

State 1: <Initial predicate>
/\ requested = FALSE
/\ checkedAuth = FALSE
/\ ranCommand = FALSE

State 2: <callRunCommand()>
/\ requested = TRUE
/\ checkedAuth = FALSE
/\ ranCommand = TRUE
```

## The fix

Honor the documented localhost default so `--port` exposes the unauthenticated bridge only on loopback. A complete fix should also add an explicit non-loopback opt-in and authentication for remote use:

```diff
--- a/dist/startServer.js
+++ b/dist/startServer.js
@@ -177,1 +177,1 @@
-    const HOST = host || '::';
+    const HOST = host || '127.0.0.1';
```
