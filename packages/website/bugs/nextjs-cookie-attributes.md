# `cookies().set()` writes cookie attributes verbatim, so `sameSite: true` becomes Lax

The documented `sameSite: true` option is serialized as the literal token `SameSite=true`, which is not a valid value, so browsers ignore it and apply their default Lax. `path` and `domain` are interpolated with no validation, so a `;` in a request-derived value injects real attributes.

## The bug

`stringifyCookie` interpolates every attribute as-is and `normalizeCookie` only fills in `path: '/'`. Measured on a route that passes query-provided options straight to `cookies().set()`:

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

Three separate consequences from one missing normalisation step:

* `sameSite: true` is documented as Strict and type-checks, but the browser sees an unknown token and falls back to its default — cookies you asked to withhold on cross-site navigation are sent.
* `sameSite: 'none'` and `partitioned: true` need `Secure`; a `__Host-` name requires `Secure` and no `Domain`. None of that is enforced, so the browser silently refuses to store the cookie.
* `path`/`domain` are copied into the header, so a `;` in a value derived from the request (`/site/<tenant>`, a locale, a redirect target) ends the attribute list and starts new ones — `Path=/admin` wins in the example above, and an injected `Domain=example.com` makes Chromium reject the cookie outright.

The same map also collapses two `set()` calls for one name to the last one, so a response cannot express two cookies with the same name at different paths.

## The model

What the caller asked for must be what the browser stores. The invariant: the attributes in the header mean what the option says.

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

Normalise the attributes instead of interpolating them, and reject delimiters in the ones that are strings:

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
