# Next.js rewrites the app's `Set-Cookie` header, and a delete creates a cookie

If a response writes a `Set-Cookie` header and also calls `cookies().set()`, Next.js rewrites the header. A cookie delete becomes a session cookie, and the cookie's scope widens to the whole origin.

## The bug

Suppose one response writes a `Set-Cookie` header and also calls `cookies().set()`. The framework parses the header that the app wrote and writes it again. The second write loses information in three ways:

- It drops `Max-Age=0`, so a delete becomes a session cookie.
- It sets `Path` to `/`, so the cookie's scope widens to the whole origin.
- A legal cookie value that contains an invalid percent escape makes the response a 500.

`appendMutableCookies` reads the response headers through `ResponseCookies`, which parses each `set-cookie` with `parseSetCookie`. It then sets every parsed cookie again:

```js
const resCookies = new ResponseCookies(headers);
const returnedCookies = resCookies.getAll();
for (const cookie of modifiedCookieValues) resCookies.set(cookie);
for (const cookie of returnedCookies) resCookies.set(cookie);
```

`parseSetCookie` drops falsy attributes such as `Max-Age=0`, and `normalizeCookie` adds `path: '/'`. The measurement used a route that returns a raw `set-cookie` and optionally calls `cookies().set('mine', '1')`:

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

A real Chromium cookie jar confirms the result in the browser:

```text
raw="x=1; Max-Age=0"  mine=0  jar=no x cookie                          <- deleted, as asked
raw="x=1; Max-Age=0"  mine=1  jar={"value":"1","path":"/","expires":-1} <- undeleted session cookie
raw="x=abc"           mine=0  jar={"value":"abc","path":"/api"}         <- default path
raw="x=abc"           mine=1  jar={"value":"abc","path":"/"}            <- scope widened
```

The precondition is ordinary. An auth SDK or upstream proxy sets a cookie header while the app also writes a cookie through `next/headers`. Then a logout no longer logs the user out. The browser also sends a cookie scoped to `/api` on every path.

## The model

The `Set-Cookie` header that the app writes must mean the same thing in the response that the server sends. `theHeaderMeansWhatTheAppWrote` says the response does not change the header.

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

Do not parse and rewrite headers that the app already wrote. Append the framework's cookie only when the app did not set that name. That is the intended meaning of "the app takes precedence":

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
