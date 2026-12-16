# next/image cached one variant of a per-user image for every user

The image optimizer fetches the upstream URL with no cookies and caches the bytes under the URL alone, so a per-user route is optimized as an anonymous visitor and that one variant is served to every user for the cache lifetime.

## The bug

`/_next/image?url=/api/avatar&w=64&q=75` describes one image, not one viewer. The optimizer resolves it by calling `fetchExternalImage(href, …)`, which requests the upstream with

```ts
headers: {
}
```

(`server/image-optimizer.ts:1014`). No `Cookie`, no `Authorization`. The result is stored in an entry keyed on `(href, width, quality, mimeType)` — `href` only, no user dimension — and the TTL is `Math.max(minimumCacheTTL, getMaxAge(upstream))` (`server/image-optimizer/transform.ts:131`), so an upstream that says `private, no-store` still gets the 4 hour floor.

Measured on a route that returns a different PNG per `Cookie` and declares `private, no-store, max-age=0, must-revalidate`:

```text
direct  user=a  -> 737a85  (red)    cache-control: private, no-store
direct  user=b  -> e80f58  (blue)   cache-control: private, no-store

image   no cookie -> e1add7  MISS
image   user=a    -> e1add7  HIT     <- the anonymous variant
image   user=b    -> e1add7  HIT     <- and for every later user
```

`e1add7` is exactly the bytes of the no-cookie request, so the optimizer never saw either user's cookies, and its response is `public`. Anything that points an `<Image src>` at a route that personalizes by cookie, `Authorization`, or a rotating signature (avatars, charts, invoice previews, OG cards) shows the anonymous or first-seen variant for the whole TTL. If the route answers `401` to an anonymous caller, that response is what gets frozen.

## The model

The optimizer loads the image as an anonymous visitor and the shared cache hands that entry to everyone. The invariant: a viewer only ever gets the image built for them.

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

Respect what the upstream said. A `private`, `no-store` or `no-cache` response describes one requester, so the shared entry must not be kept past what the response allowed — `minimumCacheTTL` is a floor for cacheable images, not a licence to share private ones.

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
