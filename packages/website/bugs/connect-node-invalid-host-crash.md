# @connectrpc/connect-node 2.4.1 crashes the Node process on a malformed Host header

`@connectrpc/connect-node@2.4.1`, published 2026-12-11, builds the universal request URL with `new URL(pathname, \`${protocol}://${authority}\`)`from the attacker-controlled`Host`header. A raw HTTP/1.1 request with`Host: a b`to a registered Connect RPC route throws`TypeError: Invalid URL`synchronously inside the request listener. When the adapter is used as an`http.RequestListener`, as documented, Node has no handler for that exception and terminates the process. Normal requests to the same route return HTTP 200.

## The bug

The installed package at `dist/cjs/node-universal-handler.js:67-75` takes the authority from `nodeRequest.headers.host` for HTTP/1.1 and validates only that it is defined:

```js
const authority = "authority" in nodeRequest ? nodeRequest.authority : nodeRequest.headers.host;
const pathname = (_a = nodeRequest.url) !== null && _a !== void 0 ? _a : "";
if (authority === undefined) {
  throw new connect_1.ConnectError(
    "unable to determine request authority from Node.js server request",
    connect_1.Code.Internal,
  );
}
```

At `dist/cjs/node-universal-handler.js:117-120` it parses the URL without catching `TypeError`:

```js
return {
    httpVersion: nodeRequest.httpVersion,
    method: (_b = nodeRequest.method) !== null && _b !== void 0 ? _b : "",
    url: new URL(pathname, `${protocol}://${authority}`).toString(),
```

`connectNodeAdapter()` at `dist/cjs/connect-node-adapter.js:38-46` calls `universalRequestFromNodeRequest(req, res, ...)` synchronously inside `nodeRequestHandler`, with no `try`/`catch`. A `Host` header containing a space is accepted by Node's HTTP parser and reaches this call.

A fresh exact install of `@connectrpc/connect-node@2.4.1` with `@connectrpc/connect@2.4.1` and `@bufbuild/protobuf@2.17.0` was served on non-loopback `172.31.2.11:34317` with one JSON RPC route. A normal POST to `/demo.Echo/Say` returned `HTTP/1.1 200 OK` and `{"text":"echo:hi"}`. The same POST with `Host: a b` received an empty response and the server exited with code 1:

```console
$ CONNECT_NODE_MODULES=…/node_modules node audit/repro/connect-node-invalid-host-crash.mjs
normal_status_line=HTTP/1.1 200 OK
normal_body={"text":"echo:hi"}
malformed_host_response=""
server_exit_code=1
server_exit_signal=null
server_stderr_first_lines=
node:internal/url:911
      href = bindingUrl.parse(input, base, true);
                        ^

TypeError: Invalid URL
```

OSV returns `{}` for `@connectrpc/connect-node@2.4.1` and `@connectrpc/connect@2.4.1`. The upstream fix `connectrpc/connect-es` commit `bea77ba7a48d16b153769a366ef8b3e413945dcb` (PR `#1948`, 2026-12-17) adds `rejectInvalidNodeRequest()` and returns HTTP 400 for invalid authorities before converting the request; it is not in npm `latest` `2.4.1`.

CVSS 3.1 is **7.5** (`AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H`). Preconditions: the server exposes a Connect route through `connectNodeAdapter()` without an application `uncaughtException` handler; a supervisor that restarts workers turns the crash into a restart loop rather than permanent downtime. Other adapters changed by the same fix (Express, Fastify, Next.js) were not separately live-proved here.

## The model

A request with a malformed `Host` header must not terminate the server. The invariant: the process has not exited unless the request-listener error was caught.

```ts
let serverListening = false;
let rpcRouteRegistered = false;
let invalidHostHeaderParsed = false;
let urlConstructionThrew = false;
let requestListenerCaughtError = false;
let serverProcessExited = false;

export function startConnectNodeServer(): void {
  if (serverListening) return;
  serverListening = true;
}

export function registerRpcRoute(): void {
  if (!serverListening || rpcRouteRegistered) return;
  rpcRouteRegistered = true;
}

export function sendRequestWithInvalidHost(): void {
  if (!rpcRouteRegistered || invalidHostHeaderParsed) return;
  invalidHostHeaderParsed = true;
}

export function buildUniversalRequestUrl(): void {
  if (!invalidHostHeaderParsed || urlConstructionThrew) return;
  urlConstructionThrew = true;
}

export function uncaughtRequestListenerError(): void {
  if (!urlConstructionThrew || requestListenerCaughtError || serverProcessExited) return;
  serverProcessExited = true;
}

export function catchRequestListenerError(): void {
  if (!urlConstructionThrew || requestListenerCaughtError) return;
  requestListenerCaughtError = true;
}

export function malformedHostNeverTerminatesServer(): boolean {
  return !serverProcessExited;
}
```

## What TLA-ts found

```text
Error: Invariant malformedHostNeverTerminatesServer is violated.

State 1: <Initial predicate>
/\ serverListening = FALSE
/\ rpcRouteRegistered = FALSE
/\ invalidHostHeaderParsed = FALSE
/\ urlConstructionThrew = FALSE
/\ requestListenerCaughtError = FALSE
/\ serverProcessExited = FALSE

State 2: <startConnectNodeServer()>
/\ serverListening = TRUE
/\ rpcRouteRegistered = FALSE
/\ invalidHostHeaderParsed = FALSE
/\ urlConstructionThrew = FALSE
/\ requestListenerCaughtError = FALSE
/\ serverProcessExited = FALSE

State 3: <registerRpcRoute()>
/\ serverListening = TRUE
/\ rpcRouteRegistered = TRUE
/\ invalidHostHeaderParsed = FALSE
/\ urlConstructionThrew = FALSE
/\ requestListenerCaughtError = FALSE
/\ serverProcessExited = FALSE

State 4: <sendRequestWithInvalidHost()>
/\ serverListening = TRUE
/\ rpcRouteRegistered = TRUE
/\ invalidHostHeaderParsed = TRUE
/\ urlConstructionThrew = FALSE
/\ requestListenerCaughtError = FALSE
/\ serverProcessExited = FALSE

State 5: <buildUniversalRequestUrl()>
/\ serverListening = TRUE
/\ rpcRouteRegistered = TRUE
/\ invalidHostHeaderParsed = TRUE
/\ urlConstructionThrew = TRUE
/\ requestListenerCaughtError = FALSE
/\ serverProcessExited = FALSE

State 6: <uncaughtRequestListenerError()>
/\ serverListening = TRUE
/\ rpcRouteRegistered = TRUE
/\ invalidHostHeaderParsed = TRUE
/\ urlConstructionThrew = TRUE
/\ requestListenerCaughtError = FALSE
/\ serverProcessExited = TRUE
```

## The fix

Upstream validates the Node authority and rejects an invalid `Host` header with HTTP 400 in each framework adapter before building the universal request:

```diff
--- a/packages/connect-express/src/express-connect-middleware.ts
+++ b/packages/connect-express/src/express-connect-middleware.ts
@@ -23,6 +23,7 @@ import type { UniversalHandler } from "@connectrpc/connect/protocol";
 import {
   compressionBrotli,
   compressionGzip,
+  rejectInvalidNodeRequest,
   universalRequestFromNodeRequest,
   universalResponseToNodeResponse,
 } from "@connectrpc/connect-node";
@@ -85,6 +86,12 @@ export function expressConnectMiddleware(
     if (!uHandler) {
       return next();
     }
+    const rejection = rejectInvalidNodeRequest(req);
+    if (rejection !== undefined) {
+      res.writeHead(rejection.status);
+      res.end();
+      return;
+    }
     const uReq = universalRequestFromNodeRequest(
       req,
       res,
--- a/packages/connect-fastify/src/fastify-connect-plugin.ts
+++ b/packages/connect-fastify/src/fastify-connect-plugin.ts
@@ -26,6 +26,7 @@ import * as protoGrpc from "@connectrpc/connect/protocol-grpc";
 import {
   compressionBrotli,
   compressionGzip,
+  rejectInvalidNodeRequest,
   universalRequestFromNodeRequest,
   universalResponseToNodeResponse,
 } from "@connectrpc/connect-node";
@@ -112,6 +113,10 @@ export function fastifyConnectPlugin(
       {},
       async function handleFastifyRequest(req, reply) {
         try {
+          const rejection = rejectInvalidNodeRequest(req.raw);
+          if (rejection !== undefined) {
+            return reply.code(rejection.status).send();
+          }
           const uRes = await uHandler(
             universalRequestFromNodeRequest(
               req.raw,
--- a/packages/connect-next/src/connect-nextjs-adapter.ts
+++ b/packages/connect-next/src/connect-nextjs-adapter.ts
@@ -22,6 +22,7 @@ import type { UniversalHandler } from "@connectrpc/connect/protocol";
 import {
   compressionBrotli,
   compressionGzip,
+  rejectInvalidNodeRequest,
   universalRequestFromNodeRequest,
   universalResponseToNodeResponse,
 } from "@connectrpc/connect-node";
@@ -109,6 +110,12 @@ export function nextJsApiRouter(options: NextJsApiRouterOptions): ApiRoute {
       return;
     }
     try {
+      const rejection = rejectInvalidNodeRequest(req);
+      if (rejection !== undefined) {
+        res.writeHead(rejection.status);
+        res.end();
+        return;
+      }
       const uRes = await uHandler(
         universalRequestFromNodeRequest(
           req,
--- a/packages/connect-node/src/connect-node-adapter.ts
+++ b/packages/connect-node/src/connect-node-adapter.ts
@@ -21,6 +21,7 @@ import type {
 import type { UniversalHandler } from "@connectrpc/connect/protocol";
 import { uResponseNotFound } from "@connectrpc/connect/protocol";
 import {
+  rejectInvalidNodeRequest,
   universalRequestFromNodeRequest,
   universalResponseToNodeResponse,
 } from "./node-universal-handler.js";
@@ -94,6 +95,12 @@ export function connectNodeAdapter(
       (options.fallback ?? fallback)(req, res);
       return;
     }
+    const rejection = rejectInvalidNodeRequest(req);
+    if (rejection !== undefined) {
+      res.writeHead(rejection.status);
+      res.end();
+      return;
+    }
     const uReq = universalRequestFromNodeRequest(
       req,
       res,
--- a/packages/connect-node/src/index.ts
+++ b/packages/connect-node/src/index.ts
@@ -23,6 +23,7 @@ export { connectNodeAdapter } from "./connect-node-adapter.js";
 export type { ConnectNodeAdapterOptions } from "./connect-node-adapter.js";

 export {
+  rejectInvalidNodeRequest,
   universalRequestFromNodeRequest,
   universalResponseToNodeResponse,
 } from "./node-universal-handler.js";
--- a/packages/connect-node/src/node-universal-handler.ts
+++ b/packages/connect-node/src/node-universal-handler.ts
@@ -16,7 +16,6 @@ import type * as http from "node:http";
 import * as http2 from "node:http2";
 import type * as stream from "node:stream";
 import type { JsonValue } from "@bufbuild/protobuf";
-import { Code, ConnectError } from "@connectrpc/connect";
 import type {
   UniversalServerRequest,
   UniversalServerResponse,
@@ -68,6 +67,10 @@ export type NodeServerResponse = (
  * This function helps to implement adapters to server frameworks running
  * on Node.js. Please be careful using this function in your own code, as we
  * may have to make changes to it in the future.
+ *
+ * The `url` of the result can always be parsed with `URL`, and its path and
+ * query are exactly what the client sent. To reject a request with an invalid
+ * Host header, call rejectInvalidNodeRequest() first.
  */
 export function universalRequestFromNodeRequest(
   nodeRequest: NodeServerRequest,
@@ -105,17 +108,6 @@ export function universalRequestFromNodeRequest(
   const encrypted =
     "encrypted" in nodeRequest.socket && nodeRequest.socket.encrypted;
   const protocol = encrypted ? "https" : "http";
-  const authority =
-    "authority" in nodeRequest
-      ? nodeRequest.authority
-      : nodeRequest.headers.host;
-  const pathname = nodeRequest.url ?? "";
-  if (authority === undefined) {
-    throw new ConnectError(
-      "unable to determine request authority from Node.js server request",
-      Code.Internal,
-    );
-  }
   const body =
     parsedJsonBody !== undefined
       ? parsedJsonBody
@@ -165,7 +157,7 @@ export function universalRequestFromNodeRequest(
   return {
     httpVersion: nodeRequest.httpVersion,
     method: nodeRequest.method ?? "",
-    url: new URL(pathname, `${protocol}://${authority}`).toString(),
+    url: requestUrl(nodeRequest, protocol),
     header: nodeHeaderToWebHeader(nodeRequest.headers),
     body,
     signal: abortController.signal,
@@ -173,6 +165,73 @@ export function universalRequestFromNodeRequest(
   };
 }

+/**
+ * Returns the response for a Node.js server request that must be rejected,
+ * or undefined. Call it before universalRequestFromNodeRequest(), which
+ * accepts every request.
+ *
+ * Rejects an invalid Host header with HTTP 400, see
+ * https://www.rfc-editor.org/rfc/rfc9112#section-3.2
+ */
+export function rejectInvalidNodeRequest(
+  nodeRequest: NodeServerRequest,
+): UniversalServerResponse | undefined {
+  const authority = requestAuthority(nodeRequest);
+  if (authority !== undefined && !isAuthority(authority)) {
+    return { status: 400 };
+  }
+  return undefined;
+}
+
+/**
+ * Returns whether a value from the client is safe as the authority of a URL:
+ * a host with an optional port that `URL` can parse. See
+ * https://www.rfc-editor.org/rfc/rfc9110#section-7.2
+ */
+function isAuthority(value: string): boolean {
+  return (
+    /^(\[[\da-f:.]+\]|[\w.~!$&'()*+,;=%-]+)(:\d*)?$/i.test(value) &&
+    URL.canParse(`http://${value}/`)
+  );
+}
+
+/**
+ * Returns the Host header, or :authority with HTTP/2, as sent.
+ */
+function requestAuthority(nodeRequest: NodeServerRequest): string | undefined {
+  return "authority" in nodeRequest
+    ? nodeRequest.authority
+    : nodeRequest.headers.host;
+}
+
+/**
+ * Returns the URL of a request, with the path and query as the client sent
+ * them. Never throws, and the result is always a valid URL. See
+ * https://www.rfc-editor.org/rfc/rfc9112#section-3.3
+ */
+function requestUrl(nodeRequest: NodeServerRequest, scheme: string): string {
+  let target = nodeRequest.url ?? "";
+  if (!target.startsWith("/")) {
+    if (URL.canParse(target)) {
+      // A request target in absolute-form already is a URL, and its authority
+      // takes precedence over the Host header.
+      // See https://www.rfc-editor.org/rfc/rfc9112#section-3.2.2
+      return target;
+    }
+    target = `/${target}`;
+  }
+  const authority = requestAuthority(nodeRequest);
+  if (authority !== undefined && isAuthority(authority)) {
+    return `${scheme}://${authority}${target}`;
+  }
+  // A Host header is not required with HTTP/1.0. As RFC 9112, section 3.3
+  // allows, we fall back to the address the request was received on, or to
+  // localhost if it was not received on an IP socket.
+  const { localAddress, localFamily, localPort } = nodeRequest.socket;
+  const address = `${localFamily === "IPv6" ? `[${localAddress}]` : localAddress}:${localPort}`;
+  return `${scheme}://${isAuthority(address) ? address : "localhost"}${target}`;
+}
+
 /**
  * Writes a UniversalServerResponse to a Node.js server response.
  * This function helps to implement adapters to server frameworks running
```
