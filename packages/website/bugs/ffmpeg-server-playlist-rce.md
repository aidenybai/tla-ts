# ffmpeg-server 1.1.0 passes the playlist query parameter to a shell

`ffmpeg-server@1.1.0` listens on the wildcard address with no authentication and interpolates the `playlist` query parameter into a shell command spawned with `cp.spawn(..., { shell: true })`. The only sanitization removes spaces, so shell metacharacters remain. A request such as `/?playlist=x;id;#` runs `id` and returns its output in the HTTP response as the server user.

## The bug

The package's `main` and `bin` both point to `index.js`. Its server listens without a host argument and has no authentication middleware (`index.js:1-30`):

```js
const cp = require('child_process')
const Koa = require('koa')
const app = new Koa()

app.use(async (ctx, next) => {
  if (ctx.path !== '/') {
    ctx.throw(404)
  }
  if (!ctx.query.playlist) {
    ctx.throw(400)
  }
  try {
    ctx.status = 200
    ctx.type = 'video/MP2T'
    const ffmpeg = cp.spawn(`ffmpeg -i ${ctx.query.playlist.replace(/ /g, '')} -c copy pipe:.ts`, {
      shell: true
    })
    ffmpeg.stdout.pipe(ctx.res, null, true)
    await new Promise(resolve => ffmpeg.on('close', () => resolve()))
  } catch (e) {
    ctx.throw(e, 500)
  }
  await next()
})

app.listen(process.env.PORT || 8080)
```

Koa decodes the query value, `.replace(/ /g, '')` removes literal spaces only, and `shell: true` executes the result through a shell. A payload `x;id;#` produces the command `ffmpeg -i x;id;# -c copy pipe:.ts`, so the shell runs `id` after `ffmpeg` exits and writes the output to stdout, which is piped to the response.

The repro starts `ffmpeg-server@1.1.0` with `PORT=33140` and sends requests to the non-loopback address `172.31.2.11`:

```console
$ FFMPEG_SERVER_DIR=…/node_modules/ffmpeg-server node audit/repro/ffmpeg-server-playlist-rce.mjs
listener=172.31.2.11:33140
injectedStatus=200 contentType=video/MP2T
injectedBody=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
controlStatus=200 controlLength=0 controlBody=""
```

The control request is the negative control with a plain playlist value and an empty response body.

`ffmpeg-server@1.1.0` is the latest npm release as of 2026-12-18 (published 2019-02-12). OSV returned `{}` and `npm audit` reported zero advisories. Upstream `https://github.com/lm902/ffmpeg-server` has a single commit `e9b19ae` whose `index.js` matches the published file, so no fix exists. Injection requires a POSIX shell; it works even when `ffmpeg` is not installed because the shell continues after the separator.

CVSS 3.1 is **9.8** (`AV:N/AC:L/PR:N/UI:N/S:U/C:H/I:H/A:H`) for a reachable default listener. `S:C` gives **10.0** if the HTTP service is treated as a separate authority from the host shell. Commands run as the service user; root escalation was not tested.

## The model

A playlist value must not be parsed as shell syntax. The invariant: running an injected command requires the playlist to have been shell-escaped.

```ts
let requested = false;
let shellEscaped = false;
let commandRan = false;

export function requestPlaylist(): void {
  if (requested) return;
  requested = true;
  commandRan = true;
}

export function playlistCommandRequiresEscaping(): boolean {
  return !commandRan || shellEscaped;
}
```

## What TLA-ts found

```text
Error: Invariant playlistCommandRequiresEscaping is violated.

State 1: <Initial predicate>
/\ requested = FALSE
/\ shellEscaped = FALSE
/\ commandRan = FALSE

State 2: <requestPlaylist()>
/\ requested = TRUE
/\ shellEscaped = FALSE
/\ commandRan = TRUE
```

## The fix

Spawn `ffmpeg` directly with an argument array instead of building a shell command:

```diff
--- a/index.js
+++ b/index.js
@@ -17,3 +17,1 @@
-    const ffmpeg = cp.spawn(`ffmpeg -i ${ctx.query.playlist.replace(/ /g, '')} -c copy pipe:.ts`, {
-      shell: true
-    })
+    const ffmpeg = cp.spawn('ffmpeg', ['-i', ctx.query.playlist, '-c', 'copy', 'pipe:.ts'])
```
