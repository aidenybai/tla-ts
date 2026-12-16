# The Next.js edge runtime fetch decoded 2000 gzip layers from one response

The `fetch` in the Next.js edge runtime puts no limit on `Content-Encoding` layers. One 52 KB response cost it 4 seconds and 154 MB.

## The bug

`packages/next/package.json:170` pins `@edge-runtime/primitives` 6.0.0, which vendors undici 6.21.0. The version string appears 188 times inside `next/dist/compiled/@edge-runtime/primitives/fetch.js`.

That fetch supports chained encodings per RFC 9110, such as `Content-Encoding: gzip, gzip, …`. Before 6.23.0 it does not limit the chain (CVE-2026-22036). It decodes every listed layer, so a tiny response can require gigabytes of inflate work.

The same pin is 20 security releases behind. OSV reports 21 advisories against undici 6.21.0, including:

- Set-Cookie percent-decoding that injects headers into a forwarded response (CVE-2026-9679, fixed 6.27.0)
- HTTP request/response smuggling (CVE-2026-1525, fixed 6.24.0)
- Several WebSocket DoS crashes

A local server returns 1 MiB of random bytes wrapped in 2000 gzip layers, with `Content-Encoding: gzip` repeated. Both clients read the same URL:

```text
wire=52610B  layers=2000  decoded=1048576B each

node fetch (undici 7.30.2)             12.1 ms   +1 MB rss   THREW fetch failed
next edge-runtime fetch (6.21.0)     4016.8 ms +154 MB rss   body=1048576B
```

Node's copy rejects the chain with `too many content-encodings in response: 2000, maximum allowed is 5`. The copy that Next ships decodes all 2000 layers. That took 334x the time and 150 MB of RSS for a 52 KB response. The fetch returns the same body again for pipelined encodings such as `gzip, br, gzip, …`.

The vulnerable bundle is the `fetch` that the edge runtime runs. Middleware or `proxy` that fetches a URL an attacker can influence pays this cost on an edge deployment. A self-hosted `next start` was observed to delegate to the host's patched fetch instead.

## The model

A response declares how many times the client must decode its body. The client should keep that work near the size of the response it agreed to read. `respond` sends a chain of 1 or 2000 layers. `workBoundedByTheResponse` says decoding must stay within a small multiple of the response.

```ts
let tested = false;
let layers = 0;
let decodeMegabytes = 0;

export function respond(chain: 1 | 2000): void {
  if (tested) return;
  layers = chain;
  // every layer decodes the full body again: 2000 x 1 MiB for a ~2 MiB response
  decodeMegabytes = chain;
  tested = true;
}

export function workBoundedByTheResponse(): boolean {
  return !tested || decodeMegabytes <= 8;
}
```

## What TLA-ts found

```text
Error: Invariant workBoundedByTheResponse is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ layers = 0
/\ decodeMegabytes = 0

State 2: <respond(2000)>
/\ tested = TRUE
/\ layers = 2000
/\ decodeMegabytes = 2000
```

## The fix

The fix moves the pinned edge runtime bundle to a release that vendors undici 6.23.0 or newer, which caps the encoding chain. Releases from 6.27.0 also include the Set-Cookie decoding fix.

```diff
--- a/packages/next/package.json
+++ b/packages/next/package.json
@@ -167,7 +167,7 @@
     "@capsizecss/metrics": "4.5.0",
     "@edge-runtime/cookies": "6.0.0",
     "@edge-runtime/ponyfill": "4.0.0",
-    "@edge-runtime/primitives": "6.0.0",
+    "@edge-runtime/primitives": "7.0.0",
     "@hapi/accept": "5.0.2",
     "@jest/transform": "29.5.0",
     "@jest/types": "29.5.0",
```
