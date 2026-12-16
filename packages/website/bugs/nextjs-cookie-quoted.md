# The Proxy matcher and `cookies()` read a quoted cookie differently in Next.js

The Proxy matcher reads a compliant `Set-Cookie: auth="1"` as `1`, and `cookies()` reads it as `"1"`. The gate authorises a request that the page then denies.

## The bug

The matcher resolves a cookie through the `cookie` package, which trims surrounding whitespace and strips DQUOTEs. `cookies()` builds `RequestCookies` from the same header with `parseCookie`, which does neither:

```text
matcher parse auth="1"  -> {"auth":"1"}        app parseCookie -> [["auth","\"1\""]]
matcher parse auth =1   -> {"auth":"1"}        app parseCookie -> [["auth ","1"]]
```

RFC 6265 §4.1.1 allows `cookie-value = DQUOTE *cookie-octet DQUOTE`. Browsers store those quotes and send them back unchanged, so nobody has to craft the header by hand. Any upstream that is not JavaScript produces it:

- An auth service
- A proxy
- A `Set-Cookie` written by a backend

These results come from a Proxy matcher `has: [{ type: 'cookie', key: 'auth', value: '1' }]` and a page that checks `cookies().get('auth')?.value === '1'`:

```text
Cookie: auth="1"   {"pageSeesAuth":"\"1\"","proxyRan":true,"tenant":"tenant-from-proxy","secret":"DENIED"}
Cookie: auth =1    {"pageSeesAuth":null,"proxyRan":true,"tenant":"tenant-from-proxy","secret":"DENIED"}
Cookie: auth=1     {"pageSeesAuth":"1","proxyRan":true,"tenant":"tenant-from-proxy","secret":"SECRET-VISIBLE"}
```

In two of the three shapes, the gate and the page read different values from the same header. With `auth="1"`, the gate authorises a request that the page rejects. With `auth =1`, the gate still matches and the page loses the cookie, because it reads the name as `auth ` with a trailing space.

A browser produces the quoted form with no help. The app sends `Set-Cookie: q="1"`, and Chromium sends `Cookie: q="1"` back unchanged.

## The model

The gate and the page must read the same value from one header. `thePageAuthorisesWhatTheGateAuthorised` says the page authorises the same value that the gate authorised.

```ts
let tested = false;
let gate = "";
let page = "";

export function request(header: "auth=1" | 'auth="1"'): void {
  if (tested) return;
  // the matcher strips the quotes, the parser behind cookies() keeps them
  gate = "1";
  page = header === 'auth="1"' ? '"1"' : "1";
  tested = true;
}

export function thePageAuthorisesWhatTheGateAuthorised(): boolean {
  return !tested || page === gate;
}
```

## What TLA-ts found

```text
Error: Invariant thePageAuthorisesWhatTheGateAuthorised is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ gate = ""
/\ page = ""

State 2: <request("auth=\"1\"")>
/\ tested = TRUE
/\ gate = "1"
/\ page = "\"1\""
```

## The fix

The fix uses the same parser for the matcher and the page, so one header has one meaning:

```diff
--- a/packages/next/src/shared/lib/router/utils/prepare-destination.ts
+++ b/packages/next/src/shared/lib/router/utils/prepare-destination.ts
@@ -10,6 +10,7 @@ import {
   INTERCEPTION_ROUTE_MARKERS,
   isInterceptionRouteAppPath,
 } from './interception-routes'
+import { parseCookie } from 'next/dist/compiled/@edge-runtime/cookies'
 import { getCookieParser } from '../../../../server/api-utils/get-cookie-parser'
 import type { Params } from '../../../../server/request/params'
 import { safePathToRegexp, safeCompile } from './route-match-utils'
@@ -93,8 +94,10 @@ export function matchHas(
         if ('cookies' in req) {
           value = req.cookies[hasItem.key]
         } else {
-          const cookies = getCookieParser(req.headers)()
-          value = cookies[hasItem.key]
+          // `cookie` trims whitespace and strips DQUOTEs, the parser behind
+          // `cookies()` does neither, so one header was read two ways: a
+          // compliant `Set-Cookie: auth="1"` matched here and failed the page.
+          value = parseCookie(req.headers.cookie ?? '').get(hasItem.key)
         }

         break
```
