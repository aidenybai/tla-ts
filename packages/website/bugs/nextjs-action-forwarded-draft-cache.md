# Spoofed `x-action-forwarded` writes Draft Mode content into the Next.js shared cache

Next.js 16.5.2 and 16.5.3 trust the client-supplied `x-action-forwarded` header. When a Server Action enables Draft Mode, the header skips action cleanup, leaving `workStore.isDraftMode` false while the page renders, so `unstable_cache` writes draft-only content into the shared cache.

## The bug

`x-action-forwarded` is not in `INTERNAL_HEADERS` (`dist/server/lib/server-ipc/utils.js:64-78`), so the incoming value is not stripped by `filterInternalHeaders`. `dist/server/app-render/action-handler.js:535-539` reads it directly:

```js
const actionWasForwarded = Boolean(req.headers["x-action-forwarded"]);
const shouldSkipPageRendering = actionWasForwarded || isActionOnlyFallbackRequest;
```

For a multipart Server Action that renders the page again, `executeActionAndPrepareForRender` returns with `skipPageRendering` true, and the cleanup block at `action-handler.js:1014-1024` is skipped. That block is what copies the Draft Mode change into the work store:

```js
if (!skipPageRendering) {
  requestStore.phase = 'render';
  // ...
  workStore.isDraftMode = requestStore.draftMode.isEnabled;
```

The page then renders with `draftMode().isEnabled === true` while `workStore.isDraftMode` is still false, and `unstable_cache` sees a normal, non-draft request and writes the draft value under the public key.

The lab route caches one value per slug with a Server Action that checks a preview secret and calls `draftMode().enable()`. The action id is visible in the HTML of any other slug. Without the spoofed header the public cache keeps the published value; with the header the unpublished draft value is served to anonymous visitors:

```console
$ cat audit/repro/nextjs-action-forwarded-draft-cache.txt
Next.js 16.5.2 app route /draft/[slug] (unstable_cache keyed by slug; Server Action checks PREVIEW_SECRET_123 then calls draftMode().enable())
slug=cold-1797567502789801796
GET action id from another slug:
action_id=40cf8fdcebe1d00dfdbe902b7f5e329006c751bcb6
POST with x-action-forwarded: 1 and preview token:
ARTICLE=<!-- -->UNPUBLISHED_DRAFT_cold-1797567502789801796<!-- --> DRAFT=<!-- -->true
Anonymous GET after:
ARTICLE=<!-- -->UNPUBLISHED_DRAFT_cold-1797567502789801796<!-- --> DRAFT=<!-- -->false
Control without x-action-forwarded (fresh slug):
slug=control-1797567504749373109
POST without header:
ARTICLE=<!-- -->UNPUBLISHED_DRAFT_control-1797567504749373109<!-- --> DRAFT=<!-- -->true
Anonymous GET after:
ARTICLE=<!-- -->PUBLISHED_control-1797567504749373109<!-- --> DRAFT=<!-- -->false
```

The same code is present in `next@16.5.3`, the latest npm release as of 2026-12-18. CVSS 3.1 for the lab action, which requires the preview secret: `AV:N/AC:L/PR:L/UI:N/S:U/C:H/I:L/A:N` = **7.1**. An action with no secret check needs no credentials and scores **8.2** (`PR:N`). The cache entry must be cold, such as a new slug or an expired entry.

## The model

A Server Action enables Draft Mode. A spoofed header skips cleanup, so the shared cache accepts the draft value. The invariant: draft content must not enter the shared cache.

```ts
let tested = false;
let sentForwardedHeader = false;
let draftEnabled = false;
let cleanupRan = false;
let sharedCache = "";

export function callAction(header: "none" | "forwarded"): void {
  if (tested) return;
  sentForwardedHeader = header === "forwarded";
  draftEnabled = true;
  cleanupRan = !sentForwardedHeader;
  if (!cleanupRan) sharedCache = "UNPUBLISHED_DRAFT";
  tested = true;
}

export function draftStaysOutOfSharedCache(): boolean {
  return !tested || !draftEnabled || sharedCache === "";
}
```

## What TLA-ts found

```text
Error: Invariant draftStaysOutOfSharedCache is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ sentForwardedHeader = FALSE
/\ draftEnabled = FALSE
/\ cleanupRan = FALSE
/\ sharedCache = ""

State 2: <callAction("forwarded")>
/\ tested = TRUE
/\ sentForwardedHeader = TRUE
/\ draftEnabled = TRUE
/\ cleanupRan = FALSE
/\ sharedCache = "UNPUBLISHED_DRAFT"
```

## The fix

Run the draft-mode cleanup even when page rendering is skipped:

```diff
--- a/packages/next/src/server/app-render/action-handler.ts
+++ b/packages/next/src/server/app-render/action-handler.ts
@@ -1014,1 +1014,1 @@
-        if (!skipPageRendering) {
+        if (!skipPageRendering || requestStore.draftMode.isEnabled) {
```
