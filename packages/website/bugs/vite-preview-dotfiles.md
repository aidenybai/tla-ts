# `vite preview` serves dotfiles from `dist`

`vite preview` serves every dotfile that the build copies into `dist`. A `public/.env` becomes readable at the site root.

## The bug

Preview's static mount in `vite/src/node/preview.ts` passes `dev: true` and `ignores: false`. In that mode sirv has no dotfile test. The measurement ran on a preview of a real `dist` snapshot:

```console
$ printf 'SNAP_ENV_SECRET=1\n' > packages/website/dist-snap/.env
$ node …/vite/bin/vite.js preview --outDir dist-snap --port 5210

$ curl -s -w ' [%{http_code}]\n' http://localhost:5210/.env
SNAP_ENV_SECRET=1 [200]
$ curl -s -w ' [%{http_code}]\n' 'http://localhost:5210/.env?raw'
SNAP_ENV_SECRET=1 [200]
```

Only files inside `dist` are affected, and preview blocks everything outside. The exposure is the set of files that the build emits. The build copies `public/` verbatim, so these files become public in preview:

- `public/.env`
- `public/.well-known-token`
- A stray `.DS_Store`

Preview is the closest thing to production that a static Vite app has. `serve` or `vite preview` in CI smoke tests sees the same files.

## The model

The preview server is a public directory server. It should serve what a browser would see in production. `onlyPublicFilesAreServed` says the server serves only real public files.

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
