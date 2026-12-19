# WAHA 2026.11.1 MCP `api-call` accepts absolute URLs and forwards the caller's API key

The official `devlikeapro/waha:latest-2026.11.1` image (`sha256:10269d02a020472ca6ed6d58a3a7c3a67cae6a551bb45ebdfe3492077121feaf`, published 2026-12-02) lets a caller with a valid WAHA API key use the MCP `api-call` tool with an absolute URL. The WAHA HTTP client sends the request to that host and attaches the caller's `X-Api-Key` header, producing authenticated server-side request forgery with arbitrary methods and request bodies.

## The bug

The MCP tool `api-call` at `src/apps/mcp/tools/api.tools.ts:43-62` passes the attacker-supplied `path` directly as the request URL:

```ts
async call({ path, method, body }: z.infer<typeof APIInput>) {
  return this.textRequest({
    method: method,
    url: path,
    data: body,
  });
}
```

`APIInput` at `src/apps/mcp/tools/api.zod.ts:3-13` describes `path` as an API path with "no host and protocol required" but does not validate that it is relative. `method` accepts `GET`, `POST`, `DELETE`, and `PATCH`, and `body` is arbitrary.

`McpService` at `src/apps/mcp/mcp.service.ts:28-30` constructs `WAHASelf` with the caller's `x-api-key`. The client in `src/apps/app_sdk/waha/WAHASelf.ts:27-40` sets `baseURL: http://localhost:<port>` and an `X-Api-Key` header, but in the released image axios defaults to `allowAbsoluteUrls: true`. An absolute `url` therefore overrides `baseURL` while the default instance headers, including the API key, go to the attacker-chosen host.

A fresh official image was run on non-loopback `172.31.2.11:33252` with an API key, plus a marker HTTP listener on `172.31.2.11:33253`. Unauthenticated `/mcp` returned 401; with the key, MCP `initialize` succeeded and `tools/call` on `api-call` reached the listener with the key attached:

```console
$ node audit/repro/waha-mcp-api-call-ssrf.mjs
image=devlikeapro/waha@sha256:10269d02a020472ca6ed6d58a3a7c3a67cae6a551bb45ebdfe3492077121feaf created=2026-12-02T07:16:27.293380817Z
waha listening=http://172.31.2.11:33252 listener=http://172.31.2.11:33253
unauth_mcp_status=401 response={"message":"Unauthorized","statusCode":401}
mcp_initialize_status=200 "serverInfo":{"name":"whatsapp-server-mcp","version":"2026.11.1 (WEBJS, CORE, linux/x64)"}
mcp_api_call_status=200 tool_result={"status":200,"response":"{\"marker\":\"tla-waha-ssrf-target-reached\",\"method\":\"GET\",\"path\":\"/waha-ssrf-proof?from=mcp\"}"}
listener_received=1 method=GET url=/waha-ssrf-proof?from=mcp x_api_key=tla-verify-waha-api-key
```

Upstream commit `a9370a6f4be0ae059f4037079e83aff21fd0beef` (2026-12-15) adds `allowAbsoluteUrls: false` to the `WAHASelf` axios instance and re-enables it only in `fetch()`. It is absent from the tested image. OSV npm queries for `waha`, `@waha/core`, and `@waha/structures` version `2026.11.1` returned `{}`, and no published WAHA advisory was found at test time.

CVSS 3.1 is **6.4** (`AV:N/AC:L/PR:L/UI:N/S:C/C:L/I:L/A:N`). Preconditions are a valid WAHA API key; the default container generates a random key unless `WAHA_API_KEY` is set, and MCP is enabled by default for the non-Mongo setup. The API key already grants WAHA API access, so the incremental impact is access to internal network services otherwise unreachable by the caller plus propagation of the key header to attacker-chosen hosts. The tool also permits `POST`, `DELETE`, and `PATCH` with arbitrary bodies, so reachable internal write APIs can raise impact; reaching a sensitive internal admin or metadata service could justify a higher score.

## The model

The `api-call` client must resolve relative paths against the WAHA origin and must not leak the API key to an external host. The invariant: any outbound API call stays on the WAHA origin without exporting the caller's key.

```ts
let apiKeyConfigured = false;
let mcpAuthenticated = false;
let mcpInitialized = false;
let apiCallInvoked = false;
let absoluteUrlSupplied = false;
let outboundRequestSent = false;
let outboundUrlWithinWahaOrigin = false;
let apiKeyLeakedToExternalHost = false;

export function configureApiKey(): void {
  if (apiKeyConfigured) return;
  apiKeyConfigured = true;
}

export function authenticateMcpCaller(): void {
  if (!apiKeyConfigured || mcpAuthenticated) return;
  mcpAuthenticated = true;
}

export function initializeMcpSession(): void {
  if (!mcpAuthenticated || mcpInitialized) return;
  mcpInitialized = true;
}

export function invokeApiCallTool(): void {
  if (!mcpInitialized || apiCallInvoked) return;
  apiCallInvoked = true;
}

export function supplyAbsoluteTargetUrl(): void {
  if (!apiCallInvoked || absoluteUrlSupplied) return;
  absoluteUrlSupplied = true;
}

export function sendRequestWithCallerApiKey(): void {
  if (!absoluteUrlSupplied || outboundRequestSent) return;
  outboundRequestSent = true;
  outboundUrlWithinWahaOrigin = false;
  apiKeyLeakedToExternalHost = true;
}

export function outboundRequestStaysOnWahaOrigin(): boolean {
  return (
    !outboundRequestSent || (outboundUrlWithinWahaOrigin && !apiKeyLeakedToExternalHost)
  );
}
```

## What TLA-ts found

```text
Error: Invariant outboundRequestStaysOnWahaOrigin is violated.

State 1: <Initial predicate>
/\ apiKeyConfigured = FALSE
/\ mcpAuthenticated = FALSE
/\ mcpInitialized = FALSE
/\ apiCallInvoked = FALSE
/\ absoluteUrlSupplied = FALSE
/\ outboundRequestSent = FALSE
/\ outboundUrlWithinWahaOrigin = FALSE
/\ apiKeyLeakedToExternalHost = FALSE

State 2: <configureApiKey()>
/\ apiKeyConfigured = TRUE
/\ mcpAuthenticated = FALSE
/\ mcpInitialized = FALSE
/\ apiCallInvoked = FALSE
/\ absoluteUrlSupplied = FALSE
/\ outboundRequestSent = FALSE
/\ outboundUrlWithinWahaOrigin = FALSE
/\ apiKeyLeakedToExternalHost = FALSE

State 3: <authenticateMcpCaller()>
/\ apiKeyConfigured = TRUE
/\ mcpAuthenticated = TRUE
/\ mcpInitialized = FALSE
/\ apiCallInvoked = FALSE
/\ absoluteUrlSupplied = FALSE
/\ outboundRequestSent = FALSE
/\ outboundUrlWithinWahaOrigin = FALSE
/\ apiKeyLeakedToExternalHost = FALSE

State 4: <initializeMcpSession()>
/\ apiKeyConfigured = TRUE
/\ mcpAuthenticated = TRUE
/\ mcpInitialized = TRUE
/\ apiCallInvoked = FALSE
/\ absoluteUrlSupplied = FALSE
/\ outboundRequestSent = FALSE
/\ outboundUrlWithinWahaOrigin = FALSE
/\ apiKeyLeakedToExternalHost = FALSE

State 5: <invokeApiCallTool()>
/\ apiKeyConfigured = TRUE
/\ mcpAuthenticated = TRUE
/\ mcpInitialized = TRUE
/\ apiCallInvoked = TRUE
/\ absoluteUrlSupplied = FALSE
/\ outboundRequestSent = FALSE
/\ outboundUrlWithinWahaOrigin = FALSE
/\ apiKeyLeakedToExternalHost = FALSE

State 6: <supplyAbsoluteTargetUrl()>
/\ apiKeyConfigured = TRUE
/\ mcpAuthenticated = TRUE
/\ mcpInitialized = TRUE
/\ apiCallInvoked = TRUE
/\ absoluteUrlSupplied = TRUE
/\ outboundRequestSent = FALSE
/\ outboundUrlWithinWahaOrigin = FALSE
/\ apiKeyLeakedToExternalHost = FALSE

State 7: <sendRequestWithCallerApiKey()>
/\ apiKeyConfigured = TRUE
/\ mcpAuthenticated = TRUE
/\ mcpInitialized = TRUE
/\ apiCallInvoked = TRUE
/\ absoluteUrlSupplied = TRUE
/\ outboundRequestSent = TRUE
/\ outboundUrlWithinWahaOrigin = FALSE
/\ apiKeyLeakedToExternalHost = TRUE
```

## The fix

Upstream disables absolute URL overrides on the WAHA client and turns them back on only for the dedicated `fetch()` path:

```diff
--- a/src/apps/app_sdk/waha/WAHASelf.ts
+++ b/src/apps/app_sdk/waha/WAHASelf.ts
@@ -33,6 +33,7 @@ export class WAHASelf {
     const url = `http://localhost:${port}`;
     this.client = axios.create({
       baseURL: url,
+      allowAbsoluteUrls: false,
       headers: {
         'X-Api-Key': key,
         'Content-Type': 'application/json',
@@ -46,6 +47,7 @@ export class WAHASelf {

   async fetch(url: string, opts?: RequestOptions): Promise<Buffer> {
     const response = await this.client.get(url, {
+      allowAbsoluteUrls: true,
       responseType: 'arraybuffer',
       signal: opts?.signal,
     });
```
