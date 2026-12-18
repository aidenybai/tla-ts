# React Native 0.89.1 dev middleware accepts remote inspector debuggers with a spoofed local Origin

`@react-native/dev-middleware@0.89.1` is the latest npm release and is used by the default React Native CLI dev server. Its inspector proxy lists connected devices and pages at `/json` without authentication, accepts device registration at `/inspector/device`, and accepts debugger connections at `/inspector/debug`. The debugger WebSocket checks only the attacker-controlled `Origin` header's hostname against `localhost`, `127.0.0.1`, `0.0.0.0`, or `[::]`, so a remote network client can connect with `Origin: http://localhost:<port>` and send Chrome DevTools Protocol commands to the attached React Native app. The default React Native CLI passes an empty host to Metro, which binds the dev server to all interfaces while logging `localhost`.

## The bug

The debugger WebSocket server's entire `verifyClient` check is hostname-only and never inspects the client socket's remote address or any token (`dist/inspector-proxy/InspectorProxy.js:26-31,369-387`):

```js
const WS_DEBUGGER_ALLOWED_ORIGIN_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "0.0.0.0",
  "[::]",
]);
...
verifyClient: (info) => {
  if (this.#serverBaseUrl.origin === info.origin) {
    return true;
  }
  if (URL.canParse(info.origin)) {
    const { hostname } = new URL(info.origin);
    if (WS_DEBUGGER_ALLOWED_ORIGIN_HOSTNAMES.has(hostname)) {
      return true;
    }
  }
  return false;
},
```

A non-browser network client controls the WebSocket `Origin` header, so `Origin: http://localhost:<port>` passes from any IP address. Pages are enumerated without credentials at `/json` and `/json/list` (`InspectorProxy.js:146-159`), and the advertised WebSocket URL is built from the request `Host` header (`dist/utils/getBaseUrlFromRequest.js:7-18`). Device connections at `/inspector/device` require no credentials and register arbitrary device IDs (`InspectorProxy.js:236-273`).

When a debugger connects to `/inspector/debug?device=...&page=...` (`InspectorProxy.js:389-464`), every WebSocket message is parsed as JSON and forwarded to the device as a `wrappedEvent` (`dist/inspector-proxy/Device.js:293-323`):

```js
const debuggerRequest = JSON.parse(message);
...
this.#sendMessageToDevice({
  event: "wrappedEvent",
  payload: {
    pageId: this.#mapToDevicePageId(pageId),
    wrappedEvent: JSON.stringify(processedReq),
    sessionId,
  },
});
```

Device responses are forwarded back to the debugger socket (`Device.js:467-512`). A standard CDP `Runtime.evaluate` therefore reaches the app's Hermes runtime, where it executes JavaScript with the app's data, network access, and native-module bridges.

The default React Native CLI binds the dev server to all interfaces: `--host` defaults to `""` (`@react-native/community-cli-plugin@0.89.1/dist/commands/start.js:23-26`), only the logged hostname falls back to `localhost` (`dist/dev-server/runDevServer.js:66`), and `args.host` is passed to Metro (`runDevServer.js:149-150`), which calls `httpServer.listen(config.server.port, host, ...)` (`metro@0.88.2/src/index.js:273`) with an empty host. In Node this listens on `::` (all interfaces).

A fresh install of `@react-native/dev-middleware@0.89.1` was started with `createDevMiddleware({ serverBaseUrl: "http://localhost:18890", unstable_experiments: { enableStandaloneFuseboxShell: false } })` and listened on `::`. A device client registered over `/inspector/device` and implemented the device side of the normal `getPages`/`wrappedEvent` inspector protocol; it is a protocol stub, not a physical device. From non-loopback `172.31.2.11`, `/json` disclosed the page and debugger URL, a debugger WebSocket with `Origin: http://localhost:18890` opened, and the CDP `Runtime.evaluate` request reached the device and returned its response. Negative origins were rejected with 401:

```console
$ RN_DEV_MIDDLEWARE_PACKAGE_DIR=…/node_modules/@react-native/dev-middleware node audit/repro/react-native-inspector-origin-bypass.mjs
listenerBind={"address":"::","family":"IPv6","port":18890}
remoteBase=http://172.31.2.11:18890
jsonStatus=200
jsonFirstPage={"id":"fakedev-page1","appId":"com.example.app","deviceName":"Pixel","vm":"Hermes","webSocketDebuggerUrl":"ws://172.31.2.11:18890/inspector/debug?device=fakedev&page=page1"}
spoofedOriginOpen=true
spoofedOriginResponse={"id":1,"result":{"result":{"type":"string","value":"EXECUTED:process.env.SECRET"}}}
deviceEvents=["{\"event\":\"getPages\"}","{\"event\":\"connect\",\"payload\":{\"pageId\":\"page1\",\"sessionId\":\"6cef447a-72ba-44a1-ab5a-1fc45c2f5145\"}}","{\"event\":\"wrappedEvent\",\"payload\":{\"pageId\":\"page1\",\"wrappedEvent\":\"{\\\"id\\\":1,\\\"method\\\":\\\"Runtime.evaluate\\\",\\\"params\\\":{\\\"expression\\\":\\\"process.env.SECRET\\\"}}\",\"sessionId\":\"6cef447a-72ba-44a1-ab5a-1fc45c2f5145\"}}"]
evilOriginStatus=401
noOriginStatus=401
serverOriginErrors=["Connection from DevTools failed to be established for origin '%s' and path '%s'. Was expecting origin: '%s', or origin hostname to be one of: %s http://evil.example /inspector/debug?device=fakedev&page=page1 http://localhost:18890 localhost, 127.0.0.1, 0.0.0.0, [::]","Connection from DevTools failed to be established for origin '%s' and path '%s'. Was expecting origin: '%s', or origin hostname to be one of: %s undefined /inspector/debug?device=fakedev&page=page1 http://localhost:18890 localhost, 127.0.0.1, 0.0.0.0, [::]"]
```

OSV returned `{}` for `@react-native/dev-middleware@0.89.1`, and upstream React Native `main` still contains the hostname-only check. CVE-2025-11953 (Metro4Shell) is a different vulnerability in `@react-native-community/cli-server-api` `/open-url`, not this inspector WebSocket check.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`): an unauthenticated network peer gets debugger access that can execute JavaScript in the attached app's runtime, read app data, call its native modules, and reload or stop it. The conservative `S:U` score treats the dev server and app session as one scope; if the app runtime is scored as a separate security authority (`S:C`), the same metrics give **10.0**. The live proof above uses a protocol stub for the device and demonstrates `/json` disclosure, spoofed-Origin WebSocket acceptance, and CDP forwarding; it did not attach a physical iOS/Android device or prove host-OS command execution. A browser page cannot set an arbitrary `Origin` on a WebSocket handshake, so the attacker is a LAN/VPN network peer or another non-browser client. Expo CLI wraps `/inspector/debug` with an additional loopback check and is not affected by this exact path. Setting `--host 127.0.0.1` or firewalling the dev server port limits exposure.

## The model

A debugger connection must only be accepted from a local peer. The invariant: a remote peer cannot connect a debugger and execute a CDP command in the app runtime.

```ts
let serverListening = false;
let peerIsRemote = false;
let spoofedOriginAccepted = false;
let debuggerConnected = false;
let commandExecuted = false;

export function startDevServer(): void {
  if (serverListening) return;
  serverListening = true;
}

export function receiveRemotePeer(): void {
  if (!serverListening || peerIsRemote) return;
  peerIsRemote = true;
}

export function sendLocalOriginHeader(): void {
  if (!peerIsRemote || spoofedOriginAccepted) return;
  spoofedOriginAccepted = true;
}

export function connectDebugger(): void {
  if (!spoofedOriginAccepted || debuggerConnected) return;
  debuggerConnected = true;
}

export function executeAppRuntimeCommand(): void {
  if (!debuggerConnected || commandExecuted) return;
  commandExecuted = true;
}

export function debuggerExecutionRequiresLocalPeer(): boolean {
  return !commandExecuted || !peerIsRemote;
}
```

## What TLA-ts found

```text
Error: Invariant debuggerExecutionRequiresLocalPeer is violated.

State 1: <Initial predicate>
/\ serverListening = FALSE
/\ peerIsRemote = FALSE
/\ spoofedOriginAccepted = FALSE
/\ debuggerConnected = FALSE
/\ commandExecuted = FALSE

State 2: <startDevServer()>
/\ serverListening = TRUE
/\ peerIsRemote = FALSE
/\ spoofedOriginAccepted = FALSE
/\ debuggerConnected = FALSE
/\ commandExecuted = FALSE

State 3: <receiveRemotePeer()>
/\ serverListening = TRUE
/\ peerIsRemote = TRUE
/\ spoofedOriginAccepted = FALSE
/\ debuggerConnected = FALSE
/\ commandExecuted = FALSE

State 4: <sendLocalOriginHeader()>
/\ serverListening = TRUE
/\ peerIsRemote = TRUE
/\ spoofedOriginAccepted = TRUE
/\ debuggerConnected = FALSE
/\ commandExecuted = FALSE

State 5: <connectDebugger()>
/\ serverListening = TRUE
/\ peerIsRemote = TRUE
/\ spoofedOriginAccepted = TRUE
/\ debuggerConnected = TRUE
/\ commandExecuted = FALSE

State 6: <executeAppRuntimeCommand()>
/\ serverListening = TRUE
/\ peerIsRemote = TRUE
/\ spoofedOriginAccepted = TRUE
/\ debuggerConnected = TRUE
/\ commandExecuted = TRUE
```

## The fix

Require the debugger WebSocket to come from a loopback socket, not only a matching `Origin` header:

```diff
--- a/dist/inspector-proxy/InspectorProxy.js
+++ b/dist/inspector-proxy/InspectorProxy.js
@@ -365,8 +365,12 @@
     const wss = new _ws.default.Server({
       noServer: true,
       perMessageDeflate: false,
       maxPayload: 0,
       verifyClient: (info) => {
+        const { remoteAddress } = info.req.socket;
+        if (remoteAddress !== "127.0.0.1" && remoteAddress !== "::1" && remoteAddress !== "::ffff:127.0.0.1") {
+          return false;
+        }
         if (this.#serverBaseUrl.origin === info.origin) {
           return true;
         }
```
