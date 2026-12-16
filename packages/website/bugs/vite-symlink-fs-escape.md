# A symlink inside `server.fs.allow` reads a file outside it

Vite's file guard compares the request path against `server.fs.allow` as a string prefix and never resolves the path, so a symlink that lives inside the allowed root but points elsewhere is served with its target's contents — while asking for the target directly is 403.

## The bug

`isFileLoadingAllowed` calls `isFileInTargetPath(filePathWithoutTrailingSlash, allowDir)`, a prefix test, and then `fs.readFile`, which follows symlinks. Measured on `vite@8.4.2` with the app's real config (allowed root `/private/tmp/tla-ts`, canary target `/private/tmp/outside-canary.txt`):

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

Same through the static path (`/src/canary-link.txt` → 200) and with `?raw`, and reproduced on the repo's own `pnpm exec vp dev`. `resolve.preserveSymlinks: false` only affects module-id resolution, not the read; `fs.allow` itself is realpath-normalised at startup, so only the request side is unresolved. Realistic triggers: `npm link`/`pnpm link` dependencies, a symlinked asset directory, or any repo where a file is linked in from outside the workspace.

## The model

A served file must live inside the allowlist after resolution, not just by string. The invariant: the bytes come from inside.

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
