# A cookie named after an `Object.prototype` member reads as present in every request

`matchHas` looks a cookie up in the parsed cookie map with `cookies[key]`. That map is a plain object literal, so the lookup walks `Object.prototype`: a matcher keyed on `constructor` finds the `Object` function in every request, including one that carries no `Cookie` header at all. A value condition on the same name throws instead, which answers every request with a 500.

## The bug

A Proxy matcher can gate on a cookie:

```ts
export const config = {
  matcher: [{ source: "/admin/:path*", has: [{ type: "cookie", key: "constructor" }] }],
};
```

The condition is evaluated by `matchHas` (`shared/lib/router/utils/prepare-destination.ts`), which reads `req.cookies[hasItem.key]` or `getCookieParser(req.headers)()[hasItem.key]`. Both are plain object literals:

```console
$ node -e "const {parse}=require('next/dist/compiled/cookie'); const o=parse('constructor=1'); console.log(Object.keys(o), o.constructor)"
[] [Function: Object]
```

The parser keeps only names it considers unset (`undefined == obj[key]`), so an inherited name is skipped. The matcher then reads the inherited member off the prototype. A request with no cookie at all:

```console
$ curl -s http://127.0.0.1:3200/admin/auth
PAGE cookie.none. proxy.yes.          # matcher satisfied, page rendered (no Cookie header sent)
```

The same cookie also cannot be read, so a value condition never matches and `value.match` throws on the function:

```console
$ curl -s -o /dev/null -w '%{http_code}\n' http://127.0.0.1:3200/api/secret              # value: "1"
500
$ curl -s -o /dev/null -w '%{http_code}\n' -H 'Cookie: toString=1' http://127.0.0.1:3200/api/secret
500
```

Measured against `next@16.5.2` with `next build && next start`, and the same code is in `16.6.0-canary.21`. Every name on `Object.prototype` is affected, including `constructor`, `toString`, `valueOf` and `hasOwnProperty`.

## The model

The matcher asks the cookie map whether it has a name. The map answers from the prototype chain, so the answer does not depend on the request. The invariant: the Proxy runs only when the request carried the cookie.

```ts
let tested = false;
let carried = false;
let gateRan = false;

export function request(withCookie: boolean): void {
  if (tested) return;
  carried = withCookie;
  // `cookies[name]` walks the prototype chain, so a name on Object.prototype
  // reads as present
  gateRan = withCookie || "constructor" in {};
  tested = true;
}

export function gateOnlyWhenCarried(): boolean {
  return !gateRan || carried;
}
```

## What TLA-ts found

```text
Error: Invariant gateOnlyWhenCarried is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ carried = FALSE
/\ gateRan = FALSE

State 2: <request(FALSE)>
/\ tested = TRUE
/\ carried = FALSE
/\ gateRan = TRUE
```

## The fix

Treat only own properties as cookies, so a name the request did not send fails the condition instead of finding a function:

```diff
--- a/packages/next/src/shared/lib/router/utils/prepare-destination.ts
+++ b/packages/next/src/shared/lib/router/utils/prepare-destination.ts
@@ -1,9 +1,7 @@
       case 'cookie': {
+        // the parsed map is a plain object literal, so a lookup answers for
+        // Object.prototype names the request never sent
+        const cookies = 'cookies' in req ? req.cookies : getCookieParser(req.headers)()
+        value = Object.hasOwn(cookies, hasItem.key) ? cookies[hasItem.key] : undefined
-        if ('cookies' in req) {
-          value = req.cookies[hasItem.key]
-        } else {
-          const cookies = getCookieParser(req.headers)()
-          value = cookies[hasItem.key]
-        }
         break
       }
```

That makes the condition fail closed. Reading such a cookie at all needs the parser to keep it, which is `cookie`'s bug: `parse('__proto__=v')` returns `{}` in `0.7.2`, so every consumer of `cookie.parse` loses that name too.
