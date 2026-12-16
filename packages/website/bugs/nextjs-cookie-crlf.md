# An echoed cookie with `%0D%0A` returned a 500 in Next.js

`cookies()` decodes `%0D%0A` in a cookie value into a real CRLF. On the tested deployment, a handler that copies that value into a response header returns a 500.

## The bug

The Next.js cookie parser decodes percent escapes in values, so `x=a%0D%0AX-Injected:%20yes` becomes `a\r\nX-Injected: yes` inside the app. Any handler that puts that value into a response header gets a control character that was not on the wire.

`RequestCookies` comes from the `@edge-runtime/cookies` 6.0.0 bundle that Next.js ships. It decodes percent escapes in cookie values. RFC 6265 §5.4 does not specify any decoding, and browsers do not decode. The app therefore gets a value that never appeared on the wire:

```text
$ node -e 'const {RequestCookies}=require("next/dist/compiled/@edge-runtime/cookies"); ...'
RequestCookies : {"name":"x","value":"a\r\nX-Injected: yes"}
value has CRLF : true
```

A browser sends `%0D%0A` for a CRLF value, for example after `document.cookie = 'x=' + encodeURIComponent('a\r\nX-Injected: yes')`. The attacker therefore chooses whether the app sees a control character.

That matters wherever the app forwards the value into a header:

- Response headers set from a cookie
- `Set-Cookie` re-emission
- `Location`
- CORS

A deployed app whose middleware copies the parsed cookie into a header reproduces the failure:

```text
$ curl -D- "$U/echo" -H 'Cookie: x=hello'
HTTP/2 200
x-echo: hello

$ curl -D- "$U/echo" -H 'Cookie: x=a%0D%0AX-Injected:%20yes'
HTTP/2 500
server: Vercel
```

Both requests run the same code on the same route. The plain value returns in the `x-echo` header, and the value with `%0D%0A` makes the whole response a 500. Where the header writer is lenient instead of strict, the same byte splits the header in two. That split is the injection the value was written to cause.

## The model

The app copies the cookie it parsed into a header. `headerStaysOnOneLine` says a header the app writes is still a single line.

```ts
let tested = false;
let controlChars = 0;
let headerWritten = false;

export function echo(cookie: "plain" | "escaped-crlf"): void {
  if (tested) return;
  controlChars = cookie === "escaped-crlf" ? 1 : 0;
  headerWritten = true;
  tested = true;
}

export function headerStaysOnOneLine(): boolean {
  return !tested || !headerWritten || controlChars === 0;
}
```

## What TLA-ts found

```text
Error: Invariant headerStaysOnOneLine is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ controlChars = 0
/\ headerWritten = FALSE

State 2: <echo("escaped-crlf")>
/\ tested = TRUE
/\ controlChars = 1
/\ headerWritten = TRUE
```

## The fix

The fix stops decoding escapes and keeps the value byte for byte as the client sent it. The browser's own `document.cookie` reports that value, and RFC 6265 says to keep it. The change is a new version of the pinned cookie bundle:

```diff
--- a/packages/next/package.json
+++ b/packages/next/package.json
@@ -165,7 +165,7 @@
     "@babel/types": "7.27.0",
     "@base-ui-components/react": "1.0.0-beta.2",
     "@capsizecss/metrics": "4.5.0",
-    "@edge-runtime/cookies": "6.0.0",
+    "@edge-runtime/cookies": "7.0.0",
     "@edge-runtime/ponyfill": "4.0.0",
     "@edge-runtime/primitives": "6.0.0",
     "@hapi/accept": "5.0.2",
```
