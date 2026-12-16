# `vite preview` serves dotfiles out of `dist`

The preview server mounts `dist` with `dev: true, ignores: false`, which removes sirv's dotfile rule, so anything the build copies into `dist` — including a `public/.env` — is readable at the root.

## The bug

Preview's static mount (`vite/src/node/preview.ts`) passes `dev: true` and `ignores: false`, and in that mode sirv has no dotfile test. Measured on a preview of a real `dist` snapshot:

```console
$ printf 'SNAP_ENV_SECRET=1\n' > packages/website/dist-snap/.env
$ node …/vite/bin/vite.js preview --outDir dist-snap --port 5210

$ curl -s -w ' [%{http_code}]\n' http://localhost:5210/.env
SNAP_ENV_SECRET=1 [200]
$ curl -s -w ' [%{http_code}]\n' 'http://localhost:5210/.env?raw'
SNAP_ENV_SECRET=1 [200]
```

Only files inside `dist` are affected (everything outside is blocked), so the exposure is exactly what the build emits — but `public/` is copied verbatim, so `public/.env`, `public/.well-known-token` or a stray `.DS_Store` become public in preview. Preview is the closest thing to production a static Vite app has; `serve`/`vite preview` in CI smoke tests sees the same files.

## The model

The preview server is a public directory server; it should serve what a browser would have seen in production. The invariant: only real public files are served.

```ts
let tested = false;
let name = "";
let served = false;

export function request(file: "index.html" | ".env"): void {
  if (tested) return;
  name = file;
  // preview's static handler has no dotfile rule
  served = true;
  tested = true;
}

export function onlyPublicFilesAreServed(): boolean {
  return !tested || !served || name === "index.html";
}
```

## What TLA-ts found

```text
Error: Invariant onlyPublicFilesAreServed is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ name = ""
/\ served = FALSE

State 2: <request(".env")>
/\ tested = TRUE
/\ name = ".env"
/\ served = TRUE
```

## The fix

Keep the dotfile rule in the preview mount:

```diff
--- a/packages/vite/src/node/preview.ts
+++ b/packages/vite/src/node/preview.ts
@@ -60,0 +61,1 @@
+    dotfiles: false,
```
