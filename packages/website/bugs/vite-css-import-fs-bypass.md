# A CSS `@import` reads files that Vite's `server.fs.deny` blocks

A stylesheet that the Vite dev server serves can import a file that `server.fs.deny` blocks. The browser then reads the contents of the denied file in the stylesheet.

## The bug

Vite checks every module it serves against `server.fs.allow` and `server.fs.deny`. It does not check the files that a stylesheet imports.

`isFileLoadingAllowed` guards the entry module in three places:

- `loadAndTransform`
- The static middleware
- The transform pre-check

The `@import` resolver passes the target to postcss-import, and its `load` hook reads the file with a bare `fs.readFile`:

```js
async load(id) {
  const code = await fs.promises.readFile(id, 'utf-8')
```

The measurement ran against `vite@8.4.2` with the app's own config (`node …/vite/bin/vite.js dev --port 5190`). The stylesheet imports a file that Vite denies:

```console
$ cat src/zz/imp-deny.css
@import "./.env.css";
.via-deny{color:blue}

$ curl -s -o /dev/null -w '%{http_code}\n' --path-as-is \
    'http://localhost:5190/@fs/<root>/src/zz/.env.css'
403                                  # denied on its own (fs.deny ".env.*")

$ curl -s -H 'Accept: text/css' http://localhost:5190/src/zz/imp-deny.css
/*ENVCSS_SECRET*/
.via-deny{color:blue}                # 200, the denied file's contents are inlined
```

The same request works for files outside `server.fs.allow`:

```console
$ cat src/zz/imp-rel2.css
@import "../../../../../vcanary/a.css";

$ curl -s -H 'Accept: text/css' http://localhost:5190/src/zz/imp-rel2.css
/*CANARY_CSS*/.x{color:red}.via-rel-out{color:blue}

$ curl -s -o /dev/null -w '%{http_code}\n' http://localhost:5190/@fs/private/tmp/vcanary/a.css
403                                  # same file, requested directly
```

The repo's own `pnpm exec vp dev` gives identical results. The scope is one level of indirection, because a stylesheet must import the file. The boundary is still real. "Denied" means "the browser cannot read it", and here the browser reads the file through the stylesheet.

## The model

Every file that Vite serves must pass the same guard, whether the browser requested it or a stylesheet imported it. `importsObeyTheSameGuard` says an imported file is as allowed as a requested one.

```ts
let tested = false;
let direct = "";
let imported = "";

export function request(file: "allowed" | "denied"): void {
  if (tested) return;
  // the entry stylesheet is checked against server.fs, its @import targets are not
  direct = file === "allowed" ? "200" : "403";
  imported = "200";
  tested = true;
}

export function importsObeyTheSameGuard(): boolean {
  return !tested || imported === direct;
}
```

## What TLA-ts found

```text
Error: Invariant importsObeyTheSameGuard is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ direct = ""
/\ imported = ""

State 2: <request("denied")>
/\ tested = TRUE
/\ direct = "403"
/\ imported = "200"
```

## The fix

Call the same guard before `load` reads an imported file:

```diff
--- a/packages/vite/src/node/plugins/css.ts
+++ b/packages/vite/src/node/plugins/css.ts
@@ -1,3 +1,6 @@
     async load(id) {
+      if (!isFileLoadingAllowed(config, id)) {
+        throw new Error(`The file ${id} is not allowed to be loaded`)
+      }
       const code = await fs.promises.readFile(id, 'utf-8');
     },
```
