# `url-parse` leaves percent-encoded and shorthand IPv4 hosts uncanonicalized

`url-parse` extracts `hostname` from the raw authority and only lowercases it, so the hostname it reports is not the host Node actually connects to. A host-based SSRF guard reading `new Url(url).hostname` sees a non-loopback name while Node's HTTP client resolves the same URL to `127.0.0.1`.

## The bug

`url-parse` (`index.js:298`) parses the authority string directly and sets `url.hostname` to the lowercased host text. It never runs the host through the WHATWG IPv4 parser, percent-decodes it, or normalizes shorthand, octal, hex or decimal IPv4 forms. When the port is not explicit, `index.js:373` copies the raw `hostname` into `host`.

That leaves a gap with Node's client, which uses the WHATWG parser. `http.get` canonicalizes percent-encoded and shorthand hosts before connecting:

```console
$ node audit/repro/url-parse-host.mjs
url-parse hostname: %31%32%37%2e%30%2e%30%2e%31
WHATWG hostname:   127.0.0.1
guard says loopback (url-parse): false
guard says loopback (WHATWG):   true
node http connected to: hit 127.0.0.1
```

The same gap exists for `http://127.1/`, `http://0x7f000001/`, `http://0177.0.0.1/`, `http://2130706433/` and `http://%31%32%37.0.0.1/`: `url-parse` reports the raw spelling while WHATWG `URL` reports `127.0.0.1`. Measured with `url-parse@1.5.10` on Node v26.15.1.

Any SSRF filter that denies loopback or private addresses by comparing `url-parse`'s `hostname` against a pattern accepts these URLs, while the request goes to the loopback address.

## The model

The guard asks `url-parse` for the hostname and the client uses WHATWG. The invariant: when the guard allows a host, the client connects to the host the guard inspected.

```ts
let tested = false;
let guardHost = "";
let connectedTo = "";

export function request(): void {
  if (tested) return;
  guardHost = "%31%32%37%2e%30%2e%30%2e%31";
  connectedTo = "127.0.0.1";
  tested = true;
}

export function guardSeesConnectedHost(): boolean {
  return !tested || guardHost === connectedTo;
}
```

## What TLA-ts found

```text
Error: Invariant guardSeesConnectedHost is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ guardHost = ""
/\ connectedTo = ""

State 2: <request()>
/\ tested = TRUE
/\ guardHost = "%31%32%37%2e%30%2e%30%2e%31"
/\ connectedTo = "127.0.0.1"
```

## The fix

Canonicalize the authority for special schemes through the WHATWG parser before exposing `hostname` and `host`.

```diff
--- a/index.js
+++ b/index.js
@@ -370,3 +370,14 @@ function Url(address, location, parser) {
+  if (isSpecial(url.protocol)) {
+    try {
+      const canonical = new URL(`${url.protocol}//${url.host}`);
+      url.hostname = canonical.hostname;
+      url.host = canonical.host;
+      url.port = canonical.port;
+    } catch (error) {
+      // leave the parsed value as-is when WHATWG parsing fails
+    }
+  }
+
   //
   // We should not add port numbers if they are already the default port number
   // for a given protocol. As the host also contains the port number we're going
```
