# Zigbee2MQTT 2.14.4 frontend WebSocket lets an unauthenticated remote client save an external converter and execute code

`zigbee2mqtt@2.14.4` is the latest npm release. When `frontend.enabled` is true and `frontend.auth_token` is unset, the Zigbee2MQTT frontend binds all interfaces and accepts unauthenticated WebSocket connections on `/api`. Any message sent there is forwarded verbatim into the internal MQTT message handler as a topic and payload. A remote client can therefore publish `bridge/request/converter/save` with arbitrary JavaScript; Zigbee2MQTT writes the file and immediately imports it, executing top-level code as the server user.

## The bug

With no `frontend.host` configured, the frontend calls `this.server.listen(port)` and binds all interfaces (`dist/extension/frontend.js:130-146`). Its WebSocket server is created at `/api` (`frontend.js:147`). The upgrade handler accepts every connection whenever `frontend.auth_token` is unset (`frontend.js:166-177`):

```js
const authToken = settings.get().frontend.auth_token;
if (!authToken || authToken === searchParams.get("token")) {
    this.wss.emit("connection", ws, request);
}
else {
    ws.close(4401, "Unauthorized");
}
```

Each incoming WebSocket message is parsed as `{topic, payload}` and passed directly to the MQTT message handler (`frontend.js:206-212`):

```js
const { topic, payload } = JSON.parse(message);
this.mqtt.onMessage(`${this.mqttBaseTopic}/${topic}`, Buffer.from(stringify_1.stringify(payload)));
```

The schema documents `frontend.auth_token` as disabled by default (`dist/util/settings.schema.json:436-441`). `advanced.enable_external_js` defaults to `true` (`settings.schema.json:829-835`, `dist/util/settings.js:138`), and the controller registers `ExternalConverters` and `ExternalExtensions` when it is truthy (`dist/controller.js:106-108,123-125`). `ExternalConverters` subscribes to `converter` request topics and stores files under `external_converters` (`dist/extension/externalConverters.js:9-12`). `ExternalJSExtension.onMQTTMessage` matches `bridge/request/converter/(save|remove)` (`dist/extension/externalJS.js:55-68,131-151`), and `save()` requires only a truthy name ending in `.mjs`, `.js`, or `.cjs` and truthy code (`externalJS.js:168-188`):

```js
node_fs_1.default.writeFileSync(filePath, code, "utf8");
this.symlinkNodeModulesIfNecessary();
const mod = await this.importFile(filePath);
```

`importFile()` copies the file to a temp path and dynamically imports it (`externalJS.js:214-228`), so top-level statements execute immediately. The shipped example configuration enables the frontend and omits `auth_token` (`data/configuration.example.yaml:11-14`). A brand-new auto-generated configuration sets `frontend.enabled: false` and `enable_external_js: false` (`dist/util/settings.js:171-196`), so the issue requires an existing or example-style config that enables the frontend without a token, with external JS left at its default.

A fresh install of `zigbee2mqtt@2.14.4` was started with the frontend enabled on port 8080, no `auth_token`, no `frontend.host`, and `advanced.enable_external_js` omitted. From non-loopback `172.31.2.11`, an unauthenticated WebSocket client sent `bridge/request/converter/save`; the response was `status: ok`, and the converter's top-level code executed immediately:

```console
$ ZIGBEE2MQTT_PACKAGE_DIR=…/node_modules/zigbee2mqtt /…/node-v24.24.0/bin/node audit/repro/zigbee2mqtt-frontend-ws-converter-rce.mjs
listener=http://172.31.2.11:8080/api
configLog="[2026-12-18 19:05:16] info: \tz2m: Started frontend on port 8080"
markerBeforeSave=ABSENT
saveResponse={"payload":{"data":{},"status":"ok"},"topic":"bridge/response/converter/save"}
markerAfterSave=FRONTEND_PWNED
rceId=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
startupLog=["[2026-12-18 19:05:16] info: \tz2m: Started frontend on port 8080","[2026-12-18 19:05:16] info: \tz2m: Zigbee2MQTT started!","[2026-12-18 19:05:17] info: \tz2m: Loaded external converter 'pwn.cjs'."]
```

The test environment has no physical Zigbee coordinator, so a test-only preload stubs `zigbee-herdsman` radio methods, and a local Aedes MQTT broker listens on `127.0.0.1:1883`. The frontend, WebSocket, MQTT request, save, and `importFile` code paths are unmodified. OSV returned `{}` for `zigbee2mqtt@2.14.4`. CVE-2026-71279 (affected through 2.12.0) covers path traversal in `getFilePath()` reachable over MQTT; this finding is a distinct unpatched network attack surface in 2.14.4 that needs no MQTT credentials and no traversal, though it shares the external-JS import primitive.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`): an unauthenticated remote client gets code execution as the Zigbee2MQTT process user. It is `S:U` because the converter runs under the server's OS user. Preconditions are explicit: the frontend must be enabled without `auth_token`, the port must be reachable, and `advanced.enable_external_js` must be omitted or true (the default for existing configs; fresh minimal configs explicitly disable both). Setting `frontend.auth_token` rejects unauthenticated sockets with `4401 Unauthorized`, setting `advanced.enable_external_js: false` disables the save handler, and binding `frontend.host: 127.0.0.1` removes network exposure.

## The model

An unauthenticated frontend WebSocket must not be able to execute code through external converter loading. The invariant: converter saves require an authenticated client and external JS being enabled.

```ts
let frontendListening = false;
let authTokenConfigured = false;
let clientAuthenticated = false;
let converterSaved = false;
let converterImported = false;
let codeExecuted = false;

export function startFrontend(): void {
  if (frontendListening) return;
  frontendListening = true;
}

export function configureAuthToken(): void {
  if (!frontendListening || authTokenConfigured) return;
  authTokenConfigured = true;
}

export function connectUnauthenticatedClient(): void {
  if (!frontendListening || clientAuthenticated) return;
  clientAuthenticated = false;
}

export function saveConverter(): void {
  if (!frontendListening || converterSaved) return;
  converterSaved = true;
}

export function importConverter(): void {
  if (!converterSaved || converterImported) return;
  converterImported = true;
}

export function executeConverterCode(): void {
  if (!converterImported || codeExecuted) return;
  codeExecuted = true;
}

export function converterExecutionRequiresAuthToken(): boolean {
  return !codeExecuted || authTokenConfigured;
}
```

## What TLA-ts found

```text
Error: Invariant converterExecutionRequiresAuthToken is violated.

State 1: <Initial predicate>
/\ frontendListening = FALSE
/\ authTokenConfigured = FALSE
/\ clientAuthenticated = FALSE
/\ converterSaved = FALSE
/\ converterImported = FALSE
/\ codeExecuted = FALSE

State 2: <startFrontend()>
/\ frontendListening = TRUE
/\ authTokenConfigured = FALSE
/\ clientAuthenticated = FALSE
/\ converterSaved = FALSE
/\ converterImported = FALSE
/\ codeExecuted = FALSE

State 3: <connectUnauthenticatedClient()>
/\ frontendListening = TRUE
/\ authTokenConfigured = FALSE
/\ clientAuthenticated = FALSE
/\ converterSaved = FALSE
/\ converterImported = FALSE
/\ codeExecuted = FALSE

State 4: <saveConverter()>
/\ frontendListening = TRUE
/\ authTokenConfigured = FALSE
/\ clientAuthenticated = FALSE
/\ converterSaved = TRUE
/\ converterImported = FALSE
/\ codeExecuted = FALSE

State 5: <importConverter()>
/\ frontendListening = TRUE
/\ authTokenConfigured = FALSE
/\ clientAuthenticated = FALSE
/\ converterSaved = TRUE
/\ converterImported = TRUE
/\ codeExecuted = FALSE

State 6: <executeConverterCode()>
/\ frontendListening = TRUE
/\ authTokenConfigured = FALSE
/\ clientAuthenticated = FALSE
/\ converterSaved = TRUE
/\ converterImported = TRUE
/\ codeExecuted = TRUE
```

## The fix

Require a configured auth token before emitting frontend WebSocket connections:

```diff
--- a/dist/extension/frontend.js
+++ b/dist/extension/frontend.js
@@ -168,7 +168,11 @@
             // biome-ignore lint/style/noNonNullAssertion: `Only valid for request obtained from Server`
             const { searchParams } = new URL(request.url, "http://localhost"); // dummy base, may not be absolute
             const authToken = settings.get().frontend.auth_token;
-            if (!authToken || authToken === searchParams.get("token")) {
+            if (!authToken) {
+                ws.close(4401, "Auth token not configured");
+                return;
+            }
+            if (authToken === searchParams.get("token")) {
                 this.wss.emit("connection", ws, request);
             }
             else {
```
