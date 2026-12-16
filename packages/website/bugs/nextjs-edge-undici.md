# Next's edge runtime fetch decoded 2000 gzip layers from one response

Next ships undici 6.21.0 inside its edge runtime, where the number of `Content-Encoding` layers in a response is unlimited: a 52 KB response made the fetch Next ships spend 4 seconds and 154 MB, while Node's patched undici refuses the same response at five layers.

## The bug

`packages/next/package.json:170` pins `@edge-runtime/primitives` 6.0.0, which vendors undici **6.21.0** — the version string appears 188 times inside `next/dist/compiled/@edge-runtime/primitives/fetch.js`. That fetch supports chained encodings per RFC 9110 (`Content-Encoding: gzip, gzip, …`) and, before 6.23.0, does not bound the chain (CVE-2026-22036): every listed layer is decoded, so a tiny response can demand gigabytes of inflate work.

The same pin is 20 security releases behind. OSV reports 21 advisories against undici 6.21.0, including Set-Cookie percent-decoding that injects headers into a forwarded response (CVE-2026-9679, fixed 6.27.0), HTTP request/response smuggling (CVE-2026-1525, fixed 6.24.0), and several WebSocket DoS crashes.

A local server returns 1 MiB of random bytes wrapped in 2000 gzip layers (`Content-Encoding: gzip` repeated). Both clients read the same URL:

```text
wire=52610B  layers=2000  decoded=1048576B each

node fetch (undici 7.30.2)             12.1 ms   +1 MB rss   THREW fetch failed
next edge-runtime fetch (6.21.0)     4016.8 ms +154 MB rss   body=1048576B
```

Node's copy rejects the chain (`too many content-encodings in response: 2000, maximum allowed is 5`); the copy Next ships decodes all 2000. 334x the time and 150 MB of RSS from a 52 KB response, and the same body again for pipelined encodings such as `gzip, br, gzip, …`.

Reachability: the vulnerable bundle is the `fetch` the **edge runtime** runs, so middleware/`proxy` that fetches an attacker-influenced URL on an edge deployment pays the cost; a self-hosted `next start` was observed delegating to the host's (patched) fetch instead.

## The model

A response declares how many times its body must be decoded, and the client is supposed to keep the work near the size of what it agreed to read. The invariant: decoding stays bounded by a small multiple of the response.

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

Move the pinned edge-runtime bundle onto a release that vendors undici 6.23.0 or newer, which caps the encoding chain (6.27.0+ also picks up the Set-Cookie decoding fix).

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
