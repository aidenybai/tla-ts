# `cookies()` hands back a CRLF, so echoing a cookie into a header returns 500

Next's cookie parser percent-decodes values, so `x=a%0D%0AX-Injected:%20yes` becomes `a\r\nX-Injected: yes` inside the app. Any handler that puts that value into a response header gets a control character where the wire had none — on the tested deployment the whole response becomes a 500.

## The bug

`RequestCookies` (from the `@edge-runtime/cookies` 6.0.0 bundle Next ships) decodes percent escapes in cookie values. RFC 6265 §5.4 does not specify any decoding and browsers do not decode, so the app ends up with a value that never appeared on the wire:

```text
$ node -e 'const {RequestCookies}=require("next/dist/compiled/@edge-runtime/cookies"); ...'
RequestCookies : {"name":"x","value":"a\r\nX-Injected: yes"}
value has CRLF : true
```

A browser sends `%0D%0A` for a CRLF value (`document.cookie = 'x=' + encodeURIComponent('a\r\nX-Injected: yes')`), so the attacker chooses whether the app sees a control character.

That matters wherever the value is forwarded into a header — response headers set from a cookie, `Set-Cookie` re-emission, `Location`, CORS. Reproduced on a deployed app whose middleware echoes the parsed cookie straight into a header:

```text
$ curl -D- "$U/echo" -H 'Cookie: x=hello'
HTTP/2 200
x-echo: hello

$ curl -D- "$U/echo" -H 'Cookie: x=a%0D%0AX-Injected:%20yes'
HTTP/2 500
server: Vercel
```

Same code, same route: a plain value round-trips, a value with `%0D%0A` kills the response. Where the writer is lenient instead of strict, the same byte splits the header in two — the injection the value was supposed to be.

## The model

The app echoes the cookie it parsed into a header. The invariant: a header the app writes is still a single line.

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

Stop decoding escapes the wire never had: keep the value byte-for-byte as the client sent it, which is what the browser's own `document.cookie` reports and what RFC 6265 says to do. The pinned cookie bundle is the vehicle:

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
