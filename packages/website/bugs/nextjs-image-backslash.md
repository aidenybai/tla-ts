# A backslash in the image URL bypasses localPatterns in Next.js

When the image URL contains a backslash, `/_next/image` checks one path against `localPatterns` and fetches another. The optimizer serves a local path that the allowlist rejects.

## The bug

`/_next/image` parses the `url` parameter twice, once to check the allowlist and once to fetch. The two parsers disagree about a literal backslash. The local branch validates with a WHATWG relative parse, `new URL(url, 'http://n')`, where a leading `\` starts an authority. Then it returns the raw string:

```js
if (!isRedirect && !hasLocalMatch(localPatterns, url)) {
  return { errorMessage: '"url" parameter is not allowed' };
}
return { href: url, isAbsolute: false };
```

`fetchInternalImage` parses that raw string again with `parseRelativeUrl`. That function concatenates `http://n` and the URL, and keeps the value as a path:

```
url param            = "/\x/assets/logo.png"
validator pathname   = "/assets/logo.png"     -> allowed by { pathname: '/assets/**' }
fetched pathname     = "//x/assets/logo.png"  -> 308 -> "/x/assets/logo.png"  (not allowed)
```

This end to end run uses `localPatterns: ['/p.png', '/assets/**', …]` and one file of a solid colour per path. The probe reads the pixel back, so the body identifies the file:

```text
url="/assets/logo.png"       HTTP 200  png YELLOW=assets/logo.png
url="/x/assets/logo.png"     HTTP 400  "url" parameter is not allowed     <- denied
url="/\x/assets/logo.png"    HTTP 200  png CYAN=x/assets/logo.png        <- fetched anyway

url="/p.png"                 HTTP 200  png RED=p.png
url="/img/p.png"             HTTP 400  "url" parameter is not allowed
url="/\img/p.png"            HTTP 200  png GREEN=img/p.png               <- even with an exact pattern
```

The same requests with `curl`:

```bash
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3111/_next/image?url=%2F%5Cx%2Fassets%2Flogo.png&w=64&q=75'   # 200
curl -s -o /dev/null -w '%{http_code}\n' 'http://127.0.0.1:3111/_next/image?url=%2Fx%2Fassets%2Flogo.png&w=64&q=75'      # 400
```

With `localPatterns: [{ pathname: '/assets/**' }]`, the reachable set becomes `/<any-one-segment>/assets/**`. With an exact pattern, it becomes `/<any-one-segment>/p.png`.

The same branch also decodes the pathname with `decodeURIComponent` and no `try`. A legal filename that contains `%` throws `URIError`, and the request fails with an uncaught 500:

```text
url="/100%.png"              HTTP 500  Internal Server Error

⨯ URIError: URI malformed
    at decodeURIComponent (<anonymous>)
    at validateUrlParam (…/next/dist/server/image-optimizer.js:175:41)
```

A related case of the redirect hole applies here too. That hole is already filed for remote targets. An allowlisted route that redirects serves a local path that the allowlist excludes.

In this test, `localPatterns` has no `/secret/**`, and `/_next/image?url=/secret/s.png` returns 400. `/api/redir` answers with a 307 to `/secret/s.png`. `/_next/image?url=/api/redir` returns 200 with those bytes, because the optimizer validates redirect targets with `isRedirect = true`.

## The model

The optimizer must fetch the URL that it validated. `request` sends the URL with the backslash. `theValidatedUrlIsTheFetchedUrl` says the validated path and the fetched path are the same string.

```ts
let tested = false;
let validated = "";
let fetched = "";

export function request(url: "/\\x/assets/logo.png"): void {
  if (tested) return;
  // the validator sees the authority's path, the fetcher sees a path
  validated = "/assets/logo.png";
  fetched = "//x/assets/logo.png";
  tested = true;
}

export function theValidatedUrlIsTheFetchedUrl(): boolean {
  return !tested || validated === fetched;
}
```

## What TLA-ts found

```text
Error: Invariant theValidatedUrlIsTheFetchedUrl is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ validated = ""
/\ fetched = ""

State 2: <request("/\\x/assets/logo.png")>
/\ tested = TRUE
/\ validated = "/assets/logo.png"
/\ fetched = "//x/assets/logo.png"
```

## The fix

The fix canonicalises the URL once and uses that string in three places:

- The allowlist check
- The recursion test
- The fetch

```diff
--- a/packages/next/src/server/image-optimizer.ts
+++ b/packages/next/src/server/image-optimizer.ts
@@ -144,19 +144,26 @@ function validateUrlParam(
   }

   if (url.startsWith('/')) {
-    if (
-      /\/_next\/image($|\/)/.test(
-        decodeURIComponent(parseUrl(url)?.pathname ?? '')
-      )
-    ) {
+    // Canonicalise once and use that string for both the check and the fetch:
+    // `new URL('/\\x/a', 'http://n')` sees an authority, while the internal
+    // fetch parses the same value as a path, so a literal backslash made the
+    // validated path differ from the fetched one.
+    let canonical = url
+    try {
+      const parsed = parseUrl(url)
+      canonical = `${parsed?.pathname ?? url}${parsed?.search ?? ''}`
+    } catch {
+      /* keep the raw value; the fetch will reject it */
+    }
+    if (/\/_next\/image($|\/)/.test(canonical)) {
       return {
         errorMessage: '"url" parameter cannot be recursive',
       }
     }
-    if (!isRedirect && !hasLocalMatch(localPatterns, url)) {
+    if (!isRedirect && !hasLocalMatch(localPatterns, canonical)) {
       return { errorMessage: '"url" parameter is not allowed' }
     }
-    return { href: url, isAbsolute: false }
+    return { href: canonical, isAbsolute: false }
   }

   let hrefParsed: URL
```
