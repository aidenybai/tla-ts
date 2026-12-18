# Node.js sends `Content-Length` and `Transfer-Encoding` in the same message

`node:http` writes both framing headers whenever an app sets both. RFC 9112 forbids a sender to do that, and `node:http`'s own parser rejects the pair, so a Node client and a Node server disagree about where the message ends.

## The bug

An app that forwards an upstream's headers and also sets a body length sets both headers:

```ts
response.writeHead(200, { "Content-Length": "5", "Transfer-Encoding": "chunked" });
response.end("hello");
```

`_storeHeader` (`lib/internal/http/outgoing.js`) chooses a framing only when the app set neither header (`if (!state.contLen && !state.te)`), and otherwise writes the header list verbatim, so both reach the wire with `Connection: keep-alive`:

```console
$ node audit/repro/node-framing.mjs
$ # a response whose app sets both headers, as node:http writes it
"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\nDate: Wed, 16 Dec 2026 09:08:32 GMT\r\nConnection: keep-alive\r\nKeep-Alive: timeout=5\r\n\r\n5\r\nhello\r\n0\r\n\r\n"
fetch: UND_ERR_RES_CONTENT_LENGTH_MISMATCH Response body length does not match content-length header
node:http client: HPE_INVALID_TRANSFER_ENCODING Parse Error: Transfer-Encoding can't be present with Content-Length
```

The reverse is the same defect: the request direction writes both, and a `node:http` server handed those exact bytes answers `400 Bad Request`.

```console
$ # a request whose app sets both headers, as node:http writes it
"POST /a HTTP/1.1\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\nHost: 127.0.0.1:41583\r\nConnection: close\r\n\r\n5\r\nhello\r\n0\r\n\r\n"
$ # node:http server handed those exact bytes
"HTTP/1.1 400 Bad Request\r\nConnection: close\r\n\r\n"
$ # a client that trusts Content-Length stops after 5 bytes, so the rest is the next message
"5\r\nhe"
```

Two framings, two boundaries. A reader that trusts `Content-Length` stops after five bytes, in the middle of the chunk payload, and leaves `llo\r\n0\r\n\r\n` to be read as the head of the next message. A reader that trusts `Transfer-Encoding` consumes all eleven bytes. The socket stays open, so both readings continue on the same connection, and the second response on it is the one that gets misframed:

```console
$ node audit/repro/node-desync.mjs
$ # two responses on one keep-alive connection, first one sets both headers
"HTTP/1.1 200 OK\r\nContent-Length: 5\r\nTransfer-Encoding: chunked\r\n...\r\n\r\n5\r\nhello\r\n0\r\n\r\nHTTP/1.1 200 OK\r\nContent-Length: 6\r\n...\r\n\r\nsecond"
$ # what a Content-Length: 5 reader accepts as response 1
"5\r\nhe"
$ # and what it then reads as the start of response 2
"llo\r\n0\r\n\r\nHTTP/1.1 200 O"
```

Real clients disagree on the pair, which is why the boundary matters:

| client                                 | framing it picks     | result                                |
| -------------------------------------- | -------------------- | ------------------------------------- |
| `curl` 8.5.0                           | chunked              | `hello`                               |
| Python 3.12 `http.client`              | chunked              | `hello`                               |
| Go `net/http`                          | chunked              | `hello`                               |
| Node `fetch` (undici)                  | rejects the response | `UND_ERR_RES_CONTENT_LENGTH_MISMATCH` |
| a reader that prefers `Content-Length` | 5 bytes              | `5\r\nhe`                             |

An intermediary that prefers `Content-Length` reframes the leftover bytes as a new message, which is request smuggling in the request direction and response splitting in the response direction. The RFC puts the reconciliation on the intermediary, so a proxy that does not reconcile the pair frames the message the wrong way. A hop from Node to Node does not get that far: it fails outright.

## Whose bytes they become

A proxy pools one connection to the app and serves every user from it, so the leftover bytes are read as the start of the **next user's** response. `audit/repro/node-cross-principal.mjs` builds the smallest version of that: an app whose first response declares a forwarded 9-byte `Content-Length` on a 25-byte body, and an intermediary that prefers `Content-Length` and keeps one upstream connection.

```console
$ node audit/repro/node-cross-principal.mjs
node v26.13.1, llhttp 9.4.4

$ # the app answers /a with Content-Length only
  upstream /a: the proxy read Content-Length: 24 and sent "ALICE-SESSION-TOKEN-4242"
  upstream /b: the proxy read Content-Length: 11 and sent "BOB-PROFILE"
  user A asks /a: HTTP/1.1 200 OK
    body "ALICE-SESSION-TOKEN-4242"
  user B asks /b: HTTP/1.1 200 OK
    body "BOB-PROFILE"
  verdict: B got its own body

$ # the app answers /a with Content-Length and Transfer-Encoding
  upstream /a: the proxy read Content-Length: 9 and sent "18\r\nALICE"
  upstream /b: the proxy expected a status line and read "-SESSION-TOKEN-4242\r\n0\r\n\r\n"
  user A asks /a: HTTP/1.1 200 OK
    body "18\r\nALICE"
  user B asks /b: HTTP/1.1 502 Bad Gateway
    body "-SESSION-TOKEN-4242\r\n0\r\n\r\n"
  verdict: B never saw its own body, and A's token reached B
```

The first run is the control: with one framing header, A and B both get their own body. The second is the bug. A's body arrives with the chunk header still on it (`18\r\nALICE`), and the 23 bytes A left behind — `-SESSION-TOKEN-4242` and the terminator — are read as the head of B's response. B's client gets `502` instead of its profile, and the error body contains A's token. One bug, three impacts, and the third party is a different user.

That is what the pair costs when an app writes its own headers: the app's own response is corrupted, and every later user on the pool either fails or reads the previous user's bytes. Measured on Node v26.13.1 (llhttp 9.4.4) with no flags; `undici` neither emits both headers nor accepts a response that has both, which is why a Node-only hop fails closed instead.

Next.js never emits the pair itself. A route handler that returns `new Response("hello", { headers: { "Content-Length": "5" } })` comes back as `Transfer-Encoding: chunked` with no `Content-Length`, so the trigger is a `node:http` app that writes its own headers, such as one forwarding an upstream's header object.

## The model

One message, two readers, two boundaries. The invariant: the next message must start at the same offset for every reader.

```ts
let sent = false;
let lengthSays = 0;
let encodingSays = 0;

export function send(
  contentLength: "present" | "absent",
  transferEncoding: "chunked" | "absent",
): void {
  if (sent) return;
  // the bytes node:http writes for a chunked "hello" are "5\r\nhello\r\n0\r\n\r\n" (11)
  lengthSays = contentLength === "present" ? 5 : transferEncoding === "chunked" ? 11 : 5;
  encodingSays = transferEncoding === "chunked" ? 11 : lengthSays;
  sent = true;
}

export function nextMessageStartsWhereEveryReaderAgrees(): boolean {
  return !sent || lengthSays === encodingSays;
}
```

## What TLA-ts found

```text
Error: Invariant nextMessageStartsWhereEveryReaderAgrees is violated.

State 1: <Initial predicate>
/\ sent = FALSE
/\ lengthSays = 0
/\ encodingSays = 0

State 2: <send("present","chunked")>
/\ sent = TRUE
/\ lengthSays = 5
/\ encodingSays = 11
```

## The fix

Reconcile the pair before writing it, keeping the chunked framing:

```diff
--- a/lib/internal/http/outgoing.js
+++ b/lib/internal/http/outgoing.js
@@ -679,5 +679,11 @@ function storeHeader(self, state, key, value, validate, lenient) {
   if (validate)
     validateHeaderValue(key, value, lenient);
+  // RFC 9112 6.1: a message with Transfer-Encoding must not also carry
+  // Content-Length. llhttp rejects the pair, so node:http writes bytes it
+  // cannot read back; the chunked framing wins.
+  if (key.toLowerCase() === 'content-length' && state.te) return;
+  if (key.toLowerCase() === 'transfer-encoding' && state.contLen)
+    state.header = state.header.replace(/^Content-Length:[^\r\n]*\r\n/im, '');
   state.header += key + ': ' + value + '\r\n';
   matchHeader(self, state, key, value);
 }
```

`Content-Length` and `Transfer-Encoding` are also a `MUST`-reject pair on the read side, which `node:http` already upholds (`HPE_INVALID_TRANSFER_ENCODING`). The writer never applied the same rule to itself.
