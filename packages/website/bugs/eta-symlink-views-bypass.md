# Eta 4.6.1 checks views containment lexically, so a symlink under views reads files outside the views directory

`eta@4.6.1`, the latest npm release published 2026-12-01, resolves template names beneath the configured `views` directory and checks containment with `path.relative()` only. It never resolves symlinks. A symlink inside `views` that points outside the views root therefore passes the check, and `fs.readFileSync` follows it, so an attacker who controls the template name can read files outside `views`.

## The bug

The installed `eta@4.6.1` code at `dist/index.cjs:97-124` joins the template name to `views` and validates the result with a lexical `dirIsChild()` check:

```js
resolvedFilePath = path.join(views, templatePath);
if (dirIsChild(views, resolvedFilePath)) {
  return resolvedFilePath;
} else throw new EtaFileResolutionError(`Template '${templatePath}' is not in the views directory`);
}

function dirIsChild(parent, dir) {
  const relative = path.relative(parent, dir);
  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
}
```

`readFile()` at `dist/index.cjs:87-95` then calls `fs.readFileSync(path, "utf8")`, which follows symlinks. `../outside/secret.txt` fails the lexical check because `path.relative()` starts with `..`, but `shared/secret.txt` looks contained when `views/shared` is a symlink to `../outside`. Eta also appends the default `.eta` extension when the requested name has no extension, so the proof reads `secret.txt` through the symlink name.

A fresh `eta@4.6.1` install was served on non-loopback `172.31.2.11:33231` with `views/shared -> ../outside` and `outside/secret.txt` containing `ETA_SYMLINK_SECRET_INDEPENDENT_9b71`. An unauthenticated `GET /render?template=shared%2Fsecret.txt` returned HTTP 200 with the outside marker, while the literal `../outside/secret.txt` traversal was rejected with HTTP 500:

```console
$ ETA_NODE_MODULES=…/node_modules node audit/repro/eta-symlink-views-bypass.mjs
eta=4.6.1 listening=http://172.31.2.11:33231
symlink=views/shared -> ../outside (outside/secret.txt outside the views root)
request=GET /render?template=inside.eta
status=200
body="SAFE_INSIDE_TEMPLATE"
request=GET /render?template=..%2Foutside%2Fsecret.txt
status=500
body="Template '../outside/secret.txt' is not in the views directory"
request=GET /render?template=shared%2Fsecret.txt
status=200
body="ETA_SYMLINK_SECRET_INDEPENDENT_9b71"
```

OSV returns `{}` for `eta@4.6.1`; the package-wide OSV records are older advisories fixed in `2.0.0`. The defect was reported upstream as issue `bgub/eta#375` and fix PR `bgub/eta#381`, created 2026-12-07 and still open; it adds canonical real-path containment checks. No published npm release contains the fix, and npm `latest` remains `4.6.1`.

CVSS 3.1 is **5.9** (`AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:N/A:N`) when an unauthenticated request controls the template name and a symlink already exists inside `views`. If the sink requires authentication, `PR:L` gives **5.3**. The score is not higher because the attack needs both the template-name sink and a symlink in `views`, which can come from deployment layouts, shared mounts, or a separate file-write primitive; the proof creates the symlink locally as the precondition and the HTTP request only reads through it. The defect is a containment bypass, not arbitrary file read absent those preconditions.

## The model

A symlink inside `views` must not let a template name read files outside `views`. The invariant: an outside file is read only after canonical containment has been checked.

```ts
let serverStarted = false;
let viewsConfigured = false;
let symlinkInViews = false;
let templateRequested = false;
let lexicalCheckPassed = false;
let canonicalCheckPerformed = false;
let outsideFileRead = false;

export function startServer(): void {
  if (serverStarted) return;
  serverStarted = true;
}

export function configureViews(): void {
  if (!serverStarted || viewsConfigured) return;
  viewsConfigured = true;
}

export function createSymlinkInViews(): void {
  if (!viewsConfigured || symlinkInViews) return;
  symlinkInViews = true;
}

export function requestSymlinkTemplate(): void {
  if (!symlinkInViews || templateRequested) return;
  templateRequested = true;
}

export function passLexicalContainment(): void {
  if (!templateRequested || lexicalCheckPassed) return;
  lexicalCheckPassed = true;
}

export function readOutsideFile(): void {
  if (!lexicalCheckPassed || outsideFileRead) return;
  outsideFileRead = true;
}

export function viewsContainmentHolds(): boolean {
  return !outsideFileRead || canonicalCheckPerformed;
}
```

## What TLA-ts found

```text
Error: Invariant viewsContainmentHolds is violated.

State 1: <Initial predicate>
/\ serverStarted = FALSE
/\ viewsConfigured = FALSE
/\ symlinkInViews = FALSE
/\ templateRequested = FALSE
/\ lexicalCheckPassed = FALSE
/\ canonicalCheckPerformed = FALSE
/\ outsideFileRead = FALSE

State 2: <startServer()>
/\ serverStarted = TRUE
/\ viewsConfigured = FALSE
/\ symlinkInViews = FALSE
/\ templateRequested = FALSE
/\ lexicalCheckPassed = FALSE
/\ canonicalCheckPerformed = FALSE
/\ outsideFileRead = FALSE

State 3: <configureViews()>
/\ serverStarted = TRUE
/\ viewsConfigured = TRUE
/\ symlinkInViews = FALSE
/\ templateRequested = FALSE
/\ lexicalCheckPassed = FALSE
/\ canonicalCheckPerformed = FALSE
/\ outsideFileRead = FALSE

State 4: <createSymlinkInViews()>
/\ serverStarted = TRUE
/\ viewsConfigured = TRUE
/\ symlinkInViews = TRUE
/\ templateRequested = FALSE
/\ lexicalCheckPassed = FALSE
/\ canonicalCheckPerformed = FALSE
/\ outsideFileRead = FALSE

State 5: <requestSymlinkTemplate()>
/\ serverStarted = TRUE
/\ viewsConfigured = TRUE
/\ symlinkInViews = TRUE
/\ templateRequested = TRUE
/\ lexicalCheckPassed = FALSE
/\ canonicalCheckPerformed = FALSE
/\ outsideFileRead = FALSE

State 6: <passLexicalContainment()>
/\ serverStarted = TRUE
/\ viewsConfigured = TRUE
/\ symlinkInViews = TRUE
/\ templateRequested = TRUE
/\ lexicalCheckPassed = TRUE
/\ canonicalCheckPerformed = FALSE
/\ outsideFileRead = FALSE

State 7: <readOutsideFile()>
/\ serverStarted = TRUE
/\ viewsConfigured = TRUE
/\ symlinkInViews = TRUE
/\ templateRequested = TRUE
/\ lexicalCheckPassed = TRUE
/\ canonicalCheckPerformed = FALSE
/\ outsideFileRead = TRUE
```

## The fix

Resolve both the views root and the candidate path before checking containment, as upstream PR #381 does:

```diff
--- a/src/file-handling.ts
+++ b/src/file-handling.ts
@@ -70,6 +70,9 @@ export function resolvePath(
     resolvedFilePath = path.join(views, templatePath);
   }
-  if (dirIsChild(views, resolvedFilePath)) {
+  if (
+    dirIsChild(views, resolvedFilePath) &&
+    dirIsChild(resolveRealPath(views), resolveRealPath(resolvedFilePath))
+  ) {
     // add resolved path to the cache
     if (baseFilePath && this.config.cacheFilepaths) {
       this.filepathCache[cacheIndex] = resolvedFilePath;
@@ -84,7 +87,72 @@ export function resolvePath(
   }
 }
+const MAX_SYMLINK_DEPTH = 40;
+
+function resolveRealPath(targetPath: string): string {
+  const missingSegments: string[] = [];
+  let current = path.resolve(targetPath);
+  let symlinkDepth = 0;
+
+  while (true) {
+    try {
+      const realCurrent = fs.realpathSync(current);
+      return missingSegments.length > 0
+        ? path.join(realCurrent, ...missingSegments.reverse())
+        : realCurrent;
+    } catch (err: unknown) {
+      const code =
+        err && typeof err === "object" && "code" in err
+          ? (err as { code?: unknown }).code
+          : undefined;
+
+      if (code !== "ENOENT" && code !== "ENOTDIR") {
+        throw err;
+      }
+
+      if (code === "ENOENT") {
+        try {
+          if (fs.lstatSync(current).isSymbolicLink()) {
+            if (++symlinkDepth > MAX_SYMLINK_DEPTH) {
+              throw new EtaFileResolutionError(
+                `Too many symbolic links while resolving '${targetPath}'`,
+              );
+            }
+            const linkTarget = fs.readlinkSync(current);
+            const linkDir = fs.realpathSync(path.dirname(current));
+            current = path.resolve(linkDir, linkTarget);
+            continue;
+          }
+        } catch (lstatErr: unknown) {
+          const lstatCode =
+            lstatErr && typeof lstatErr === "object" && "code" in lstatErr
+              ? (lstatErr as { code?: unknown }).code
+              : undefined;
+          if (lstatCode !== "ENOENT" && lstatCode !== "ENOTDIR") {
+            throw lstatErr;
+          }
+        }
+      }
+
+      const parent = path.dirname(current);
+      if (parent === current) {
+        return missingSegments.length > 0
+          ? path.join(current, ...missingSegments.reverse())
+          : current;
+      }
+
+      missingSegments.push(path.basename(current));
+      current = parent;
+    }
+  }
+}
+
 function dirIsChild(parent: string, dir: string) {
   const relative = path.relative(parent, dir);
-  return relative && !relative.startsWith("..") && !path.isAbsolute(relative);
+  return (
+    Boolean(relative) &&
+    relative !== ".." &&
+    !relative.startsWith(`..${path.sep}`) &&
+    !path.isAbsolute(relative)
+  );
 }
 const absolutePathRegExp = /^\\|^\//;
```
