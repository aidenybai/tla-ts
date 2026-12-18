# @quinninc/ffmpeg-worker 0.0.11 runs unauthenticated shell commands when credentials are unset

`@quinninc/ffmpeg-worker@0.0.11` binds its Express API on the wildcard address and compares request headers against `process.env.CLIENT_ID` and `process.env.CLIENT_SECRET`. The package's default `npm start` does not load a `.env` file, so both values are `undefined`; an unauthenticated request with omitted headers compares `undefined === undefined` and passes. Attackers can then inject shell commands through `chainCmds` in `POST /api/ffmpeg/process` and read arbitrary files through `POST /api/files/read`.

## The bug

The package's `package.json` `start` script runs `node build/index.js`, which binds without a host argument (`build/index.js:12,26`):

```js
const port = process.env.PORT || 3000;
...
app.listen(port, () => {
  console.log(`Server started in ${process.env.NODE_ENV || "production"} mode on port ${port}`);
});
```

Authentication is a middleware over the API routes (`build/routes/main.routes.js:18-20`), implemented at `build/middlewares/auth.js:4-9`:

```js
const clientId = process.env.CLIENT_ID;
const clientSecret = process.env.CLIENT_SECRET;
const isDev = process.env.NODE_ENV === "development";
const authRequest = () => async (req, res, next) => {
    if (isDev || (req.headers["x-client-id"] === clientId && req.headers["x-client-secret"] === clientSecret)) {
        next();
    } else {
        res.status(401).json({ error: "Unauthorized" });
    }
};
```

Neither variable is loaded by `build/index.js`, so omitted headers are `undefined` and match. The README contains only a heading, while the alternative `bin/ffmpeg-worker.js start` path requires a `.env` file with the credentials (`bin/ffmpeg-worker.js:60-101`), making the direct default start fail open.

`POST /api/ffmpeg/process` accepts `chainCmds: z.array(z.string())` (`build/routes/ffmpeg.routes.js:18-21,50-58`) and passes it to `runProcess` (`build/utils/app.js:28-56`), which concatenates each string into a command and calls `child_process.exec` (`build/utils/app.js:11-21,43,56`). `POST /api/files/read` joins `fsPath + "/" + path` with no traversal check (`build/routes/files.routes.js:95-104`). Other routes build shell commands from request strings, and `/api/files/create`, `/delete`, `/copy`, and `/download` allow file writes, deletions, and another `wget` shell interpolation.

The repro starts `node build/index.js` with no credential environment variables and sends unauthenticated requests to the non-loopback address `172.31.2.11`:

```console
$ FFMPEG_WORKER_DIR=…/node_modules/@quinninc/ffmpeg-worker node audit/repro/ffmpeg-worker-auth-bypass-rce.mjs
listener=172.31.2.11:33130
processStatus=200 processBody={"data":"uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\n"}
marker=FFMPEG_WORKER_RCE
traversalStatus=200 passwdPrefix={"data":"root:x:0:0:root:/root:/bin/bash\ndaemon:x:1:1:daemon:/usr/sbin:/usr/sbi
wrongHeadersStatus=401 wrongHeadersBody={"error":"Unauthorized"}
```

The final request is the negative control: any supplied headers that differ from `undefined` fail with `401`, while omitted headers pass. The traversal request sent `{"path":"../../../../../../etc/passwd"}` from the package directory and returned `root:x:0:0:root:/root:/bin/bash` from `/etc/passwd`.

`@quinninc/ffmpeg-worker@0.0.11` is the latest npm release as of 2026-12-18. OSV returned `{}`; npm metadata has no repository URL and the reported GitHub repository returned 404. No newer release or upstream fix exists. The direct start default leaks without credentials, and `NODE_ENV=development` also skips authentication; a deployment using `bin start` with a complete `.env` still has authenticated command injection through `chainCmds`.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for the default wildcard listener with unset credentials. A `S:C` vector of **10.0** applies only if the Express process is scored as a separate authority from the host shell it invokes. Commands ran as `uid=1000(ubuntu)`; root escalation was not tested.

## The model

Authentication must fail closed when the expected credentials are not configured. The invariant: an executed command requires a passed authentication check.

```ts
let requested = false;
let credentialsConfigured = false;
let authChecked = false;
let commandRan = false;

export function callWithoutHeaders(): void {
  if (requested) return;
  requested = true;
  commandRan = true;
}

export function commandRequiresAuth(): boolean {
  return !commandRan || authChecked;
}
```

## What TLA-ts found

```text
Error: Invariant commandRequiresAuth is violated.

State 1: <Initial predicate>
/\ requested = FALSE
/\ credentialsConfigured = FALSE
/\ authChecked = FALSE
/\ commandRan = FALSE

State 2: <callWithoutHeaders()>
/\ requested = TRUE
/\ credentialsConfigured = FALSE
/\ authChecked = FALSE
/\ commandRan = TRUE
```

## The fix

Reject requests when the expected credentials are missing instead of letting `undefined` match omitted headers:

```diff
--- a/build/middlewares/auth.js
+++ b/build/middlewares/auth.js
@@ -6,4 +6,7 @@
 const isDev = process.env.NODE_ENV === "development";
 const authRequest = () => async (req, res, next) => {
+    if (!isDev && (!clientId || !clientSecret)) {
+        return res.status(503).json({ error: "Authentication is not configured" });
+    }
     if (isDev || (req.headers["x-client-id"] === clientId && req.headers["x-client-secret"] === clientSecret)) {
         next();
```
