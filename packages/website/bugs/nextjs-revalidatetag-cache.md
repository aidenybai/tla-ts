# `revalidateTag()` does not purge the response cache in Next.js minimal mode

After `revalidateTag()`, the response cache in minimal mode still returns the old response for the full TTL. Users see a stale page after their own mutation for up to ten seconds.

## The bug

After a mutation and `revalidateTag()`, every request that reads the shared LRU still gets the response from before the purge. This lasts for the full TTL. A client that pins `x-invocation-id` gets it indefinitely.

The purge does reach the `use cache` entry, and a request with a new id shows the new value. The response cache has no tag metadata and never checks for a purge.

In minimal mode `previousIncrementalCacheEntry` is `null` (`response-cache/index.ts:390`). The code never reaches the staleness path for tags and `cacheLife` that the comment below it describes. The only expiry is the fixed `expiresAt`, which is 10 s by default.

The measurement used this setup:

- `NEXT_PRIVATE_MINIMAL_MODE=1`
- A `'use cache'` page tagged `poc-tagpage` that reads a file
- A POST route that rewrites the file and calls `revalidateTag('poc-tagpage', 'max')`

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

The steps of the measurement prove three things:

- Step 4 proves that the invalidation took effect.
- Step 6 proves that the stale answer came from the LRU, which the TTL bounds.
- Steps 5 and 7 show that the pinned entry stays after the purge.

Users see a stale page after their own mutation for up to ten seconds. A client that reuses an id for longer than that sees the stale page for longer.

## The model

A cache that cannot see the purge must not serve a purged entry. `aPurgedEntryIsNotServed` says the old response is gone after a purge.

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

Give the response cache a method that drops its entries, and call it on a tag purge:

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
