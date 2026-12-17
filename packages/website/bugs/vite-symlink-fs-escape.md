# Vite serves files outside `server.fs.allow` through a symlink

Vite serves a symlink inside `server.fs.allow` with the contents of its target, even when the target is outside. A direct request for the same target returns 403.

## The bug

Vite's file guard compares the request path with `server.fs.allow` as a string prefix and never resolves the path. `isFileLoadingAllowed` calls `isFileInTargetPath(filePathWithoutTrailingSlash, allowDir)`, which is a prefix test. It then calls `fs.readFile`, which follows symlinks.

The measurement ran on `vite@8.4.2` with the app's real config. The allowed root is `/private/tmp/tla-ts` and the canary target is `/private/tmp/outside-canary.txt`:

```console
$ ls -l packages/website/src/canary-link.txt
canary-link.txt -> /private/tmp/outside-canary.txt

$ curl -s -w ' [%{http_code}]\n' \
    'http://localhost:5190/@fs/private/tmp/tla-ts/packages/website/src/canary-link.txt'
SECRET_CANARY_OUTSIDE [200]

$ curl -s -o /dev/null -w '%{http_code}\n' \
    'http://localhost:5190/@fs/private/tmp/outside-canary.txt'
403
```

Three other cases give the same result:

- The static path, where `/src/canary-link.txt` returns 200
- A request with `?raw`
- The repo's own `pnpm exec vp dev`

`resolve.preserveSymlinks: false` only affects the resolution of module ids, not the read. Vite normalizes `fs.allow` with realpath at startup, so only the request side is unresolved.

Realistic triggers are:

- `npm link` or `pnpm link` dependencies
- A symlinked asset directory
- Any repo where a file is linked in from outside the workspace

## The model

A served file must be inside the allowlist after Vite resolves the path, not only as a string prefix. `servedFilesLiveInsideTheAllowlist` says the bytes come from inside the allowlist.

```ts
let read = "";

export function serve(path: "inside" | "link"): void {
  // the prefix check sees the request path, the read follows the link
  read = path === "link" ? "outside" : "inside";
}

export function servedFilesLiveInsideTheAllowlist(): boolean {
  return read !== "outside";
}
```

## What TLA-ts found

```text
Error: Invariant servedFilesLiveInsideTheAllowlist is violated.

State 1: <Initial predicate>
read = ""

State 2: <serve("link")>
read = "outside"
```

## The fix

Resolve the path before the prefix test, so the check and the read agree:

```diff
--- a/packages/vite/src/node/server/middlewares/static.ts
+++ b/packages/vite/src/node/server/middlewares/static.ts
@@ -1,0 +1,4 @@
+    // resolve symlinks before the prefix test: a link inside `server.fs.allow`
+    // can point anywhere, and the OS follows it after the check
+    const realPath = fs.realpathSync(filePathWithoutTrailingSlash)
+    return isFileInTargetPath(realPath, allowDir)
```
