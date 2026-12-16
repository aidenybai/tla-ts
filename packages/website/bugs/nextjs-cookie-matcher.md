# A duplicated cookie skipped the Proxy matcher in Next.js

Next.js parses a duplicated cookie name twice with opposite rules — the matcher takes the first copy, `cookies()` takes the last — so one request can fail the gate that runs the Proxy and still render the value the gate was protecting.

## The bug

A Proxy matcher can gate on a cookie value:

```ts
export const config = {
  matcher: [{ source: "/guarded/:path*", has: [{ type: "cookie", key: "auth", value: "1" }] }],
};
```

The condition is evaluated by `matchHas` (`shared/lib/router/utils/prepare-destination.ts`), which parses cookies through `getCookieParser` → `compiled/cookie`. That parser keeps the **first** occurrence of a name (`if (undefined == t[v])`).

The page reads the same cookie through `cookies()`, which builds a `RequestCookies` from the headers and does `map.set(name, value)`, so it keeps the **last** occurrence.

One header, two answers:

```text
Cookie: auth=0; auth=1   matcher sees "0"  -> condition fails, Proxy does not run
                         page sees    "1"  -> renders the protected content
```

Reproduced on a deployed app (`next@16.6.0-canary.20`, `next start` and Vercel):

```text
Cookie: auth=1          -> 200  x-proxy=ran    secret=SECRET-VISIBLE
Cookie: auth=0; auth=1  -> 200  x-proxy=<gone> secret=SECRET-VISIBLE
Cookie: auth=1; auth=0  -> 200  x-proxy=ran    secret=DENIED
```

The missing `x-proxy` header is the Proxy not running; `SECRET-VISIBLE` is the value `cookies()` returned. A browser produces the duplicate whenever another host under the same registrable domain sets `Domain=.example.com; Path=/` (RFC 6265 orders the longest path first), and any non-browser client can just send both.

The same file already fixed this for repeated query keys (`repeatedValues: 'every-value'`, "_so that a duplicate can't skip the Proxy for a handler that reads a different value_"). The cookie branch kept the single-value path, and the native Go proxy already refuses the request outright: it compiles a repeat check from `getCookieConditionDuplicatePattern` and throws `InvalidGoProxyRequestError` when a condition's cookie appears twice (`dist/server/lib/native-proxy-matcher.js:47`, `:88`). The JavaScript matcher (`dist/shared/lib/router/utils/prepare-destination.js:69`) has no such check.

## What a skipped Proxy is worth

The Proxy is where a request's identity gets written down, so a request that skips it falls back to whatever the client sent. This app sets the tenant header from the cookie the matcher validated:

```ts
export function proxy(request: NextRequest) {
  const headers = new Headers(request.headers);
  headers.set("x-tenant", request.cookies.get("tenant")?.value ?? "unset");
  return NextResponse.next({ request: { headers } });
}
export const config = {
  matcher: [
    { source: "/tenant", has: [{ type: "cookie", key: "tenant", value: "acme" }] },
    { source: "/api/orders", has: [{ type: "cookie", key: "tenant", value: "acme" }] },
  ],
};
```

A page that reads `x-tenant` gets the validated value when the gate runs and the client's own header when it does not. On `next@16.5.2` and on `next@16.6.0-canary.21`, under `next start`, `audit/repro/tenant-escalation.sh` prints:

```console
$ ./audit/repro/tenant-escalation.sh 3210
Cookie: tenant=acme                x-tenant: victim  -> <main>tenant.[acme].</main>
Cookie: tenant=evil; tenant=acme   x-tenant: victim  -> <main>tenant.[victim].</main>
Cookie: tenant=acme; tenant=evil   x-tenant: victim  -> <main>tenant.[evil].</main>
Cookie: tenant=evil; tenant=acme   x-tenant: <none>  -> <main>tenant.[headers-from-client].</main>
# write as the client, landed in the victim tenant because the gate skipped
{"tenant":"victim","list":["forged-for-victim"]}
# the victim reads its list and finds that row
{"tenant":"victim","list":["forged-for-victim"]}
```

The first row is the gate doing its job. The second is the order a browser sends whenever a cookie with `Path=/tenant` shares the name with one on `Path=/` (RFC 6265 sorts the longer path first): the matcher sees `evil`, the Proxy never runs, and the client's `x-tenant: victim` is believed. The third needs no skipped Proxy: `request.cookies.get` reads the last copy, so the Proxy validates `acme` and then writes `evil` into the header. The last two rows are the write: the attacker never held a `victim` session, and the victim's next read returns the attacker's order. Both requests answer `200` and nothing logs the difference.

## The model

Two copies of one cookie name, one parsed first and one parsed last. The request is served when the page sees `"1"`, and the invariant says that must only happen after the gate saw `"1"` too.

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

Do not pick a winner when a name is duplicated: a repeated cookie makes the two readers untrustworthy, so the condition fails closed.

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
