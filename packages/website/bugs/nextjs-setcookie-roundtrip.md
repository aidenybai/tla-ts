# A response that sets a cookie re-serialises the app's own `Set-Cookie`, and a delete becomes a create

If one response writes a `Set-Cookie` header and also calls `cookies().set()`, the framework parses the header the app wrote and writes it back out. That round-trip is not lossless: `Max-Age=0` is dropped (so a delete becomes a session cookie), `Path` is filled in as `/` (so the cookie's scope widens to the whole origin), and a legal cookie value containing an invalid percent escape makes the response 500.

## The bug

`appendMutableCookies` reads the response headers through `ResponseCookies`, which parses each `set-cookie` with `parseSetCookie`, then re-`set`s every parsed cookie:

```js
const resCookies = new ResponseCookies(headers);
const returnedCookies = resCookies.getAll();
for (const cookie of modifiedCookieValues) resCookies.set(cookie);
for (const cookie of returnedCookies) resCookies.set(cookie);
```

`parseSetCookie` drops falsy attributes (`Max-Age=0`), and `normalizeCookie` fills in `path: '/'`. Measured on a route that returns a raw `set-cookie` and optionally calls `cookies().set('mine', '1')`:

```text
$ node -e "parseSetCookie('x=1; Max-Age=0')"
{"name":"x","value":"1"}                                  # Max-Age gone

$ node -e "parseSetCookie('x=50%')"
TypeError: undefined is not iterable                      # legal cookie-octet

?mine=0&raw=x=1; Max-Age=0   -> set-cookie: x=1; Max-Age=0            (control, untouched)
?mine=1&raw=x=1; Max-Age=0   -> set-cookie: x=1; Path=/; mine=1; Path=/   # delete lost, scope widened
?mine=0&raw=x=%FF            -> 200  set-cookie: x=%FF                (control)
?mine=1&raw=x=%FF            -> 500
```

A real Chromium cookie jar confirms the browser consequence:

```text
raw="x=1; Max-Age=0"  mine=0  jar=no x cookie                          <- deleted, as asked
raw="x=1; Max-Age=0"  mine=1  jar={"value":"1","path":"/","expires":-1} <- undeleted session cookie
raw="x=abc"           mine=0  jar={"value":"abc","path":"/api"}         <- default path
raw="x=abc"           mine=1  jar={"value":"abc","path":"/"}            <- scope widened
```

The precondition is ordinary: an auth SDK or upstream proxy sets a cookie header while the app also writes a cookie through `next/headers`. Then "log out" stops logging out, and a cookie scoped to `/api` starts being sent everywhere.

## The model

Whatever the app wrote into `Set-Cookie` must still mean the same thing on the wire. The invariant: the header survives the response.

```ts
let tested = false;
let maxAgeKept = false;
let pathKept = false;

export function respond(appWroteHeader: false | true, appAlsoSetCookie: false | true): void {
  if (tested) return;
  if (!appWroteHeader) {
    maxAgeKept = true;
    pathKept = true;
    tested = true;
    return;
  }
  // the framework parses the app's header and serialises it again
  maxAgeKept = !appAlsoSetCookie;
  pathKept = !appAlsoSetCookie;
  tested = true;
}

export function theHeaderMeansWhatTheAppWrote(): boolean {
  return !tested || (maxAgeKept && pathKept);
}
```

## What TLA-ts found

```text
Error: Invariant theHeaderMeansWhatTheAppWrote is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ maxAgeKept = FALSE
/\ pathKept = FALSE

State 2: <respond(TRUE,TRUE)>
/\ tested = TRUE
/\ maxAgeKept = FALSE
/\ pathKept = FALSE
```

## The fix

Do not parse and rewrite headers the app already produced. Append the framework's cookie only when the app did not set that name, which is what "the app takes precedence" was meant to mean:

```diff
--- a/packages/next/src/server/web/spec-extension/adapters/request-cookies.ts
+++ b/packages/next/src/server/web/spec-extension/adapters/request-cookies.ts
@@ -98,16 +98,16 @@ export function appendMutableCookies(
   // the modified cookies as fallbacks. `res` cookies
   // will still take precedence.
   const resCookies = new ResponseCookies(headers)
-  const returnedCookies = resCookies.getAll()
+  const returnedNames = new Set(resCookies.getAll().map((cookie) => cookie.name))

-  // Set the modified cookies as fallbacks.
+  // Append the modified cookies as fallbacks, and leave the headers the app
+  // already wrote untouched: parsing them and serialising them again drops
+  // `Max-Age=0` (a delete became a session cookie) and adds `Path=/` (the
+  // cookie's scope widened to the whole origin).
   for (const cookie of modifiedCookieValues) {
-    resCookies.set(cookie)
-  }
-
-  // Set the original cookies as the final values.
-  for (const cookie of returnedCookies) {
-    resCookies.set(cookie)
+    if (!returnedNames.has(cookie.name)) {
+      resCookies.set(cookie)
+    }
   }

   return true
```
