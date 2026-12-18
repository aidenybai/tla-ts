# youtube-dl-server 1.2.6 passes the options query parameter to a shell

`youtube-dl-server@1.2.6` listens on the wildcard address with no authentication and interpolates the request query parameter `options` into a `child_process.exec` command. Only the `url` parameter is sanitized; shell metacharacters in `options` execute arbitrary commands as the server user and return their output in the error response.

## The bug

The Express app binds the default port without a host argument, so Node listens on all interfaces (`src/app.ts:10,64`):

```ts
const port = process.env.PORT || 8080;
...
app.listen(port, () => {
```

`GET /v1/video` reads `req.query.options` directly as the CLI options string (`src/app.ts:18,31`):

```ts
const cliOptions = req.query.options as string;
...
let metadata = await YoutubeDl.getVideoMetadata(url, {cli, cliOptions}, schema);
```

`YoutubeDl.getVideoMetadata` sanitizes only `url`, then concatenates `options.cliOptions` into a shell command and runs it with `exec` (`src/YoutubeDl.ts:15,21-23`):

```ts
url = Sanitizer.sanitizeUrl(url);
...
const command = `${bin} ${options.cliOptions} --dump-single-json --no-warnings ${url}`;
return await new Promise<any>((resolve, reject) => {
    exec(command, (error: ExecException | null, stdout: string, stderr: string) => {
```

The `options` query parameter is documented in `README.md`, but the code does not quote it or reject shell metacharacters. The sanitizer in `src/sanitizer.ts` is applied only to `url`, so a semicolon in `options` starts a new shell command.

The repro starts the package's `dist/app.js` from a fresh `npm install youtube-dl-server@1.2.6` and queries it on the non-loopback address `172.31.2.11:33160`:

```console
$ YOUTUBE_DL_SERVER_DIR=…/node_modules/youtube-dl-server node audit/repro/youtube-dl-server-options-command-injection.mjs
listener=172.31.2.11:33160
controlStatus=500 controlMarkerPresent=false
controlStderrHasUid=false
injectedStatus=500
injectedStderrUid=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
marker=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
```

The control request `/v1/video?url=x` returned HTTP 500 without a `uid=` line and did not create the marker. The injected request used `options=;id>marker;id 1>&2;#`, which makes the shell run `id`, write the host user to the marker and print it to stderr. The server returned HTTP 500 with that stderr in the JSON response, and the marker contained the same line.

`youtube-dl-server@1.2.6` is the latest npm release as of 2026-12-18 (published 2024-02-23), and its repository is archived. OSV returned `{}`, npm audit reported zero advisories, and there is no later release. Earlier PR #23 sanitized the `url` parameter but left `options` untouched. The exploit uses the documented optional `options` parameter rather than a default request with no options.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for the default wildcard listener with no authentication. A `S:C` vector gives **10.0** when the HTTP service and host shell are scored as separate authorities. Commands run as the service user (`uid=1000(ubuntu)`); root escalation was not tested.

## The model

CLI options must not be interpreted by a shell. The invariant: running an injected command requires the option to have been shell-safe.

```ts
let requested = false;
let shellSafe = false;
let commandRan = false;

export function requestOptions(): void {
  if (requested) return;
  requested = true;
  commandRan = true;
}

export function optionCommandRequiresShellSafety(): boolean {
  return !commandRan || shellSafe;
}
```

## What TLA-ts found

```text
Error: Invariant optionCommandRequiresShellSafety is violated.

State 1: <Initial predicate>
/\ requested = FALSE
/\ shellSafe = FALSE
/\ commandRan = FALSE

State 2: <requestOptions()>
/\ requested = TRUE
/\ shellSafe = FALSE
/\ commandRan = TRUE
```

## The fix

Build an argument array and call `execFile` instead of letting a shell parse the options string:

```diff
--- a/src/YoutubeDl.ts
+++ b/src/YoutubeDl.ts
@@ -1,6 +1,6 @@
 import { ExecException } from "child_process";
 import { Sanitizer } from "./sanitizer";
-const { exec } = require("child_process");
+const { execFile } = require("child_process");
 const path = require('path');
 
 const isWin = process.platform === "win32";
@@ -18,9 +18,11 @@
         if (url.startsWith("-") && !url.startsWith("-- ")) {
             url = "-- " + url;
         }
-        const command = `${bin} ${options.cliOptions} --dump-single-json --no-warnings ${url}`;
+        const args = (options.cliOptions.match(/(?:[^\s"]+|"[^"]*")+/g) || [])
+            .map((arg: string) => arg.replace(/^"|"$/g, ""))
+            .concat("--dump-single-json", "--no-warnings", url);
         return await new Promise<any>((resolve, reject) => {
-            exec(command, (error: ExecException | null, stdout: string, stderr: string) => {
+            execFile(bin, args, (error: ExecException | null, stdout: string, stderr: string) => {
                 if (error) {
                     reject({ error: error.message, stderr, stdout });
                     return
```
