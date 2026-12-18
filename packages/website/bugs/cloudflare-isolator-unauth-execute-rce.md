# `@sandboxxjs/cloudflare-isolator` 0.5.1 binds an unauthenticated wildcard `/execute` API that runs attacker code in Docker

`@sandboxxjs/cloudflare-isolator@0.5.1` is the latest npm release of a standalone Docker-based code execution server. Its compiled binary listens on port `8080` on all interfaces with `Bun.serve({ port: PORT })` and no `hostname`, and its `POST /execute` route accepts arbitrary `code`, `mode`, `runtime`, `env` and `timeout` without authentication. A remote client can run shell, Node or Python code as root inside an ephemeral Docker container; the service removed the source directory from upstream `main`, but the published npm package remains vulnerable. The attacker gets code execution inside the container, not the host; no container escape or host mount was proven.

## The bug

Upstream tag `v0.5.1` (`Deepractice/SandboX`, commit `bae11a1d264a73bafd0bdcf40ac8c7116aeb292e`) contains `services/cloudflare-isolator/src/server.ts`. The server defaults to port `8080` and passes no hostname to `Bun.serve`, which binds the wildcard address (`server.ts:15-19`):

```ts
const PORT = Number(process.env.PORT) || 8080;

Bun.serve({
  port: PORT,
  async fetch(request) {
```

`/health` and `POST /execute` are handled with no auth check (`server.ts:23-32`):

```ts
if (url.pathname === "/health") {
  return Response.json({ status: "ok", runtime: "bun" });
}

if (url.pathname === "/execute" && request.method === "POST") {
  try {
    const body = (await request.json()) as ExecuteRequest;
    const result = await executeCode(body);
    return Response.json(result);
```

`executeCode` builds `docker run --rm -i --network none --memory 128m --cpus 0.5 <image> ...<command>` from attacker input (`server.ts:53-87`). `getCommand` maps `mode: "shell"` to `["sh", "-c", code]`, `execute` to `node -e code` / `python3 -c code`, and `evaluate` to `node -p code` / Python `print(code)` (`server.ts:137-169`). The published tarball contains only `dist/cli.js` and precompiled binaries (`linux-x64`, `darwin-x64`, `darwin-arm64`), which spawn directly with `process.env`; there is no auth or host-bind option, only `PORT`.

A fresh install of `@sandboxxjs/cloudflare-isolator@0.5.1` was started with no configuration. `ss` showed `*:8080`; unauthenticated requests from non-loopback `172.31.2.11` returned `/health` 200 and executed shell and Node code as container root:

```console
$ ISOLATOR_DIR=…/verify-sandboxx node audit/repro/cloudflare-isolator-execute-rce.mjs
health={"status":"ok","runtime":"bun"}
executeStatus=200
executeStdout="uid=0(root) gid=0(root) groups=0(root),0(root),1(bin),2(daemon),3(sys),4(adm),6(disk),10(wheel),11(floppy),20(dialout),26(tape),27(video)\nSANDBOXX_RCE_MARKER\nLinux 96b3ce88e289 7.0.0-1021-aws #22~24.04.1-Ubuntu SMP PREEMPT Wed Dec  2 14:32:18 UTC 2026 x86_64 Linux"
executeExitCode=0
```

The proof pulled `node:22-alpine` for the host Docker daemon and used the default `--network none` container; the container was removed by `--rm`. `GET /nonexistent` returned `404`. OSV returned `{}` for `@sandboxxjs/cloudflare-isolator@0.5.1`; npm still reports `latest: 0.5.1` (published 2026-01-25, not deprecated) even though upstream removed the service in a later refactor.

CVSS 3.1 is **8.6** honestly (`AV:N/AC:L/PR:N/UI:N/S:U/C:L/I:L/A:H`): the attacker gets arbitrary root code inside an ephemeral container with no host volumes or network, can read the image contents and consume unbounded host containers (each request can set a long `timeout`), but no host filesystem or host-network access was proven. If container-root control is treated as full confidentiality/integrity of the execution environment, the score is **9.8** (`C:H/I:H/A:H`); that is not a host escape. Preconditions: the operator started the server (default port `8080`, wildcard), a Docker daemon is reachable, and the `node:22-alpine` or `python:3.12-alpine` image is present or pullable. Requiring a bearer token and binding `127.0.0.1` by default removes remote exposure.

## The model

A code-execution API must authenticate callers and bind beyond loopback only by explicit configuration. The invariant: attacker code cannot execute in a spawned container without authentication.

```ts
let serverStarted = false;
let wildcardBound = false;
let authRequired = false;
let clientAuthenticated = false;
let requestAccepted = false;
let containerExecuted = false;

export function startServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function bindWildcardInterface(): void {
  if (!serverStarted || wildcardBound) return;
  wildcardBound = true;
}

export function acceptUnauthenticatedExecute(): void {
  if (!wildcardBound || requestAccepted) return;
  requestAccepted = true;
}

export function runContainerCode(): void {
  if (!requestAccepted || containerExecuted) return;
  containerExecuted = true;
}

export function containerExecutionRequiresAuth(): boolean {
  return !containerExecuted || authRequired || clientAuthenticated;
}
```

## What TLA-ts found

```text
Error: Invariant containerExecutionRequiresAuth is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ wildcardBound = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ requestAccepted = FALSE
/\ containerExecuted = FALSE

State 2: <startServer()>
/\ serverStarted = TRUE
/\ wildcardBound = FALSE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ requestAccepted = FALSE
/\ containerExecuted = FALSE

State 3: <bindWildcardInterface()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ requestAccepted = FALSE
/\ containerExecuted = FALSE

State 4: <acceptUnauthenticatedExecute()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ requestAccepted = TRUE
/\ containerExecuted = FALSE

State 5: <runContainerCode()>
/\ serverStarted = TRUE
/\ wildcardBound = TRUE
/\ authRequired = FALSE
/\ clientAuthenticated = FALSE
/\ requestAccepted = TRUE
/\ containerExecuted = TRUE
```

## The fix

Require a bearer token and bind loopback unless `HOST` is set:

```diff
--- a/services/cloudflare-isolator/src/server.ts
+++ b/services/cloudflare-isolator/src/server.ts
@@ -15,6 +15,11 @@
 const PORT = Number(process.env.PORT) || 8080;
+const AUTH_TOKEN = process.env.ISOLATOR_AUTH_TOKEN;
 
 Bun.serve({
   port: PORT,
+  hostname: process.env.HOST || "127.0.0.1",
   async fetch(request) {
+    if (!AUTH_TOKEN || request.headers.get("authorization") !== `Bearer ${AUTH_TOKEN}`) {
+      return new Response("Unauthorized", { status: 401 });
+    }
     const url = new URL(request.url);
```
