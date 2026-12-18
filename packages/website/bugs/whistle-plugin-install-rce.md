# Whistle 2.10.16 installs attacker npm plugins before checking UI authentication

`whistle@2.10.16` registers the `/cgi-bin/plugins/install` route ahead of its UI authentication middleware. Even when the UI is protected with `-n admin -w s3cret`, an unauthenticated POST carrying an attacker npm tarball URL makes Whistle run `npm install` without `--ignore-scripts`, executing the package's `preinstall` script as the Whistle server user.

## The bug

The latest npm release is `whistle@2.10.16`, published on 2026-12-08. Its Web UI server dispatches the plugin-install route at `biz/webui/lib/index.js:421-425` before the login middleware at `biz/webui/lib/index.js:485-511`:

```js
app.all('/service/*', sendToService);
app.all('/cgi-bin/service/*', sendToService);
app.all('/cgi-bin/sessions/*', sendToService);
app.all('/cgi-bin/log/*', sendToService);
app.post('/cgi-bin/plugins/install', sendToService);
```

`sendToService` (`biz/webui/lib/index.js:79-90`) only special-cases `/cgi-bin/temp/get` and forwards every other request to the backend service without calling `checkAuth` or `next()`:

```js
function sendToService(req, res) {
  if (!hasLogin() && req.path === '/cgi-bin/temp/get' && !isTempFile(req.query)) {
    return sendForbidden(res);
  }
  loadService(function(err, options) {
    ...
    util.transformReq(req, res, options.port);
  });
}
```

The service parses `req.body.plugins` (`lib/service/service.js:354-398`) with `common.getPlugins` (`lib/util/common.js:55,236-256`), whose `REMOTE_URL_RE` accepts any `http://` or `https://` URL. The installer (`bin/plugin.js:124-145`) spawns `npm install <url> --no-package-lock` without `--ignore-scripts`; `lib/service/install.js:4-6` runs it in a forked installer process. Npm therefore runs the fetched package's lifecycle scripts as the Whistle process user.

The repro starts the latest package with UI authentication enabled (`-n admin -w s3cret`) and serves a local tarball whose `preinstall` script writes the host user and a marker:

```console
$ WHISTLE_DIR=…/node_modules/whistle node audit/repro/whistle-plugin-install-rce.mjs
listener=172.31.2.11:33111
unauthUiStatus=401
authUiStatus=200
markerBefore=ABSENT
installStatus=200 installBody={"ec":0,"count":1}
markerAfter=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
WHISTLE_PLUGIN_RCE
```

The `401` on the UI and `200` with Basic auth confirm that authentication is active, while the unauthenticated plugin-install POST still returned `{"ec":0,"count":1}` and executed the tarball's `preinstall` script.

`whistle@2.10.16` is the latest npm version as of 2026-12-18, and upstream HEAD `7d79635aef864d1e0a58ebddb252a5ed57def2a4` still has the same route ordering and installer code. OSV returned `{}` for `whistle@2.10.16`. The repository advisories are `GHSA-3vfr-4gwf-qxfp` (an older `/cgi-bin/temp/get` path traversal) and `GHSA-gg6x-448q-pqqm` (CSRF); neither covers the plugin-install route. The CLI's default bind is `INADDR_ANY` (`bin/whistle.js:165`; `lib/index.js:90-94`), and the proof listener was `*:48988`.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for a reachable Whistle instance with UI credentials configured. Scope is unchanged when the Whistle service and host shell are scored as one authority; `S:C` gives 10.0 for assessors treating the HTTP service boundary as separate from the host. The attacker must make the server fetch an attacker-controlled HTTP(S) URL (or reachable npm source), and npm must use its default script behavior.

## The model

The plugin-install route must check authentication before starting the installer. The invariant: an installed plugin requires a successful authentication check.

```ts
let requested = false;
let checkedAuth = false;
let installed = false;

export function postPluginInstall(): void {
  if (requested) return;
  requested = true;
  installed = true;
}

export function pluginInstallRequiresAuth(): boolean {
  return !installed || checkedAuth;
}
```

## What TLA-ts found

```text
Error: Invariant pluginInstallRequiresAuth is violated.

State 1: <Initial predicate>
/\ requested = FALSE
/\ checkedAuth = FALSE
/\ installed = FALSE

State 2: <postPluginInstall()>
/\ requested = TRUE
/\ checkedAuth = FALSE
/\ installed = TRUE
```

## The fix

Require the existing UI authentication check before forwarding the plugin-install route:

```diff
--- a/biz/webui/lib/index.js
+++ b/biz/webui/lib/index.js
@@ -79,5 +79,8 @@ function sendToService(req, res) {
   if (!hasLogin() && req.path === '/cgi-bin/temp/get' && !isTempFile(req.query)) {
     return sendForbidden(res);
   }
+  if (req.path === '/cgi-bin/plugins/install' && !checkAuth(req, res)) {
+    return;
+  }
   loadService(function(err, options) {
     if (err) {
```
