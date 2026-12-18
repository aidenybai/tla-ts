# node-redis RESP3 connects as `default` when only a username is configured

`redis@6.4.0` and `@redis/client@6.4.0` default to RESP3. In the RESP3 handshake, the client includes `AUTH` in `HELLO` only when a password is present, so configuring only a username (for example `redis://bob@host` or `username: "bob"`) skips authentication entirely and connects as the Redis `default` user with no warning.

## The bug

The RESP3 branch in `packages/client/lib/client/index.ts:984-1005` gates the `HELLO` `AUTH` field on `credentials.password`:

```ts
if (cp && cp.type === "async-credentials-provider") {
  const credentials = await cp.credentials();
  if (credentials.password) {
    hello.AUTH = {
      username: credentials.username ?? "default",
      password: credentials.password,
    };
  }
}
```

The RESP2 branch below it checks `credentials.username || credentials.password` and sends `AUTH` with an empty password, which authenticates a username-only `nopass` ACL user. RESP3 sends only `HELLO 3` with no `AUTH`, so Redis leaves the connection as `default`. Installed `@redis/client@6.4.0` has the same check in `dist/lib/client/index.js:565,580`.

Against a fresh `redis:7.0.7` server with the ACL configuration `default on nopass ~* +@all` and `bob on nopass ~allowed:* +get +set +acl|whoami`, the same client options authenticate correctly under RESP2 and run as `default` under RESP3:

```console
$ REDIS_PORT=32769 node audit/repro/node-redis-resp3-username-auth-bypass.mjs
redis=6.4.0 redisEndpoint=127.0.0.1:32769 configuredUsername=bob configuredPassword=none bobAllows=allowed:* only
RESP=2: connected=true whoami=bob allowedKey=setOK forbiddenKey=error=NOPERM this user has no permissions to access one of the keys used as arguments
RESP=3: connected=true whoami=default allowedKey=setOK forbiddenKey=set=OK
```

Under RESP2, `bob` is refused writes outside `allowed:*`; under RESP3, the client configured as `bob` writes `forbidden:key` as `default`. If `default` is enabled with broad privileges while an application intended to use a restricted username-only `nopass` user, the application silently gets `default` privileges. If `default` is disabled, commands fail with `NOAUTH`.

Upstream fixed both the async and streaming credential providers in commit `82297f3225cfa67bc56514de4c441d82afc5dfe3` (PR #3739, merged 2026-12-15), which is on `main` but not in the latest npm release `redis@6.4.0` (published 2026-11-23). OSV returns `{}` for `redis@6.4.0`.

CVSS 3.1 is **7.4** (`AV:N/AC:H/PR:N/UI:N/S:U/C:H/I:H/A:N`) when an application configures a username-only `nopass` ACL user while `default` remains enabled with broader permissions. It requires that ACL setup and an application path that exposes Redis operations; a library-only client with no attacker-reachable operations is lower impact. With `AC:L` and an exposed Redis-backed path, the score is **9.8**.

## The model

A RESP3 connection is configured with a username but no password. The client skips `AUTH` and is bound to `default` instead of the configured user. The invariant: after connecting, the active Redis user matches the configured username.

```ts
let tested = false;
let respVersion = 0;
let configuredUser = "";
let passwordPresent = false;
let authSent = false;
let connectedUser = "";
let sentForbiddenKey = false;

export function connect(): void {
  if (tested) return;
  respVersion = 3;
  configuredUser = "bob";
  passwordPresent = false;
  authSent = passwordPresent;
  connectedUser = authSent ? configuredUser : "default";
  sentForbiddenKey = connectedUser === "default";
  tested = true;
}

export function connectsAsConfiguredUser(): boolean {
  return !tested || connectedUser === configuredUser;
}
```

## What TLA-ts found

```text
Error: Invariant connectsAsConfiguredUser is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ respVersion = 0
/\ configuredUser = ""
/\ passwordPresent = FALSE
/\ authSent = FALSE
/\ connectedUser = ""
/\ sentForbiddenKey = FALSE

State 2: <connect()>
/\ tested = TRUE
/\ respVersion = 3
/\ configuredUser = "bob"
/\ passwordPresent = FALSE
/\ authSent = FALSE
/\ connectedUser = "default"
/\ sentForbiddenKey = TRUE
```

## The fix

Include `AUTH` in the RESP3 `HELLO` command whenever a username or password is configured, matching the RESP2 branch.

```diff
--- a/packages/client/lib/client/index.ts
+++ b/packages/client/lib/client/index.ts
@@ -984,10 +984,10 @@ export default class RedisClient<

       if (cp && cp.type === 'async-credentials-provider') {
         const credentials = await cp.credentials();
-        if (credentials.password) {
+        if (credentials.username || credentials.password) {
           hello.AUTH = {
             username: credentials.username ?? 'default',
-            password: credentials.password
+            password: credentials.password ?? ''
           };
         }
       }
@@ -997,10 +997,10 @@ export default class RedisClient<
           await this.#subscribeForStreamingCredentials(cp);
           this.#replaceCredentialsSubscription(disposable);

-        if (credentials.password) {
+        if (credentials.username || credentials.password) {
           hello.AUTH = {
             username: credentials.username ?? 'default',
-            password: credentials.password
+            password: credentials.password ?? ''
           };
         }
       }
```
