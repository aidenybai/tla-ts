# Two different images shared one optimizer cache entry

`ImageOptimizerCache.getCacheKey` hashes `[CACHE_VERSION, href, width, quality, mimeType]` by concatenating the fields with no separator, so `/a` at width 64 and `/a6` at width 4 hash to the same key. Whichever image is cached first is served for the other, at the wrong width, for the cache lifetime.

## The bug

`getHash` feeds each item into one SHA-256 with nothing between them:

```js
for (let item of items) {
  if (typeof item === "number") hash.update(String(item));
  else {
    hash.update(item);
  }
}
```

`('/a', 64)` and `('/a6', 4)` therefore hash the same byte string `8/a6475image/png` and produce one cache entry. Both widths only have to be configured (`imageSizes` / `deviceSizes`), and the `href` is whatever the client puts in `url=`.

Measured end to end on a build with `imageSizes: [4, 64]` and two local routes that return solid red and solid blue:

```text
# the two sources, fetched directly
/img/a   md5 737a8554877f871a9093022a04c78f06
/img/a6  md5 e80f580d4aa42f109bb1d91257b7fa02

# through the optimizer
/_next/image?url=%2Fimg%2Fa&w=64&q=75    -> 200  cache=MISS  md5 3214ac43aaa205cc64c9467925b5cb6d
/_next/image?url=%2Fimg%2Fa6&w=4&q=75     -> 200  cache=HIT   md5 3214ac43aaa205cc64c9467925b5cb6d
```

The second request asked for the blue image at width 4 and got the red image at width 64, from cache. The same pair is reproducible from the exported function alone:

```text
$ node -e "ImageOptimizerCache.getCacheKey({href:'/a6',width:4,quality:75,mimeType:'image/png'}) ..."
key(/a6, w=4):  9nzlREy2iUZ-p6d3q4FTvJhs8NtHNUwVLS4eGoYb8CM
key(/a,  w=64): 9nzlREy2iUZ-p6d3q4FTvJhs8NtHNUwVLS4eGoYb8CM
collision: true
```

Because `href` is chosen by the client, an attacker can aim a URL of their own at an existing entry — the served bytes are somebody else's image, and they stay that way for `max(minimumCacheTTL, upstream max-age)`.

## The model

Two different images must never share a cache entry. The invariant: whatever a URL is served came from that URL.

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

Length-prefix every field before hashing, so no two tuples can run together:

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
