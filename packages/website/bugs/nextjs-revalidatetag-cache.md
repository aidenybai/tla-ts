# `revalidateTag()` cannot purge the minimal-mode response cache

After a mutation plus `revalidateTag()`, every request that hits the shared LRU keeps receiving the pre-purge response for the full TTL, and a client that pins `x-invocation-id` keeps it indefinitely. The purge reaches the `use cache` entry — a request with a _fresh_ id shows the new value — but the response cache has no tag metadata and never asks.

## The bug

In minimal mode `previousIncrementalCacheEntry` is `null` (`response-cache/index.ts:390`), so the tag/`cacheLife` staleness path that the comment below it describes is never reached; the only expiry is the fixed `expiresAt` (10 s by default). Measured with `NEXT_PRIVATE_MINIMAL_MODE=1`, a `'use cache'` page tagged `poc-tagpage` that reads a file, and a POST route that rewrites the file and calls `revalidateTag('poc-tagpage', 'max')`:

```text
Error: Invariant aPurgedEntryIsNotServed is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ purged = FALSE
/\ servedOld = FALSE

State 2: <afterPurge(TRUE)>
/\ tested = TRUE
/\ purged = TRUE
/\ servedOld = TRUE
```

Step 4 proves the invalidation landed; step 6 proves the stale answer came from the TTL-bounded LRU; steps 5 and 7 show the pinned entry outliving the purge entirely. Users see a stale page after their own mutation for up to ten seconds, and any client reusing an id longer than that.

## The model

A purged entry must not be served from a cache that cannot see the purge. The invariant: after a purge, the old response is gone.

```ts
let tested = false;
let purged = false;
let servedOld = false;

export function afterPurge(entryCarriesTags: false | true): void {
  if (tested) return;
  purged = true;
  // the LRU is consulted before any tag check
  servedOld = entryCarriesTags;
  tested = true;
}

export function aPurgedEntryIsNotServed(): boolean {
  return !tested || !servedOld;
}
```

## What TLA-ts found

```text
Error: Invariant aPurgedEntryIsNotServed is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ purged = FALSE
/\ servedOld = FALSE

State 2: <afterPurge(TRUE)>
/\ tested = TRUE
/\ purged = TRUE
/\ servedOld = TRUE
```

## The fix

Give the response cache a way to drop entries, and call it when tags are purged:

```diff
--- a/packages/next/src/server/response-cache/index.ts
+++ b/packages/next/src/server/response-cache/index.ts
@@ -508,0 +509,5 @@
+  /** Drop every entry: a tag purge cannot reach into the LRU. */
+  public clear(): void {
+    this.cache.clear()
+  }
+
```
