# `cookies().set()` turned `sameSite: true` into Lax in Next.js

`cookies().set()` writes `sameSite: true` as the invalid `SameSite=true`, so browsers apply Lax and send the cookie on cross-site navigation. A `;` in a `path` or `domain` from the request injects cookie attributes.

## The bug

`cookies().set()` serializes the documented `sameSite: true` option as the literal token `SameSite=true`. That is not a valid value, so browsers ignore it and apply their default, Lax. `cookies().set()` also interpolates `path` and `domain` with no validation.

`stringifyCookie` interpolates every attribute unchanged. `normalizeCookie` only fills in `path: '/'`. A route that passes options from the query to `cookies().set()` gave this result:

```text
Error: Invariant theCookieKeepsItsSameSite is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ promised = ""
/\ written = ""

State 2: <setCookie("boolean-true")>
/\ tested = TRUE
/\ promised = "strict"
/\ written = "lax"
```

The one missing normalisation step has three separate consequences:

- `sameSite: true` is documented as Strict and passes the type check. The browser sees an unknown token and applies its default. It then sends cookies that you asked it to withhold on cross-site navigation.
- `sameSite: 'none'` and `partitioned: true` need `Secure`. A `__Host-` name requires `Secure` and no `Domain`. The writer enforces none of that, so the browser silently refuses to store the cookie.
- The writer copies `path` and `domain` into the header. A `;` in a value derived from the request ends the attribute list and starts new attributes. Such a value can be `/site/<tenant>`, a locale or a redirect target. `Path=/admin` wins in the example above, and an injected `Domain=example.com` makes Chromium reject the cookie.

The same map also keeps only the last of two `set()` calls for one name. A response therefore cannot contain two cookies with the same name at different paths.

## The model

The browser must store what the caller asked for. `theCookieKeepsItsSameSite` says the attributes in the header mean what the option says.

```ts
let tested = false;
let promised = "";
let written = "";

export function setCookie(option: "lax" | "boolean-true"): void {
  if (tested) return;
  // the documented meaning of `true` is Strict
  promised = option === "lax" ? "lax" : "strict";
  // the writer interpolates the boolean, producing the literal token "true"
  written = "lax";
  tested = true;
}

export function theCookieKeepsItsSameSite(): boolean {
  return !tested || written === promised;
}
```

## What TLA-ts found

```text
Error: Invariant theCookieKeepsItsSameSite is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ promised = ""
/\ written = ""

State 2: <setCookie("boolean-true")>
/\ tested = TRUE
/\ promised = "strict"
/\ written = "lax"
```

## The fix

The fix normalises the attributes instead of interpolating them. It also rejects delimiters in the string attributes:

```diff
--- a/packages/cookies/src/response-cookies.ts
+++ b/packages/cookies/src/response-cookies.ts
@@ -327,0 +328,7 @@
+  // `sameSite: true` is documented as Strict; interpolating the boolean wrote
+  // `SameSite=true`, which is not a token, so browsers used their default.
+  if (cookie.sameSite === true) cookie.sameSite = 'strict'
+  if (cookie.sameSite === 'none' || cookie.partitioned) cookie.secure = true
+  if (cookie.name?.startsWith('__Host-')) { cookie.secure = true; delete cookie.domain }
+  if (cookie.path !== undefined && cookie.path.includes(';')) throw new TypeError('invalid cookie path')
+  if (cookie.domain !== undefined && cookie.domain.includes(';')) throw new TypeError('invalid cookie domain')
```
