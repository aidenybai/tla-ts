# A duplicated cookie skipped the Proxy matcher in Next.js

For a duplicated cookie name, the Proxy matcher reads the first copy and `cookies()` reads the last. A request with `Cookie: auth=0; auth=1` skips the Proxy and still renders the protected content.

## The bug

Next.js parses a duplicated cookie name twice with opposite rules. One request can fail the condition that runs the Proxy and still render the value the Proxy protects.

A Proxy matcher can require a cookie value:

```ts
export const config = {
  matcher: [{ source: "/guarded/:path*", has: [{ type: "cookie", key: "auth", value: "1" }] }],
};
```

`matchHas` (`shared/lib/router/utils/prepare-destination.ts`) evaluates the condition. It parses cookies through `getCookieParser`, which calls `compiled/cookie`. That parser keeps the **first** occurrence of a name (`if (undefined == t[v])`).

The page reads the same cookie through `cookies()`. `cookies()` builds a `RequestCookies` from the headers and calls `map.set(name, value)`, so it keeps the **last** occurrence.

One header gives two answers:

```text
Cookie: auth=0; auth=1   matcher sees "0"  -> condition fails, Proxy does not run
                         page sees    "1"  -> renders the protected content
```

A deployed app on `next@16.6.0-canary.20` reproduces this with both `next start` and Vercel:

```text
Cookie: auth=1          -> 200  x-proxy=ran    secret=SECRET-VISIBLE
Cookie: auth=0; auth=1  -> 200  x-proxy=<gone> secret=SECRET-VISIBLE
Cookie: auth=1; auth=0  -> 200  x-proxy=ran    secret=DENIED
```

The missing `x-proxy` header shows that the Proxy did not run. `SECRET-VISIBLE` is the value `cookies()` returned.

A browser produces the duplicate whenever another host under the same registrable domain sets `Domain=.example.com; Path=/`. RFC 6265 orders the longest path first. Any client that is not a browser can send both copies.

The same file already fixed this for repeated query keys with `repeatedValues: 'every-value'`. It gives the reason: "so that a duplicate can't skip the Proxy for a handler that reads a different value". The cookie branch kept the path that reads a single value.

## The model

The model sends two copies of one cookie name. The gate reads the first copy and the page reads the last. The page renders when it sees `"1"`. `protectedContentOnlyAfterGate` says that must happen only after the gate also saw `"1"`.

```ts
let tested = false;
let gateRan = false;
let rendered = false;

export function request(first: "0" | "1", last: "0" | "1"): void {
  if (tested) return;
  gateRan = first === "1";
  rendered = last === "1";
  tested = true;
}

export function protectedContentOnlyAfterGate(): boolean {
  return !tested || !rendered || gateRan;
}
```

## What TLA-ts found

```text
Error: Invariant protectedContentOnlyAfterGate is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ gateRan = FALSE
/\ rendered = FALSE

State 2: <request("0","1")>
/\ tested = TRUE
/\ gateRan = FALSE
/\ rendered = TRUE
```

## The fix

The fix does not choose a copy when a name is duplicated. A repeated cookie makes the two readers untrustworthy, so the condition fails closed.

```diff
--- a/packages/next/src/shared/lib/router/utils/prepare-destination.ts
+++ b/packages/next/src/shared/lib/router/utils/prepare-destination.ts
@@ -90,7 +90,15 @@ export function matchHas(
         break
       }
       case 'cookie': {
-        if ('cookies' in req) {
+        // `cookie.parse` keeps the first occurrence of a duplicated name and
+        // `cookies()` keeps the last, so a duplicate can make this matcher and
+        // the handler disagree about the same request. Do not pick a winner.
+        const duplicates = (req.headers.cookie ?? '')
+          .split(';')
+          .filter((part) => part.trim().startsWith(`${hasItem.key}=`)).length
+        if (duplicates > 1) {
+          value = undefined
+        } else if ('cookies' in req) {
           value = req.cookies[hasItem.key]
         } else {
           const cookies = getCookieParser(req.headers)()
```
