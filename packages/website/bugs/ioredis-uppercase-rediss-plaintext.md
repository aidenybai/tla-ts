# ioredis accepts an uppercase `REDISS://` URL but connects without TLS

ioredis parses `redis://` and `rediss://` URLs case-insensitively, but its TLS flag check is case-sensitive. A URL such as `REDISS://alice:s3cret@host:6379` therefore parses the host and credentials and connects over plain TCP, sending `AUTH` and all traffic unencrypted.

## The bug

The installed `ioredis@6.2.0` code in `built/Redis.js:1129-1132` enables TLS with a lowercase-only check:

```js
(0, lodash_1.defaults)(options, (0, utils_1.parseURL)(arg));
if (arg.startsWith("rediss://")) {
  isTls = true;
}
```

`parseURL()` in `built/utils/index.js:253` accepts the scheme case-insensitively, as URL schemes are case-insensitive under RFC 3986:

```js
const hasProtocol = /^rediss?:\/\//i.test(rawUrl);
```

The host, port, database and credentials are parsed from `REDISS://`, but `isTls` stays false because `startsWith("rediss://")` fails on the uppercase scheme. The connection then opens plain TCP.

Against a fresh `redis:7.0.7` server with `alice` configured as a password-protected ACL user, the uppercase scheme connected as `alice` with `tls=undefined`, while the lowercase control attempted TLS (`tls=true`) and timed out against the plaintext-only listener:

```console
$ REDIS_PORT=32769 node audit/repro/ioredis-uppercase-rediss-plaintext.mjs
ioredis=6.2.0 redisEndpoint=127.0.0.1:32769
REDISS: connected=true tls=undefined ping=PONG whoami=alice get=REDISS
rediss: connected=false tls=true error=ETIMEDOUT:connect ETIMEDOUT
```

An on-path attacker on the plaintext connection can read the Redis password and commands, and alter replies. Upstream fixed this in commit `00b6255ef1a4e247223c8de9f544283a142f895f` (PR #2360, merged 2026-12-16), which is on `main` but not in the latest npm release `6.2.0` (published 2026-12-14). OSV returns `{}` for `ioredis@6.2.0`.

CVSS 3.1 is **7.4** (`AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N`) for an uppercase or mixed-case scheme plus an on-path attacker or plaintext endpoint. If an attacker can influence the URL or the endpoint accepts plaintext, `AC:L` gives **9.1**. Applications should not be configured with a TLS scheme in uppercase, but RFC 3986 makes the scheme valid and the parser accepts it.

## The model

An uppercase secure Redis URL parses as a secure scheme while the separate TLS check misses it and credentials go out on a plain connection. The invariant: a parsed `rediss://` URL sets TLS before sending credentials.

```ts
let tested = false;
let scheme = "";
let parsedTlsScheme = false;
let tlsEnabled = false;
let authSent = false;

export function connect(): void {
  if (tested) return;
  scheme = "REDISS://";
  parsedTlsScheme = scheme.toLowerCase().startsWith("rediss://");
  tlsEnabled = scheme.startsWith("rediss://");
  authSent = parsedTlsScheme;
  tested = true;
}

export function tlsUsedForSecureScheme(): boolean {
  return !tested || !parsedTlsScheme || !authSent || tlsEnabled;
}
```

## What TLA-ts found

```text
Error: Invariant tlsUsedForSecureScheme is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ scheme = ""
/\ parsedTlsScheme = FALSE
/\ tlsEnabled = FALSE
/\ authSent = FALSE

State 2: <connect()>
/\ tested = TRUE
/\ scheme = "REDISS://"
/\ parsedTlsScheme = TRUE
/\ tlsEnabled = FALSE
/\ authSent = TRUE
```

## The fix

Check the scheme the same way `parseURL()` does.

```diff
--- a/lib/Redis.ts
+++ b/lib/Redis.ts
@@ -1462,7 +1462,8 @@ class Redis<ReplyMapping extends ReplyMappingMode = "legacy">
         defaults(options, arg);
       } else if (typeof arg === "string") {
         defaults(options, parseURL(arg));
-        if (arg.startsWith("rediss://")) {
+        // URL schemes are case-insensitive, as parseURL() treats them.
+        if (/^rediss:\/\//i.test(arg)) {
           isTls = true;
         }
       } else if (typeof arg === "number") {
```
