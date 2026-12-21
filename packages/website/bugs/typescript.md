# TypeScript 7 dropped unresolved parent directories in relative paths

The TypeScript 7 JavaScript API normalized `a/../../b` to `b` instead of `../b`. The same helper stored `a/../b.ts` under `a/b.ts` instead of `b.ts` in the in-memory file system.

## The bug

The [file system API](https://github.com/microsoft/TypeScript/blob/fa381208a351c8293d38ea796aed80374e92b87a/packages/typescript/src/api/fs.ts#L173-L189) passes relative file names to [normalizePath](https://github.com/microsoft/TypeScript/blob/fa381208a351c8293d38ea796aed80374e92b87a/packages/typescript/src/api/path.ts#L303-L332). In `a/../../b`, the first `..` cancels `a`. The second has no directory left to cancel, so the result should start with `../`.

The helper kept the one-character directory `a` on the first step and removed it on the second. For a longer name such as `ab/../../b`, it removed `ab` on the first step but still dropped the second `..`.

## The model

The model imports the package's path module. The `normalize` action tries four relative paths. The `retainsUnresolvedParentSegments` invariant compares each result with the expected path.

```ts
import { normalizePath } from "./package/packages/typescript/src/api/path.ts";

let input = "";
let actual = "";
let expected = "";

export function normalize(path: "a/../../b" | "a/../.." | "a/../../.." | "./a/../../b"): void {
  input = path;
  actual = normalizePath(path);
  expected = path.endsWith("b") ? "../b" : path.endsWith("../../..") ? "../.." : "..";
}

export function retainsUnresolvedParentSegments(): boolean {
  return input === "" || actual === expected;
}
```

## What TLA-ts found

Three of the four paths failed. Only `./a/../../b` returned the expected path before the patch. [TypeScript issue #63592](https://github.com/microsoft/TypeScript/issues/63592) describes the earlier report.

The trace shows the failure for `a/../../b`.

```text
Error: Invariant retainsUnresolvedParentSegments is violated.

State 1: <Initial predicate>
/\ input = ""
/\ actual = ""
/\ expected = ""

State 2: <normalize("a/../../b")>
/\ input = "a/../../b"
/\ actual = "b"
/\ expected = "../b"
```

With the proposed patch, TLA-ts checked all five distinct states and found no violation.

## The fix

The patch removes the first directory even when its name has one character. After each `..`, it checks whether another directory remains to cancel.

```diff
--- a/packages/typescript/src/api/path.ts
+++ b/packages/typescript/src/api/path.ts
@@ -311,12 +311,7 @@ export function getNormalizedAbsolutePath(path: string, currentDirectory: string
                 }
             }
             else if (normalized === undefined) {
-                if (normalizedUpTo - 2 >= 0) {
-                    normalized = path.substring(0, Math.max(rootLength, path.lastIndexOf(directorySeparator, normalizedUpTo - 2)));
-                }
-                else {
-                    normalized = path.substring(0, normalizedUpTo);
-                }
+                normalized = path.substring(0, Math.max(rootLength, path.lastIndexOf(directorySeparator, normalizedUpTo - 2)));
             }
             else {
                 const lastSlash = normalized.lastIndexOf(directorySeparator);
@@ -326,9 +321,10 @@ export function getNormalizedAbsolutePath(path: string, currentDirectory: string
                 else {
                     normalized = root;
                 }
-                if (normalized.length === rootLength) {
-                    seenNonDotDotSegment = rootLength !== 0;
-                }
+            }
+            if (normalized !== undefined) {
+                seenNonDotDotSegment = rootLength !== 0 ||
+                    (normalized.length > 0 && normalized.slice(normalized.lastIndexOf(directorySeparator) + 1) !== "..");
             }
         }
         else if (normalized !== undefined) {
```
