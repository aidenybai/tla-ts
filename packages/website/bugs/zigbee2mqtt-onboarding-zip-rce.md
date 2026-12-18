# Zigbee2MQTT 2.14.4 onboarding server binds 0.0.0.0 and accepts unauthenticated ZIP uploads that execute external converters

`zigbee2mqtt@2.14.4` is the latest npm release. On a fresh install with no `configuration.yaml`, Zigbee2MQTT starts an unauthenticated onboarding HTTP server that defaults to `http://0.0.0.0:8080`. `POST /submit-zip` accepts a base64 ZIP and extracts every entry into the Zigbee2MQTT data directory. An unauthenticated network client can upload `configuration.yaml` plus `external_converters/*.cjs`; after the onboarding server closes, Zigbee2MQTT re-reads the uploaded config and imports the converter, executing its top-level JavaScript as the server user.

## The bug

The onboarding URL defaults to all interfaces (`dist/util/onboarding.js:50-52`):

```js
function getServerUrl() {
    return new URL(process.env.Z2M_ONBOARD_URL ?? "http://0.0.0.0:8080");
}
```

The onboarding server exposes `/data` and `/submit-zip` without credentials (`dist/util/onboarding.js:87-100,144-180`). `GET /data` returns current settings, the settings schema, and discovered serial devices. `POST /submit-zip` base64-decodes the body and writes every ZIP entry under the data directory (`onboarding.js:53-79`), allowing the upload of executable extension files and the main config. No authentication token is checked.

Onboarding runs whenever `configuration.yaml` is absent, `onboarding: true`, or `Z2M_ONBOARD_FORCE_RUN=1` is set (`onboarding.js:270-285`). When the upload completes, the handler resolves the onboarding promise, the server closes, and `settings.reRead()` loads the uploaded configuration. The controller then starts Zigbee2MQTT and its extensions (`dist/controller.js:123-125,187-207`); `ExternalJSExtension.loadFiles()` dynamically imports every `.js`, `.cjs`, or `.mjs` file in `external_converters` (`dist/extension/externalJS.js:122-129,190-196,214-228`), executing top-level code during startup. Fresh generated defaults set `onboarding: true`, `frontend.enabled: false`, and `enable_external_js: false` (`dist/util/settings.js:171-196`), but the uploaded configuration controls the reloaded settings and omitting `advanced.enable_external_js` selects the schema default `true` (`dist/util/settings.schema.json:829-835`).

A fresh install of `zigbee2mqtt@2.14.4` with an empty data directory was started under Node 24.24.0. The onboarding listener reported `http://0.0.0.0:8080/` and answered from non-loopback `172.31.2.11`: `GET /data` returned HTTP 200 with the form page, schema, settings, and four discovered serial devices; `POST /submit-zip` returned `{"frontendUrl":null,"success":true}`; the uploaded config and converter were written; and the converter executed as the server started, creating the marker and `id` output:

```console
$ ZIGBEE2MQTT_PACKAGE_DIR=…/node_modules/zigbee2mqtt /…/node-v24.24.0/bin/node audit/repro/zigbee2mqtt-onboarding-zip-rce.mjs
onboardingDataStatus=200 page=form discoveredDevices=4 hasSchema=true
onboardingListener=http://172.31.2.11:8080
onboardingLogLine="Onboarding page is available at http://0.0.0.0:8080/"
markerBeforeUpload=ABSENT
submitZipStatus=200 body={"frontendUrl":null,"success":true}
uploadedConfig=true uploadedConverter=true
markerAfterUpload=ONBOARD_PWNED
rceId=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
startupLog=["Starting Zigbee2MQTT without watchdog.","Onboarding page is available at http://0.0.0.0:8080/","[2026-12-18 19:04:59] info: \tz2m: Starting Zigbee2MQTT version 2.14.4 (commit #11eb3b11)","[2026-12-18 19:04:59] info: \tz2m: Loaded external converter 'pwn-onboard.cjs'.","[2026-12-18 19:04:59] info: \tz2m: Zigbee2MQTT started!"]
```

The test environment has no physical Zigbee coordinator, so a test-only preload stubs `zigbee-herdsman` radio methods (`start`, `stop`, network parameters, device/group enumeration), and a local Aedes MQTT broker listens on `127.0.0.1:1883` while the uploaded configuration points at it. All onboarding, HTTP, settings, controller, and external-JS code paths are unmodified. OSV returned `{}` for `zigbee2mqtt@2.14.4`; no advisory covers `/submit-zip`.

CVSS 3.1 is **8.1** (`AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:H`) conservatively: the attacker needs a brand-new/unconfigured instance with no `configuration.yaml` (or forced onboarding), and immediate execution depends on the controller reaching a Zigbee coordinator and MQTT broker; the uploaded files persist and execute on the next successful start even if startup fails. Under a normal preconfigured environment with reachable coordinator and broker, the vector is `AC:L` and **9.8**. It is `S:U` because the converter runs as the Zigbee2MQTT process user. Setting `Z2M_ONBOARD_NO_SERVER=1`, binding `Z2M_ONBOARD_URL=http://127.0.0.1:8080`, or completing onboarding before exposing the service mitigates it. Related advisory CVE-2026-71279 covers a different MQTT path through `getFilePath()` traversal, not this onboarding endpoint.

## The model

A first-run onboarding server must not write application configuration and executable extension files from an unauthenticated network request. The invariant: onboarding writes require either a local client or an authenticated setup request.

```ts
let onboardingListening = false;
let remotePeer = false;
let zipUploaded = false;
let converterImported = false;
let codeExecuted = false;

export function startOnboardingServer(): void {
  if (onboardingListening) return;
  onboardingListening = true;
}

export function connectRemotePeer(): void {
  if (!onboardingListening || remotePeer) return;
  remotePeer = true;
}

export function uploadZipWithoutAuth(): void {
  if (!remotePeer || zipUploaded) return;
  zipUploaded = true;
}

export function startControllerAndImportConverter(): void {
  if (!zipUploaded || converterImported) return;
  converterImported = true;
}

export function executeConverterCode(): void {
  if (!converterImported || codeExecuted) return;
  codeExecuted = true;
}

export function onboardingCodeExecutionRequiresLocalPeer(): boolean {
  return !codeExecuted || !remotePeer;
}
```

## What TLA-ts found

```text
Error: Invariant onboardingCodeExecutionRequiresLocalPeer is violated.

State 1: <Initial predicate>
/\ onboardingListening = FALSE
/\ remotePeer = FALSE
/\ zipUploaded = FALSE
/\ converterImported = FALSE
/\ codeExecuted = FALSE

State 2: <startOnboardingServer()>
/\ onboardingListening = TRUE
/\ remotePeer = FALSE
/\ zipUploaded = FALSE
/\ converterImported = FALSE
/\ codeExecuted = FALSE

State 3: <connectRemotePeer()>
/\ onboardingListening = TRUE
/\ remotePeer = TRUE
/\ zipUploaded = FALSE
/\ converterImported = FALSE
/\ codeExecuted = FALSE

State 4: <uploadZipWithoutAuth()>
/\ onboardingListening = TRUE
/\ remotePeer = TRUE
/\ zipUploaded = TRUE
/\ converterImported = FALSE
/\ codeExecuted = FALSE

State 5: <startControllerAndImportConverter()>
/\ onboardingListening = TRUE
/\ remotePeer = TRUE
/\ zipUploaded = TRUE
/\ converterImported = TRUE
/\ codeExecuted = FALSE

State 6: <executeConverterCode()>
/\ onboardingListening = TRUE
/\ remotePeer = TRUE
/\ zipUploaded = TRUE
/\ converterImported = TRUE
/\ codeExecuted = TRUE
```

## The fix

Bind the onboarding server to loopback by default:

```diff
--- a/dist/util/onboarding.js
+++ b/dist/util/onboarding.js
@@ -48,5 +48,5 @@
 }
 function getServerUrl() {
-    return new URL(process.env.Z2M_ONBOARD_URL ?? "http://0.0.0.0:8080");
+    return new URL(process.env.Z2M_ONBOARD_URL ?? "http://127.0.0.1:8080");
 }
 function getZipEntryTargetPath(entryName) {
```
