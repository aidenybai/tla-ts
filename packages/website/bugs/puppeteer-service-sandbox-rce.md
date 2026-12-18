# puppeteer-service evaluates unauthenticated JavaScript outside its sandbox

`puppeteer-service@0.4.8` is a standalone headless-Chrome HTTP service that listens on all interfaces with no authentication. Its default `POST /run` endpoint accepts attacker-supplied JavaScript and runs it through a `vm`/`function-sandbox` wrapper with the host Puppeteer `Page` object injected. The page object exposes a host-realm async function, whose constructor reaches the host `process` and executes arbitrary host commands as the service user.

## The bug

The package is the latest npm release (`0.4.8`, published 2018; npm metadata last modified 2022) and its repository has no fix. `src/config/index.js:1-5` defaults the server to port `3000` with API name `run`:

```js
module.exports = {
    server: {
        port: 3000,
        apiName: 'run'
    },
```

`src/index.js:145-153` adds CORS, body parsing and routing with no authentication middleware, and `src/index.js:190-192` calls `server.listen(+port, ...)` without a host argument, so Node binds the wildcard address (`*`):

```js
    } else {
        server.listen(+port, function () {
            console.log(`Server started on ${port} port`);
        });
    }
```

`POST /run` (`src/index.js:63-88`) parses `ctx.request.body.data` with `ObjectParse`, which evaluates the string with `new Function` inside `evaluate` (`src/util.js:5-13`), then passes the attacker's `data.run` function to `Ppt.run` wrapped by `function-sandbox`:

```js
ctx.body = await Ppt.run(
  data.url,
  fnsb(data.run, {
    ...data.options,
    asFunction: true,
  }),
  injection,
);
```

`src/puppeteer.js:42-49` opens a host Chromium page and invokes the sandboxed function with the real Puppeteer `Page` object injected into the VM:

```js
result = await evaluate(`(${fn})(page)`, { page, echo: injection.echo });
```

`function-sandbox@1.1.2` shadows sandbox globals such as `process`, `global`, `window` and `Function`, but the injected `page` is a host-realm object. In Puppeteer `1.20.0`, `page._client._connection._transport.onmessage` is a host bound async function (`lib/Connection.js:36,93`), so its `.constructor` is the host `AsyncFunction`. Compiling `return process` with it escapes the VM and yields the host `process`, from which `getBuiltinModule('child_process')` runs commands.

The repro starts the package's own server entry with Chromium launch options documented in the README, then sends a single unauthenticated JSON request to the non-loopback host address:

```console
$ PUPPETEER_SERVICE_DIR=…/puppeteer-service CHROME_PATH=…/chrome node audit/repro/puppeteer-service-rce.mjs
listener=172.31.2.11:32192 status=200
body={"marker":"PUPPETEER_SERVICE_HOST_RCE_20261218","nodePid":1561766,"nodeVersion":"v26.13.1","hostOutput":"uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)\npersonal-sf\nLinux 7.0.0-1021-aws\n"}
proof=PUPPETEER_SERVICE_HOST_RCE_20261218
```

The response contains the host Node PID and version and the output of host `id`, `hostname` and `uname -sr`; the command also wrote a proof file on the host. The server runs as `uid=1000(ubuntu)`.

OSV returned `{}` for `puppeteer-service@0.4.8` and `function-sandbox@1.1.2`, and no GitHub advisory was found. The `shenfe/puppeteer-service` repository has only feature issue #1. The dependency repository has open issue #3, "Escape through creating a new function" (2020), documenting a direct `function-sandbox` escape via `this.process`; it is related upstream context, not a published advisory for this service, and the payload above uses the service's host `Page` injection.

CVSS 3.1 for the default network deployment: `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**. Scope is changed because attacker code passes through an explicit `vm`/`function-sandbox` security boundary that shadows `process` and `Function`, then escapes to the host Node process and OS. If the VM is treated as part of the same service scope, the verified RCE is `AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H` = **9.8**.

## The model

A `POST /run` request runs in the sandbox and must not reach host commands unless explicitly allowed. The invariant: a host command never runs without opt-in.

```ts
let requested = false;
let sandboxed = false;
let ranHostCommand = false;

export function handleRun(): void {
  if (requested) return;
  requested = true;
  sandboxed = true;
  ranHostCommand = true;
}

export function hostCommandRequiresOptIn(): boolean {
  return !requested || !sandboxed || !ranHostCommand;
}
```

## What TLA-ts found

```text
Error: Invariant hostCommandRequiresOptIn is violated.

State 1: <Initial predicate>
/\ requested = FALSE
/\ sandboxed = FALSE
/\ ranHostCommand = FALSE

State 2: <handleRun()>
/\ requested = TRUE
/\ sandboxed = TRUE
/\ ranHostCommand = TRUE
```

## The fix

Require an explicit bearer token on the run endpoint and fail closed when none is configured. A complete fix should also stop passing host objects into `function-sandbox` and expose only a limited page API rebuilt inside the sandbox.

```diff
--- a/src/index.js
+++ b/src/index.js
@@ -63,3 +63,7 @@
     router.post(`/${apiName}`, async function (ctx) {
+        if (!process.env.PUPPETEER_SERVICE_TOKEN || ctx.get('authorization') !== `Bearer ${process.env.PUPPETEER_SERVICE_TOKEN}`) {
+            ctx.status = 401;
+            return;
+        }
         ctx.response.header['Access-Control-Allow-Origin'] = ctx.request.origin;
         ctx.response.header['Content-Type'] = 'application/json; charset=utf-8';
```
