# One WebSocket frame crashed the Vite dev server

Vite 8.4.4 forwards an unvalidated custom-event payload to its internal `vite:invalidate` and `vite:invoke` listeners. A client connects without an `Origin` header or token and sends `{"type":"custom","event":"vite:invalidate","data":null}`. The listener destructures `null`, the uncaught `TypeError` exits the dev server, and the process stops serving requests.

## The bug

The WebSocket message handler in `packages/vite/src/node/server/ws.ts:307-316` parses a frame, checks only that `type` is `custom` and `event` is present, and passes `parsed.data` to every listener:

```ts
socket.on("message", (raw) => {
  if (!customListeners.size) return;
  let parsed: any;
  try {
    parsed = JSON.parse(String(raw));
  } catch {}
  if (!parsed || parsed.type !== "custom" || !parsed.event) return;
  emitCustomEvent(parsed.event, parsed.data, socket);
});
```

The handshake accepts non-browser clients without the HMR token (`ws.ts:187-198`), and the comment states the rule: a client that can send a request without same-origin restrictions can already send a normal HTTP request. That is why no token is required when `Origin` is absent. The message handler trusts the shape of the payload, though, and two built-in listeners dereference it without a check:

```ts
// packages/vite/src/node/server/environment.ts:184-196
this.hot.on(
  'vite:invalidate',
  ({ path, message, firstInvalidatedBy }, client) => {
    this.invalidateModule(
      { path: unwrapId(path), message, firstInvalidatedBy },
      client,
    )
  },
)

// packages/vite/src/node/server/hmr.ts:320-321
listenerForInvokeHandler = async (payload, client) => {
  const responseInvoke = payload.id.replace('send', 'response') as
```

The measured run used `vite@8.4.4` on Node v26.15.1 with a clean app (an `index.html` and no config). The server answers `200`, then one WebSocket text frame with `data: null` kills it:

```console
$ node -p "require('./node_modules/vite/package.json').version"
8.4.4
$ node …/vite/bin/vite.js --host 127.0.0.1 --port 5193 --strictPort
$ curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5193/
200
$ node audit/repro/vite-ws-crash.mjs 5193 vite:invalidate null
OPEN
MSG {"type":"connected"}
ERR
CLOSE 1006
$ curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5193/
000
--- stderr ---
file:///…/dist/node/chunks/node.js:38111
		this.hot.on("vite:invalidate", ({ path, message, firstInvalidatedBy }, client) => {
		                                  ^

TypeError: Cannot destructure property 'path' of 'object null' as it is null.
    at file:///…/dist/node/chunks/node.js:38111:37
    at emitCustomEvent (file:///…/dist/node/chunks/node.js:25920:37)
    at WebSocket.<anonymous> (file:///…/dist/node/chunks/node.js:25930:4)

Node.js v26.15.1
```

Sending the same `data: null` to `vite:invoke` also exits the server, through an unhandled rejection in the async listener:

```console
$ node audit/repro/vite-ws-crash.mjs 5194 vite:invoke null
OPEN
MSG {"type":"connected"}
ERR
CLOSE 1006
$ curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:5194/
000
--- stderr ---
Error: UNHANDLED PROMISE REJECTION
  [cause]: TypeError: Cannot read properties of null (reading 'id')
      at listenerForInvokeHandler (file:///…/dist/node/chunks/node.js:26663:36)
      at emitCustomEvent (file:///…/dist/node/chunks/node.js:25920:37)
      at WebSocket.<anonymous> (file:///…/dist/node/chunks/node.js:25930:4)
```

One frame exits the process, and a later request gets connection refused until the server is restarted. Any network client that can reach the dev server can repeat the frame after each restart. When Vite listens on `127.0.0.1` the attacker needs a local process or a forwarded port; with `--host`, Docker port publishing, or a reverse proxy, it is reachable from the network. CVSS 3.1 for a network-exposed dev server: `AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H` = **7.5**. Preview mode has no custom-event WebSocket handler, so it is not affected.

## The model

The server parses a custom frame. Its payload is not an object. The invariant: an invalid payload must not kill the server.

```ts
let tested = false;
let payloadType = "";
let serverAlive = true;

export function deliver(type: "object" | "null"): void {
  if (tested) return;
  payloadType = type;
  // the vite:invalidate listener destructures payload directly
  serverAlive = type === "object";
  tested = true;
}

export function malformedPayloadKeepsServerAlive(): boolean {
  return !tested || payloadType !== "null" || serverAlive;
}
```

## What TLA-ts found

```text
Error: Invariant malformedPayloadKeepsServerAlive is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ payloadType = ""
/\ serverAlive = TRUE

State 2: <deliver("null")>
/\ tested = TRUE
/\ payloadType = "null"
/\ serverAlive = FALSE
```

## The fix

Check the payload shape before destructuring in the built-in listeners:

```diff
--- a/packages/vite/src/node/server/environment.ts
+++ b/packages/vite/src/node/server/environment.ts
@@ -184,6 +184,8 @@
     this.hot.on(
       'vite:invalidate',
-      ({ path, message, firstInvalidatedBy }, client) => {
+      (payload, client) => {
+        if (!payload || typeof payload !== 'object' || typeof payload.path !== 'string') return
+        const { path, message, firstInvalidatedBy } = payload
         this.invalidateModule(
           {
             path: unwrapId(path),
--- a/packages/vite/src/node/server/hmr.ts
+++ b/packages/vite/src/node/server/hmr.ts
@@ -320,4 +320,6 @@
       listenerForInvokeHandler = async (payload, client) => {
+        if (!payload || typeof payload !== 'object') return
+        if (typeof payload.id !== 'string') return
         const responseInvoke = payload.id.replace('send', 'response') as
           | 'response'
           | `response:${string}`
```
