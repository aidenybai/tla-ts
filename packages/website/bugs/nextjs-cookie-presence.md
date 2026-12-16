# A present-but-empty cookie skipped a presence matcher on self-hosted Next

A matcher that gates on cookie _presence_ is skipped by `Cookie: auth=; auth=<session>` on a self-hosted `next start`: the matcher reads the first copy, `''` counts as absent, and the page still reads the session from the last copy. The same request on Vercel keeps the gate running, so the two runtimes disagree about the same header.

## The bug

Presence conditions (`has: [{ type: 'cookie', key: 'auth' }]`, no `value`) are the shape real apps use for this — polar.sh's `/`→`/start` redirect, tvseri.es's session refresh, litomi's proxy. `matchHas` resolves the value with `getCookieParser`, which keeps the **first** copy of a duplicated name, and then requires it to be truthy:

```ts
if (!hasItem.value && value) {
  params[getSafeParamName(key!)] = value;
  return true;
}
```

So `auth=; auth=<session>` is "no cookie" to the matcher, while `cookies()` (last copy) reports the session. Two runtimes, one config, one request:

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

Vercel counts an empty value as present; `next start` does not. The self-hosted answer is the fail-open one: the Proxy never runs, and whatever it enforced — auth, tenant header, session refresh, rate limit — does not happen, while the page renders content derived from the session.

A browser produces the empty first copy whenever a stale or sibling-domain cookie with the same name exists at a longer path (RFC 6265 orders by path length), or when an app clears a cookie by setting it to `''`; any client can just send both.

## The model

The gate decides whether the cookie is present; the page decides whether the session is usable. The invariant: content derived from the session is only rendered when the gate ran.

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

A present-but-empty value is still present. Treat it as such, which is also what the platform matcher already does:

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
