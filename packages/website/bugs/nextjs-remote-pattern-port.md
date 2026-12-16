# `port: '443'` in `remotePatterns` matches no URL in Next.js

A `remotePatterns` entry with `port: '443'` or `'80'` matches no URL, so Next.js refuses every image from that host. An entry with no `port` accepts every port.

## The bug

The port check compares the pattern's port with `url.port` as strings:

```js
if (pattern.port !== undefined) {
  if (pattern.port !== url.port) {
    return false;
  }
}
```

`url.port` is empty for a scheme's default port. The WHATWG URL parser removes the default port, so `new URL('https://cdn.example.com:443/a.png').port` is `""`. A pattern that states the default port can never match:

```text
pattern { protocol: 'https', hostname: 'cdn.example.com', port: '443' }
  https://cdn.example.com/a.png        -> false   (url.port = "")
  https://cdn.example.com:443/a.png    -> false   (url.port = "")
  https://cdn.example.com:8443/a.png   -> false   (url.port = "8443")

pattern { protocol: 'http', hostname: 'cdn.example.com', port: '80' }
  http://cdn.example.com/a.png         -> false
  http://cdn.example.com:80/a.png      -> false
```

Next.js refuses every image from that host with `"url" parameter is not allowed`, although the config reads correctly. This half of the bug fails closed.

The other half does the opposite. With `port` omitted, the code skips the check. The pattern then allows the host on every port and on both schemes:

```text
pattern { hostname: 'cdn.example.com' }
  https://cdn.example.com:8443/a.png   -> true
  https://cdn.example.com:6379/a.png   -> true
  http://cdn.example.com/a.png         -> true
```

`remotePatterns` is the boundary against server-side request forgery (SSRF) for `/_next/image`. Without a port in the pattern, a URL under that host can reach another service on a different port. If the pattern omits the protocol too, the request can use plaintext.

## The model

The pattern names a port. The URL that the allowlist is meant to admit should match it. `allowlistedOriginIsReachable` says an origin that the config names is reachable.

```ts
let tested = false;
let patternPort = "";
let urlPort = "";
let accepted = false;

export function match(port: "443" | "8443"): void {
  if (tested) return;
  patternPort = "443";
  // the URL parser drops a scheme's default port, so `url.port` is empty here
  urlPort = port === "443" ? "" : port;
  accepted = patternPort === urlPort;
  tested = true;
}

export function allowlistedOriginIsReachable(): boolean {
  return !tested || accepted;
}
```

## What TLA-ts found

```text
Error: Invariant allowlistedOriginIsReachable is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ patternPort = ""
/\ urlPort = ""
/\ accepted = FALSE

State 2: <match("443")>
/\ tested = TRUE
/\ patternPort = "443"
/\ urlPort = ""
/\ accepted = FALSE
```

## The fix

Compare normalized ports, so a pattern with an explicit default port matches the URL it names:

```diff
--- a/packages/next/src/shared/lib/match-remote-pattern.ts
+++ b/packages/next/src/shared/lib/match-remote-pattern.ts
@@ -12,7 +12,11 @@ export function matchRemotePattern(
     }
   }
   if (pattern.port !== undefined) {
-    if (pattern.port !== url.port) {
+    // `url.port` is empty for the scheme's default port, so compare against the
+    // normalized value or `port: '443'` would never match an https URL.
+    const defaultPort = url.protocol === 'https:' ? '443' : '80'
+    const urlPort = url.port === '' ? defaultPort : url.port
+    if (pattern.port !== urlPort) {
       return false
     }
   }
```
