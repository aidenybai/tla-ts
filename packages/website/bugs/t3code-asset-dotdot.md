# A workspace file whose name starts with `..` is treated as outside the root in t3code

The containment check is a prefix test on `..`, so a sibling named `..odd.css` — or a folder named `..cache` — is classified as escaping the root and its assets are dropped.

## The bug

`resolveCanonicalWorkspaceFile` decides containment with `relative.startsWith("..")` (`apps/server/src/assets/AssetAccess.ts:371`; the same shape at `:381` for the preview base). `path.relative()` returns `"..odd.css"` for a sibling whose name merely begins with two dots, so a real in-root file is judged outside:

```text
dep report.html "report.html"
dep ..odd.css null                 # the sibling exists, yet is dropped
dep ..cache/inner.css null         # the folder ..cache exists, yet is dropped
page in ..cache: claim kind "media-file-exact"    # downgraded from workspace-file
page in ..cache: sibling inner.css undefined      # its CSS is never served
```

When the *page* lives in a `..`-prefixed folder, line 371 returns null first, so `finalizeWorkspaceFileAsset` falls into its "link out of root" branch and mints a single-file `media-file-exact` grant instead of the `workspace-file` grant that permits siblings — the page renders unstyled. It fails closed (content dropped, never leaked), but five other spots share the loose pattern (`http.ts:1025,1027`, `attachmentPaths.ts:37`, `cloud/pinnedRuntime.ts:733`, `git/GitManager.ts:1195`), and the correct form already exists in `workspace/WorkspaceFileSystem.ts`.

## The model

```ts
let tested = false;
let verdict = "";

export function classifySibling(name: "inner.css" | "..odd.css"): void {
  if (tested) return;
  // a prefix test on ".." reads a sibling called `..odd.css` as outside the root
  verdict = name === "..odd.css" ? "outside" : "inside";
  tested = true;
}

export function filesInsideTheRootAreServed(): boolean {
  return !tested || verdict === "inside";
}
```

## What TLA-ts found

```text
Error: Invariant filesInsideTheRootAreServed is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ verdict = ""

State 2: <classifySibling("..odd.css")>
/\ tested = TRUE
/\ verdict = "outside"
```

## The fix

Test for the parent segment itself, not for any name that begins with two dots:

```diff
--- a/apps/server/src/assets/AssetAccess.ts
+++ b/apps/server/src/assets/AssetAccess.ts
@@ -368,7 +368,9 @@ const resolveCanonicalWorkspaceFile = Effect.fn("AssetAccess.resolveCanonicalWor
 
     const path = yield* Path.Path;
     const relative = path.relative(canonicalRoot.value, canonicalFile.value);
-    if (relative === "" || relative.startsWith("..") || path.isAbsolute(relative)) return null;
+    // `..odd.css` is a sibling inside the root; only `..` or `../<x>` escapes it.
+    const escapesRoot = relative === ".." || relative.startsWith(`..${path.sep}`);
+    if (relative === "" || escapesRoot || path.isAbsolute(relative)) return null;
 
     if (input.previewBaseRelativePath !== undefined) {
       // The opened entry's own folder may be hidden; nothing below it may.
```
