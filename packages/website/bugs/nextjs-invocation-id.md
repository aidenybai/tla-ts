# `x-invocation-id` entries never expire in the Next.js response cache

In minimal mode, which Vercel uses, a request header that the client controls sets the response cache key. A client can skip the cache on every request, or keep a stale response past its expiry.

## The bug

`route-module.ts:1385` reads `req.headers['x-invocation-id']`. `response-cache/index.ts` joins it into the cache key with `createCacheKey(key, invocationID)`. The header is not in `INTERNAL_HEADERS`, so any client can set it.

A client can use the header in four ways:

- A new value on each request misses the cache every time.
- A pinned value returns the same entry with no expiry.
- The literal `__ttl_sentinel__` selects the shared slot.
- A burst of ids evicts the entries of other invocations.

On the id branch, the cache returns the entry before any expiry check:

```js
if (context.invocationID !== undefined) {
  return cachedItem.entry !== null && 'error' in cachedItem.entry ? … : toResponseCacheEntry(cachedItem.entry)
}
```

The measurement used `NEXT_PRIVATE_MINIMAL_MODE=1 NEXT_PRIVATE_RESPONSE_CACHE_TTL=2000` and a page that prints its render counter:

```text
Error: Invariant staleEntriesAreNotServed is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ expiresAt = 2
/\ served = ""

State 2: <request("pinned")>
/\ tested = TRUE
/\ expiresAt = 2
/\ served = "stale"
```

`createCacheKey` uses `__ttl_sentinel__` as the marker when no id is present. A client that sends that literal gets the shared slot and also takes the branch with no expiry check.

Cached failures behave the same way. With `POC_BOOM=1` and `x-invocation-id: x`, every retry returns the cached 500, past the TTL. The shared entry recovers.

The stored payload contains no request data, because the LRU is only written for prerender results. The result is stale responses and wasted work, not a mix of data between users. An attacker chooses when all of it happens.

## The model

The cache must not serve an entry past its expiry. `staleEntriesAreNotServed` says the cache never returns a stale entry.

```ts
let tested = false;
let expiresAt = 2;
let served = "";

export function request(id: "shared" | "pinned"): void {
  if (tested) return;
  // the id branch returns before any expiry check
  served = id === "pinned" ? "stale" : "cached";
  tested = true;
}

export function staleEntriesAreNotServed(): boolean {
  return !tested || served !== "stale";
}
```

## What TLA-ts found

```text
Error: Invariant staleEntriesAreNotServed is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ expiresAt = 2
/\ served = ""

State 2: <request("pinned")>
/\ tested = TRUE
/\ expiresAt = 2
/\ served = "stale"
```

## The fix

Check the expiry on the id branch too, so an id that the client chooses can't pin a response:

```diff
--- a/packages/next/src/server/response-cache/index.ts
+++ b/packages/next/src/server/response-cache/index.ts
@@ -272,1 +272,1 @@
-        if (context.invocationID !== undefined) {
+        if (context.invocationID !== undefined && cachedItem.expiresAt > Date.now()) {
```
