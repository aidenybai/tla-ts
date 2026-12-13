# normalizePath dropped a parent segment in TypeScript

`normalizePath("a/../../b")` returned `"b"` instead of `"../b"`.

## The bug

`normalizePath` resolves the `..` segments of a path. In `a/../../b`, the first `..` cancels `a`. The second has nothing left to cancel, so it must stay in the path. `normalizePath` dropped it.

## The model

The model imports the real path module. `normalize` picks one of four relative paths. `retainsUnresolvedParentSegments` compares the result with the expected path.

```ts
import { normalizePath } from "../../src/api/path.ts";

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

`npx tla` on the code before the fix (trimmed):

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

After the fix, the same model checks all 5 distinct states and finds no violation.

## The fix

The fix removes the cancelled first segment even when it's one character long. It also rechecks after each `..` whether a normal directory remains. The [pull request](https://github.com/aidenybai/TypeScript/pull/1) also adds tests.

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
