# The Proxy matcher strips quotes from a cookie, `cookies()` does not

A compliant `Set-Cookie: auth="1"` is read as `1` by the matcher and as `"1"` by the handler, so the gate authorises a request the page then denies — and `auth =1` loses the cookie for the app entirely while the gate still matches.

## The bug

The matcher resolves a cookie through the `cookie` package, which trims surrounding whitespace and strips DQUOTEs; `cookies()` builds `RequestCookies` from the same header with `parseCookie`, which does neither:

```text
matcher parse auth="1"  -> {"auth":"1"}        app parseCookie -> [["auth","\"1\""]]
matcher parse auth =1   -> {"auth":"1"}        app parseCookie -> [["auth ","1"]]
```

RFC 6265 §4.1.1 allows `cookie-value = DQUOTE *cookie-octet DQUOTE` and browsers store and echo those quotes verbatim, so this needs no hand-crafted header — any non-JS upstream (an auth service, a proxy, a `Set-Cookie` written by a backend) produces it. Measured on a Proxy matcher `has: [{ type: 'cookie', key: 'auth', value: '1' }]` with a page that checks `cookies().get('auth')?.value === '1'`:

```text
Cookie: auth="1"   {"pageSeesAuth":"\"1\"","proxyRan":true,"tenant":"tenant-from-proxy","secret":"DENIED"}
Cookie: auth =1    {"pageSeesAuth":null,"proxyRan":true,"tenant":"tenant-from-proxy","secret":"DENIED"}
Cookie: auth=1     {"pageSeesAuth":"1","proxyRan":true,"tenant":"tenant-from-proxy","secret":"SECRET-VISIBLE"}
```

Two of three shapes have the gate and the controller reading different values from the same header — one authorises what the other rejects, the other loses the name entirely (`auth ` with a trailing space). A browser produces the quoted form with no help: `Set-Cookie: q="1"` from the app, then Chromium sends `Cookie: q="1"` back verbatim.

## The model

The gate and the page must read the same value out of one header. The invariant: the page authorises exactly what the gate authorised.

```ts
let tested = false;
let gate = "";
let page = "";

export function request(header: "auth=1" | "auth=\"1\""): void {
  if (tested) return;
  // the matcher strips the quotes, the parser behind cookies() keeps them
  gate = "1";
  page = header === "auth=\"1\"" ? "\"1\"" : "1";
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

Use the same parser on both sides, so one header has one meaning:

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
