# Cookie domain matching in `cookiejar` ignores the label boundary

`cookiejar` decides whether a cookie's `Domain` covers a request host by checking that the cookie domain occurs at the end of the host string. It never requires a dot before it, so a cookie for `example.localhost` is sent to `badexample.localhost`.

## The bug

`Cookie.prototype.collidesWith` (`cookiejar/cookiejar.js:149`) compares the access host with the cookie domain. After the exact-match branch, the wildcard branch is:

```js
var wildcard = access_domain.indexOf(cookie_domain);
if (wildcard === -1 || wildcard !== access_domain.length - cookie_domain.length) {
  return false;
}
return true;
```

`indexOf` finds `example.localhost` at index 3 in `badexample.localhost`, and the length check in the same condition passes because the match ends at the end of the string. Both conditions accept the host even though its preceding character is `d`, not `.`.

With Superagent's agent (which stores cookies in this jar), a response from `a.example.localhost` sets `session=planted; Path=/; Domain=example.localhost`, and the agent then sends that cookie to `badexample.localhost`:

```console
$ node audit/repro/cookiejar-domain-boundary.mjs
fetch status 200
received [{"host":"badexample.localhost","cookie":"session=planted"}]
```

Measured with `superagent@10.4.2` and `cookiejar@2.1.4` on Node v26.15.1. `badexample.localhost` is not a subdomain of `example.localhost`, so cookies and session identifiers leak between unrelated hosts that happen to share a suffix.

## The model

A cookie scoped to `example.localhost` is matched against `badexample.localhost`. The invariant: a cookie is only sent to a host that domain-matches its `Domain` attribute.

```ts
let tested = false;
let accessHost = "";
let cookieDomain = "";
let sent = false;

export function request(): void {
  if (tested) return;
  accessHost = "badexample.localhost";
  cookieDomain = "example.localhost";
  sent = accessHost.endsWith(cookieDomain);
  tested = true;
}

export function cookieSentOnlyToDomainMatch(): boolean {
  return !tested || !sent || accessHost === cookieDomain || accessHost.endsWith(`.${cookieDomain}`);
}
```

## What TLA-ts found

```text
Error: Invariant cookieSentOnlyToDomainMatch is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ accessHost = ""
/\ cookieDomain = ""
/\ sent = FALSE

State 2: <request()>
/\ tested = TRUE
/\ accessHost = "badexample.localhost"
/\ cookieDomain = "example.localhost"
/\ sent = TRUE
```

## The fix

Require the label boundary. A host domain-matches a cookie domain only if it is equal or ends with `.` plus the cookie domain.

```diff
--- a/cookiejar.js
+++ b/cookiejar.js
@@ -165,8 +165,7 @@
             if (!this.explicit_domain) {
                 return false; // we already checked if the domains were exactly the same
             }
-            var wildcard = access_domain.indexOf(cookie_domain);
-            if (wildcard === -1 || wildcard !== access_domain.length - cookie_domain.length) {
+            if (!access_domain.endsWith('.' + cookie_domain)) {
                 return false;
             }
             return true;
```
