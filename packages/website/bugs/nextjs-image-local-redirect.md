# A redirect from a local image route skips remotePatterns in Next.js

The image optimizer follows a redirect from a local route with no pattern check. An app that allows no remote hosts can still be made to fetch any external host.

## The bug

The optimizer checks `/_next/image?url=/some/route` against `localPatterns` as a same-origin fetch. Then it fetches the route's `302` target with no pattern check. `fetchInternalImage` follows a redirect by validating the `Location` with `isRedirect: true`, which skips `hasRemoteMatch`:

```js
// Note - We intentionally skip validation for local/remotePatterns when
// validating redirect locations so that we don't break a src img redirect
// to a new domain (e.g. github.com => githubusercontent.com).
const urlResult = validateUrlParam(locationHeader, imagesConfig, true);
```

The allowlist applies to the URL that the client sent and to nothing after it. This measurement uses a build whose only `remotePatterns` entry is `127.0.0.1:9300`, so Google is not allowed:

```text
# ask for Google directly: correct
GET /_next/image?url=https%3A%2F%2Fwww.google.com%2F…%2Fgooglelogo_color_272x92dp.png&w=64&q=75
  -> 400  "url" parameter is not allowed

# ask for a local route that 302s to the same URL: fetched anyway
GET /_next/image?url=%2Fimg%2Fr&w=64&q=75
  -> 200  image/png  1000 bytes
```

Every app that proxies a CDN has a route of this shape. Examples are `/api/avatar`, which redirects to a signed URL, and `/img/cover`, which redirects to a storage bucket. The URL is relative at the point of the request, so `localPatterns` admits it, or admits everything when unset. The optimizer then follows the `302` without consulting `remotePatterns`.

The pinned DNS guard still refuses literal private addresses, so the redirect escapes only the public allowlist. The remote to remote case has the same conclusion. This case needs no allowlisted remote host.

## The model

`localPatterns` admits a local request, then the route redirects somewhere else. `optimize` picks a local route or an external URL, and whether the local route redirects to an external host. `remoteFetchesAreAllowlisted` says every fetch off the origin satisfies `remotePatterns`.

```ts
let tested = false;
let requested = "";
let fetched = "";

export function optimize(
  url: "local-route" | "external",
  localRouteRedirectsToExternal: false | true,
): void {
  if (tested) return;
  requested = url;
  if (url === "external") {
    // remotePatterns rejects it before any request
    fetched = "";
    tested = true;
    return;
  }
  // local: allowed by localPatterns, then the redirect target is fetched unchecked
  fetched = localRouteRedirectsToExternal ? "external" : "local-route";
  tested = true;
}

export function remoteFetchesAreAllowlisted(): boolean {
  return !tested || fetched !== "external";
}
```

## What TLA-ts found

```text
Error: Invariant remoteFetchesAreAllowlisted is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ requested = ""
/\ fetched = ""

State 2: <optimize("local-route",TRUE)>
/\ tested = TRUE
/\ requested = "local-route"
/\ fetched = "external"
```

## The fix

The fix treats an absolute redirect as a remote fetch, which must satisfy `remotePatterns`. Only redirects that stay on the origin keep the lenient path.

```diff
--- a/packages/next/src/server/image-optimizer.ts
+++ b/packages/next/src/server/image-optimizer.ts
@@ -1054,7 +1054,15 @@ export async function fetchInternalImage(
         )
       }

-      const urlResult = validateUrlParam(locationHeader, imagesConfig, true)
+      // An absolute redirect leaves the app, so the target is a remote image and
+      // has to satisfy remotePatterns. A relative one stays inside and keeps the
+      // old behaviour.
+      const isAbsoluteRedirect = /^https?:\/\//i.test(locationHeader)
+      const urlResult = validateUrlParam(
+        locationHeader,
+        imagesConfig,
+        !isAbsoluteRedirect
+      )
       if ('errorMessage' in urlResult) {
         throw new ImageError(400, urlResult.errorMessage)
       }
```
