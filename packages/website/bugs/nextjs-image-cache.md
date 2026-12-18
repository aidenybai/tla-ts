# next/image serves every user the same cached copy of a personalized image

The image optimizer fetches a personalized image with no cookies and caches it under the URL alone. Every user gets the anonymous variant for the cache lifetime.

## The bug

`/_next/image?url=/api/avatar&w=64&q=75` describes one image, not one viewer. The optimizer resolves it by calling `fetchExternalImage(href, …)`. That function requests the upstream with these headers:

```ts
headers: {
}
```

This code is at `server/image-optimizer.ts:1014`. It sends no `Cookie` and no `Authorization`. The optimizer stores the result in an entry keyed on `(href, width, quality, mimeType)`. The key has `href` only and no user dimension.

The TTL is `Math.max(minimumCacheTTL, getMaxAge(upstream))` (`server/image-optimizer/transform.ts:131`). An upstream that says `private, no-store` still gets the 4 hour floor.

This measurement uses a route that returns a different PNG per `Cookie`. The route declares `private, no-store, max-age=0, must-revalidate`:

```text
direct  user=a  -> 737a85  (red)    cache-control: private, no-store
direct  user=b  -> e80f58  (blue)   cache-control: private, no-store

image   no cookie -> e1add7  MISS
image   user=a    -> e1add7  HIT     <- the anonymous variant
image   user=b    -> e1add7  HIT     <- and for every later user
```

`e1add7` is the bytes of the request with no cookie, so the optimizer saw neither user's cookies. Its response is `public`.

A route can personalize an image by one of these:

- A cookie
- `Authorization`
- A rotating signature

An `<Image src>` that points at such a route shows the anonymous variant, or the first variant seen, for the whole TTL. Examples are avatars, charts, invoice previews and OG cards. If the route answers `401` to an anonymous caller, the optimizer caches that response.

## The model

The optimizer loads the image as an anonymous visitor, and the shared cache serves that entry to every user. `load` picks a user and whether the image comes from the shared cache. `viewerSeesOwnImage` says a viewer only gets the image built for that viewer.

```ts
let tested = false;
let viewer: "" | "alice" | "bob" = "";
let served: "" | "alice" | "bob" | "anonymous" = "";

export function load(user: "alice" | "bob", fromSharedCache: false | true): void {
  if (tested) return;
  viewer = user;
  served = fromSharedCache ? "anonymous" : user;
  tested = true;
}

export function viewerSeesOwnImage(): boolean {
  return !tested || served === viewer;
}
```

## What TLA-ts found

```text
Error: Invariant viewerSeesOwnImage is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ viewer = ""
/\ served = ""

State 2: <load("alice",TRUE)>
/\ tested = TRUE
/\ viewer = "alice"
/\ served = "anonymous"
```

## The fix

The fix applies the upstream's cache directives. A `private`, `no-store` or `no-cache` response describes one requester. The optimizer must not keep the shared entry longer than that response allows. `minimumCacheTTL` is a floor for cacheable images, and it does not permit sharing private ones.

```diff
--- a/packages/next/src/server/image-optimizer/transform.ts
+++ b/packages/next/src/server/image-optimizer/transform.ts
@@ -128,8 +128,14 @@ export async function imageOptimizerTransform(
   // `??` instead of a destructuring default, so that `null` is also replaced
   const timeoutInSeconds =
     opts.timeoutInSeconds ?? DEFAULT_IMG_OPT_TIMEOUT_IN_SECONDS
+  // `private` and `no-store` describe a single requester. The optimized bytes
+  // are stored once for every requester, so the shared entry must not outlive
+  // what the upstream allowed.
+  const sharedCacheable = !/(?:^|,)\s*(?:private|no-store|no-cache)\b/i.test(
+    imageUpstream.cacheControl ?? ''
+  )
   const maxAge = Math.max(
-    minimumCacheTTL,
+    sharedCacheable ? minimumCacheTTL : 0,
     getMaxAge(imageUpstream.cacheControl)
   )
   const upstreamType = await detectContentType(upstreamBuffer)
```
