# The Next.js image optimizer follows redirects to hosts that remotePatterns rejects

The image optimizer checks the host in `url=` against `remotePatterns` but does not check the host of a redirect target. Any allowlisted host can make the optimizer fetch from any other host.

## The bug

`validateUrlParam` refuses a URL whose host is not in `remotePatterns`:

```text
$ GET /_next/image?url=http://127.0.0.1:9301/pic.png&w=48&q=75
  http=400  "url" parameter is not allowed
```

Once the request is allowed, `fetchExternalImage` follows a `302` by recursing on the redirect target. That hop has no pattern check:

```js
const redirect = new URL(locationHeader, href).href;
return fetchExternalImage(
  redirect,
  dangerouslyAllowLocalIP,
  maximumResponseBody,
  count - 1,
  abortSignal,
);
```

This run uses `remotePatterns: [{ protocol: 'http', hostname: '127.0.0.1', port: '9300' }]` and a `302` from `:9300` to `:9301`:

```text
$ GET /_next/image?url=http://127.0.0.1:9300/a.png&w=48&q=75
  http=200  content-type: image/png  103 bytes
```

The optimizer fetched `:9301`, which it rejects when asked for it directly. The same path skips the allowlist for `localPatterns` redirects by design. `validateUrlParam(..., true)` sets `isRedirect` and skips `hasRemoteMatch`. The comment says so:

> we intentionally skip validation for local/remotePatterns when validating redirect locations so that we don't break a src img redirect to a new domain (e.g. github.com => githubusercontent.com)

The intent is reasonable. The consequence is that `remotePatterns` filters only the first hop and is not an allowlist. An app can allowlist a host it trusts, such as one of these:

- Its own CDN
- An S3 bucket
- A partner domain

That host's `Location` header then decides what the origin fetches next.

The pinned DNS guard still applies. It refuses a redirect to a literal private address unless `dangerouslyAllowLocalIP` is set. An earlier measurement returned `hostname resolved to private IP ["127.0.0.1"]`. The redirect escapes only the public allowlist.

## The model

The optimizer checks the host in the URL, then fetches the host that the redirect names. `fetchImage` picks an allowed host or another host, and an optional redirect to the other host. `onlyAllowlistedHostsAreFetched` says every fetched host is allowlisted.

```ts
let tested = false;
let checked = "";
let fetched = "";

export function fetchImage(url: "allowed" | "other", redirectsTo: "none" | "other"): void {
  if (tested) return;
  checked = url;
  if (url === "other") {
    // rejected by remotePatterns before any request
    fetched = "";
    tested = true;
    return;
  }
  fetched = redirectsTo === "other" ? "other" : url;
  tested = true;
}

export function onlyAllowlistedHostsAreFetched(): boolean {
  return !tested || fetched !== "other";
}
```

## What TLA-ts found

```text
Error: Invariant onlyAllowlistedHostsAreFetched is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ checked = ""
/\ fetched = ""

State 2: <fetchImage("allowed","other")>
/\ tested = TRUE
/\ checked = "allowed"
/\ fetched = "other"
```

## The fix

The fix checks every hop, not only the first URL. It passes `remotePatterns` into the fetch and rejects a redirect target that does not match.

```diff
--- a/packages/next/src/server/image-optimizer.ts
+++ b/packages/next/src/server/image-optimizer.ts
@@ -830,7 +830,8 @@ export async function fetchExternalImage(
   dangerouslyAllowLocalIP: boolean,
   maximumResponseBody: number,
   count = 3,
-  abortSignal?: AbortSignal
+  abortSignal?: AbortSignal,
+  remotePatterns?: NonNullable<ImageConfigComplete['remotePatterns']>
 ): Promise<ImageUpstream> {
   const url = new URL(href)
   // `URL.hostname` keeps the brackets around an IPv6 literal, the socket does not
@@ -923,12 +924,18 @@ export async function fetchExternalImage(
       )
     }
     const redirect = new URL(locationHeader, href).href
+    // `remotePatterns` is a security boundary, so the hop it points at has to
+    // satisfy it too, not just the URL the client sent.
+    if (remotePatterns && !hasRemoteMatch([], remotePatterns, new URL(redirect))) {
+      throw new ImageError(400, '"url" parameter is not allowed')
+    }
     return fetchExternalImage(
       redirect,
       dangerouslyAllowLocalIP,
       maximumResponseBody,
       count - 1,
-      abortSignal
+      abortSignal,
+      remotePatterns
     )
   }

@@ -994,7 +1001,8 @@ export async function fetchInternalImage(
   ) => Promise<void>,
   imagesConfig: ImageConfigComplete,
   count = imagesConfig.maximumRedirects,
-  abortSignal?: AbortSignal
+  abortSignal?: AbortSignal,
+  remotePatterns?: NonNullable<ImageConfigComplete['remotePatterns']>
 ): Promise<ImageUpstream> {
   try {
     abortSignal?.throwIfAborted()
```
