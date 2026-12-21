# normalizePath dropped a parent segment in the TypeScript 7 JS API package

`normalizePath("a/../../b")` returned `"b"` instead of `"../b"`. `normalizePath` is the internal path helper of the TypeScript 7 JS API package (`packages/typescript/src/api/path.ts`). The package's `./fs` export passes relative file names to this helper. For example, `createFileSystem([["a/../b.ts", "content"]])` stored the key `a/b.ts` instead of `b.ts`. The Go compiler's `tspath` handled the path correctly.

## The bug

`normalizePath` resolves the `..` segments of a path. In `a/../../b`, the first `..` should cancel `a`. The second has nothing left to cancel, so it must stay in the path. For this input `normalizePath` fails to remove the one-character segment `a` at the first `..`. The second `..` then removes it, which gives `"b"`. With a longer first segment `normalizePath` drops the second `..`: `"ab/../../b"` also gives `"b"`. The plainer symptom is that `normalizePath("a/..")` returns `"a"` and `normalizePath("a/../b")` returns `"a/b"`.

## The model

The model imports the real path module. `normalize` picks one of four relative paths. One of them, `"./a/../../b"`, already returns `"../b"` before the fix, so three of the four inputs violate the invariant. `retainsUnresolvedParentSegments` compares the result with the expected path.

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

No fix is merged upstream, and main still returns `"b"`. An earlier report is https://github.com/microsoft/TypeScript/issues/63592. `npx tla` on the code before the proposed fix (trimmed):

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

The fix removes the cancelled first segment even when it's one character long. It also rechecks after each `..` whether a normal directory remains.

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
