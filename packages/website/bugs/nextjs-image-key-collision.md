# Two different images share one cache entry in the Next.js image optimizer

The image optimizer builds its cache key with no separator between fields. Two different images can get the same key, and the optimizer serves one for the other at the wrong width.

## The bug

`ImageOptimizerCache.getCacheKey` hashes `[CACHE_VERSION, href, width, quality, mimeType]`. `getHash` feeds each item into one SHA-256 with nothing between them:

```js
for (let item of items) {
  if (typeof item === "number") hash.update(String(item));
  else {
    hash.update(item);
  }
}
```

`('/a', 64)` and `('/a6', 4)` therefore hash the same byte string, `8/a6475image/png`, and produce one cache entry. The optimizer serves whichever image it caches first for the other, at the wrong width, for the cache lifetime.

The config only needs both widths in `imageSizes` or `deviceSizes`. The `href` is whatever the client puts in `url=`.

This end to end measurement uses a build with `imageSizes: [4, 64]`. Two local routes return solid red and solid blue:

```text
# the two sources, fetched directly
/img/a   md5 737a8554877f871a9093022a04c78f06
/img/a6  md5 e80f580d4aa42f109bb1d91257b7fa02

# through the optimizer
/_next/image?url=%2Fimg%2Fa&w=64&q=75    -> 200  cache=MISS  md5 3214ac43aaa205cc64c9467925b5cb6d
/_next/image?url=%2Fimg%2Fa6&w=4&q=75     -> 200  cache=HIT   md5 3214ac43aaa205cc64c9467925b5cb6d
```

The second request asked for the blue image at width 4. It got the red image at width 64 from the cache. The exported function alone reproduces the same pair:

```text
$ node -e "ImageOptimizerCache.getCacheKey({href:'/a6',width:4,quality:75,mimeType:'image/png'}) ..."
key(/a6, w=4):  9nzlREy2iUZ-p6d3q4FTvJhs8NtHNUwVLS4eGoYb8CM
key(/a,  w=64): 9nzlREy2iUZ-p6d3q4FTvJhs8NtHNUwVLS4eGoYb8CM
collision: true
```

The client chooses `href`, so an attacker can build a URL whose key matches an existing entry. The optimizer then serves somebody else's image for that URL. It keeps doing so for `max(minimumCacheTTL, upstream max-age)`.

## The model

Two different images must never share a cache entry. `request` asks for `/a` or `/a6` when the cache holds the entry for `/a`. `eachUrlGetsItsOwnBytes` says the bytes served for a URL came from that URL.

```ts
let tested = false;
let cachedFor = "";
let servedFor = "";

export function request(url: "/a" | "/a6"): void {
  if (tested) return;
  // "/a" + 64 and "/a6" + 4 produce the same cache key
  cachedFor = "/a";
  servedFor = url;
  tested = true;
}

export function eachUrlGetsItsOwnBytes(): boolean {
  return !tested || servedFor === cachedFor;
}
```

## What TLA-ts found

```text
Error: Invariant eachUrlGetsItsOwnBytes is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ cachedFor = ""
/\ servedFor = ""

State 2: <request("/a6")>
/\ tested = TRUE
/\ cachedFor = "/a"
/\ servedFor = "/a6"
```

## The fix

The fix writes the length of each field before the field in the hash input. Two different tuples can no longer produce the same bytes.

```diff
--- a/packages/next/src/server/image-optimizer/extract-etag.ts
+++ b/packages/next/src/server/image-optimizer/extract-etag.ts
@@ -3,10 +3,11 @@ import { createHash } from 'crypto'
 export function getHash(items: (string | number | Buffer)[]) {
   const hash = createHash('sha256')
   for (let item of items) {
-    if (typeof item === 'number') hash.update(String(item))
-    else {
-      hash.update(item)
-    }
+    // Length-prefix each field: without it `["/a", 64]` and `["/a6", 4]` hash
+    // the same bytes, so two images can share one cache entry.
+    const value = typeof item === 'number' ? String(item) : item
+    hash.update(`${Buffer.byteLength(value)}:`)
+    hash.update(value)
   }
   // See https://en.wikipedia.org/wiki/Base64#URL_applications
   return hash.digest('base64url')
```
