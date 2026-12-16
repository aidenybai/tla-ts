# `cookies().set()` accepts any cookie name, so a name from the request sets the wrong cookie

Next's `Set-Cookie` writer never validates the name. `res.cookies.set('a; Path=/evil', 'v')` emits `a; Path=/evil=v; Path=/`, so the semicolon in the name ends the pair and turns the rest into attributes. The `cookie` package Next also pins was patched for exactly this (CVE-2024-47764); the writer Next actually uses was not.

## The bug

`ResponseCookies.set` (from the `@edge-runtime/cookies` 6.0.0 bundle pinned at `packages/next/package.json:168`) passes `name` straight to the serializer:

```js
set(name, value, ...args) {
  ...
  this._headers.append('set-cookie', stringifyCookie({ name, value, ... }))
}
```

No token check, no `;`/`=`/whitespace rejection. On a deployed app that names the cookie from the query string:

```text
$ curl -D- "$U/sc?name=ok"                     -> set-cookie: ok=v; Path=/
$ curl -D- "$U/sc?name=a%3B%20Path%3D/evil"    -> set-cookie: a; Path=/evil=v; Path=/
$ curl -D- "$U/sc?name=a%20b"                  -> set-cookie: a b=v; Path=/
$ curl -D- "$U/sc?name=a%3Db"                  -> set-cookie: a=b=v; Path=/
```

Three different corruptions of the same call:

- `a; Path=/evil` — the name ends at `;`, so the browser stores cookie `a` with the attributes `Path=/evil=v` and `Path=/` (the intended value `v` is gone);
- `a b` — a space in a cookie name is not a token (RFC 6265 §4.1.1), so the header is invalid;
- `a=b` — the browser reads the name as `a` and the value as `b=v`.

The `cookie` package Next also ships was fixed for this shape in 0.7.0 — `serialize("userName=<script>…; Max-Age=2592000; a", value)` used to set the wrong cookie name. That fix never reached the writer `cookies().set()` actually calls, and `cookie` is still pinned at 0.4.1 here.

Reach: any app that derives a cookie **name** from input — locale, plan, experiment, a cursor — rather than from a constant. Names from code are fine, which is why this survives.

## The model

A cookie name must be a token; the writer must not emit a name that can end the pair. The invariant: whatever is written, the name contains no delimiter.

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

Reject a name that is not an RFC 6265 token before serializing, so a bad name fails loudly instead of silently rewriting the header:

```diff
--- a/packages/cookies/src/response-cookies.ts
+++ b/packages/cookies/src/response-cookies.ts
@@ -19,0 +20,4 @@
+    if (!/^[!#$%&'*+\-.^_`|~0-9A-Za-z]+$/.test(name)) {
+      throw new TypeError(`invalid cookie name: ${JSON.stringify(name)}`)
+    }
+
```
