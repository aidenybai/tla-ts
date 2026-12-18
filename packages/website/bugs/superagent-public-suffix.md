# Superagent accepts a multi-label public suffix as a cookie `Domain`

Superagent's host check rejects a bare public suffix only when it contains no dot. A multi-label suffix such as `co.uk` has a dot, so a response from `victim.co.uk` can set a cookie with `Domain=co.uk`, and the agent then sends that cookie to any site under `co.uk`.

## The bug

`filterCookiesForHost` (`lib/node/agent.js:52`) tries to enforce that a server can only set cookies for itself. Its rule for public suffixes is:

```js
if (domain !== requestHost && !domain.includes(".")) return false;
return domainMatches(requestHost, domain);
```

`domainMatches("victim.co.uk", "co.uk")` is true (it ends with `.co.uk`), and `co.uk` includes a dot, so the check passes. There is no public suffix list lookup, so multi-label suffixes such as `co.uk`, `com.au` or `github.io` are accepted as cookie domains. The jar stores the cookie and `_attachCookies` sends it to every host its buggy suffix matcher accepts, including `attacker.co.uk`:

```console
$ node audit/repro/superagent-public-suffix.mjs
received [{"host":"attacker.co.uk","cookie":"session=planted"}]
```

Measured with `superagent@10.4.2` and `cookiejar@2.1.4` on Node v26.15.1. One site under a shared public suffix can plant a cookie that the agent presents to an unrelated site under the same suffix.

## The model

A cookie set with `Domain=co.uk` is sent to a different registrable domain. The invariant: such a cookie only returns to its originating site.

```ts
let tested = false;
let cookieDomain = "";
let requestHost = "";
let sent = false;

export function request(): void {
  if (tested) return;
  cookieDomain = "co.uk";
  requestHost = "attacker.co.uk";
  sent = requestHost.endsWith(`.${cookieDomain}`);
  tested = true;
}

export function cookieStaysOnOriginatingSite(): boolean {
  return !tested || !sent || requestHost === "victim.co.uk";
}
```

## What TLA-ts found

```text
Error: Invariant cookieStaysOnOriginatingSite is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ cookieDomain = ""
/\ requestHost = ""
/\ sent = FALSE

State 2: <request()>
/\ tested = TRUE
/\ cookieDomain = "co.uk"
/\ requestHost = "attacker.co.uk"
/\ sent = TRUE
```

## The fix

Reject an explicit `Domain` that is itself a public suffix, using a public suffix list.

```diff
--- a/package.json
+++ b/package.json
@@ -1,2 +1,3 @@
   "dependencies": {
     "cookiejar": "^2.1.4",
+    "tldts": "^6.0.0",
--- a/lib/node/agent.js
+++ b/lib/node/agent.js
@@ -1,1 +1,2 @@
+const { parse: parseDomain } = require('tldts');
 const net = require('node:net');
@@ -61,3 +62,4 @@ function filterCookiesForHost(cookies, requestHost) {
       if (!domain) return true;
       if (domain !== requestHost && !domain.includes('.')) return false;
+      if (domain !== requestHost && !parseDomain(domain, { allowPrivateDomains: true }).domain) return false;
       return domainMatches(requestHost, domain);
```
