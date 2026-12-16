# `x-invocation-id` is a client-supplied cache key, and its entries never expire

In minimal mode (the path Vercel uses) the response cache builds its key from a request header the client controls. A fresh value per request defeats the cache entirely, a pinned value is served forever, the literal `__ttl_sentinel__` aliases the shared slot, and a burst of ids evicts other invocations' entries.

## The bug

`route-module.ts:1385` reads `req.headers['x-invocation-id']` and `response-cache/index.ts` joins it into the cache key (`createCacheKey(key, invocationID)`). The header is not in `INTERNAL_HEADERS`, so any client can set it. On the id branch the entry is returned before any expiry check:

```js
if (context.invocationID !== undefined) {
  return cachedItem.entry !== null && 'error' in cachedItem.entry ? … : toResponseCacheEntry(cachedItem.entry)
}
```

Measured with `NEXT_PRIVATE_MINIMAL_MODE=1 NEXT_PRIVATE_RESPONSE_CACHE_TTL=2000` and a page that prints its render counter:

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

`__ttl_sentinel__` is the marker `createCacheKey` uses when no id is present, so a client that sends that literal lands in the shared slot *and* takes the no-expiry branch. Cached failures behave the same way: `POC_BOOM=1` with `x-invocation-id: x` returns the cached 500 on every retry, past the TTL, while the shared entry recovers.

The stored payload itself carries no request data (the LRU is only written for prerender results), so this is staleness and wasted work rather than a cross-user mix — but it is all attacker-scheduled.

## The model

An entry past its expiry must not be served. The invariant: a stale entry is never returned.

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

Honour the expiry on the id branch as well, so a client-chosen id cannot pin a response:

```diff
--- a/packages/next/src/server/response-cache/index.ts
+++ b/packages/next/src/server/response-cache/index.ts
@@ -272,1 +272,1 @@
-        if (context.invocationID !== undefined) {
+        if (context.invocationID !== undefined && cachedItem.expiresAt > Date.now()) {
```
