# An empty cookie skipped a presence matcher in self-hosted Next.js

On a self-hosted `next start`, `Cookie: auth=; auth=<session>` skips a matcher that checks only that a cookie is present. The Proxy does not run, and the page still reads the session.

## The bug

The matcher reads the first copy of the cookie, and `''` counts as absent. The page reads the session from the last copy. The same request on Vercel still runs the Proxy, so the two runtimes disagree about the same header.

A presence condition is `has: [{ type: 'cookie', key: 'auth' }]` with no `value`. Real apps use this shape:

- polar.sh's redirect from `/` to `/start`
- tvseri.es's session refresh
- litomi's proxy

`matchHas` resolves the value with `getCookieParser`, which keeps the **first** copy of a duplicated name. It then requires the value to be truthy:

```ts
if (!hasItem.value && value) {
  params[getSafeParamName(key!)] = value;
  return true;
}
```

The matcher therefore treats `auth=; auth=<session>` as no cookie. `cookies()` reads the last copy and reports the session. The two runtimes run one config and disagree on one request:

```text
self-hosted `next start`, matcher has:[{type:'cookie',key:'auth'}]
  Cookie: auth=1          x-proxy=ran    pageSeesAuth=1  proxyRan=true   SECRET-VISIBLE
  Cookie: auth=; auth=1   x-proxy=<gone> pageSeesAuth=1  proxyRan=false  SECRET-VISIBLE   <- gate skipped
  Cookie: auth=           x-proxy=<gone> pageSeesAuth="" proxyRan=false  DENIED

Vercel, same matcher
  Cookie: auth=1          x-proxy=ran    pageSeesAuth=1  proxyRan=true   SECRET-VISIBLE
  Cookie: auth=; auth=1   x-proxy=ran    pageSeesAuth=1  proxyRan=true   SECRET-VISIBLE
  Cookie: auth=           x-proxy=ran    pageSeesAuth="" proxyRan=true   DENIED
```

Vercel counts an empty value as present, and `next start` does not. The self-hosted answer fails open. The Proxy never runs, so whatever it enforced does not happen. That can be:

- Auth
- A tenant header
- A session refresh
- A rate limit

The page still renders content derived from the session.

A browser produces the empty first copy in two cases. The first is a stale or sibling-domain cookie with the same name at a longer path, because RFC 6265 orders by path length. The second is an app that clears a cookie by setting it to `''`. Any client can also send both copies.

## The model

The gate decides whether the cookie is present. The page decides whether the session is usable. `protectedContentOnlyAfterGate` says the page renders content derived from the session only when the gate ran.

```ts
let tested = false;
let gateRan = false;
let pageSees = false;

export function request(first: "empty" | "value", last: "empty" | "value"): void {
  if (tested) return;
  // next start treats "" as absent (`if (!hasItem.value && value)`), the page reads the last copy
  gateRan = first === "value";
  pageSees = last === "value";
  tested = true;
}

export function protectedContentOnlyAfterGate(): boolean {
  return !tested || !pageSees || gateRan;
}
```

## What TLA-ts found

```text
Error: Invariant protectedContentOnlyAfterGate is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ gateRan = FALSE
/\ pageSees = FALSE

State 2: <request("empty","value")>
/\ tested = TRUE
/\ gateRan = FALSE
/\ pageSees = TRUE
```

## The fix

A value that is present and empty is still present. The fix treats it as present, which the platform matcher already does:

```diff
--- a/packages/next/src/shared/lib/router/utils/prepare-destination.ts
+++ b/packages/next/src/shared/lib/router/utils/prepare-destination.ts
@@ -127,7 +127,10 @@ export function matchHas(
       }
     }

-    if (!hasItem.value && value) {
+    // A present-but-empty value is still present: the platform matcher and a
+    // handler reading `cookies()` both see the name, so `''` must satisfy a
+    // presence condition (and `missing` must not fire).
+    if (!hasItem.value && value !== undefined) {
       params[getSafeParamName(key!)] = value
       return true
     } else if (value) {
```
