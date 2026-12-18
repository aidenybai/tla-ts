# `cookies().set()` accepted any cookie name in Next.js

`cookies().set()` never validates the cookie name. A `;` in a name from the request makes the browser store a different cookie and lose the value.

## The bug

The `Set-Cookie` writer in Next.js never validates the name. `res.cookies.set('a; Path=/evil', 'v')` emits `a; Path=/evil=v; Path=/`. The semicolon in the name ends the pair and turns the rest into attributes.

`ResponseCookies.set` comes from the `@edge-runtime/cookies` 6.0.0 bundle pinned at `packages/next/package.json:168`. It passes `name` unchanged to the serializer:

```js
set(name, value, ...args) {
  ...
  this._headers.append('set-cookie', stringifyCookie({ name, value, ... }))
}
```

It does not check that the name is a token. It does not reject `;`, `=` or whitespace. A deployed app that names the cookie from the query string returns these headers:

```text
$ curl -D- "$U/sc?name=ok"                     -> set-cookie: ok=v; Path=/
$ curl -D- "$U/sc?name=a%3B%20Path%3D/evil"    -> set-cookie: a; Path=/evil=v; Path=/
$ curl -D- "$U/sc?name=a%20b"                  -> set-cookie: a b=v; Path=/
$ curl -D- "$U/sc?name=a%3Db"                  -> set-cookie: a=b=v; Path=/
```

The same call corrupts the header in three different ways:

- With `a; Path=/evil`, the name ends at `;`. The browser stores cookie `a` with the attributes `Path=/evil=v` and `Path=/`. The intended value `v` is gone.
- With `a b`, the header is invalid. A cookie name that contains a space is not a token (RFC 6265 §4.1.1).
- With `a=b`, the browser reads the name as `a` and the value as `b=v`.

Next.js also ships the `cookie` package, which fixed this shape in 0.7.0. The advisory for that fix is CVE-2024-47764. Before it, `serialize("userName=<script>…; Max-Age=2592000; a", value)` set the wrong cookie name. That fix never reached the writer that `cookies().set()` calls, and `cookie` is still pinned at 0.4.1 here.

The bug reaches any app that derives a cookie name from input instead of from a constant. The input can be:

- A locale
- A plan
- An experiment
- A cursor

Names from code are fine, which is why the bug is still there.

## The model

A cookie name must be a token. The writer must not emit a name that can end the pair. `nameStaysAToken` says that a name the writer emits contains no delimiter.

```ts
let tested = false;
let hasSemicolon = false;
let written = false;

export function setCookie(name: "plain" | "user-supplied"): void {
  if (tested) return;
  hasSemicolon = name === "user-supplied";
  written = true;
  tested = true;
}

export function nameStaysAToken(): boolean {
  return !tested || !written || !hasSemicolon;
}
```

## What TLA-ts found

```text
Error: Invariant nameStaysAToken is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ hasSemicolon = FALSE
/\ written = FALSE

State 2: <setCookie("user-supplied")>
/\ tested = TRUE
/\ hasSemicolon = TRUE
/\ written = TRUE
```

## The fix

The fix rejects a name that is not an RFC 6265 token before it serializes the cookie. A bad name then throws an error instead of silently rewriting the header:

```diff
--- a/packages/cookies/src/response-cookies.ts
+++ b/packages/cookies/src/response-cookies.ts
@@ -19,0 +20,4 @@
+    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) {
+      throw new TypeError(`invalid cookie name: ${JSON.stringify(name)}`)
+    }
+
```
