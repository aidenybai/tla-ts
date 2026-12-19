# A duplicate `Domain` attribute let Superagent accept a cookie for another host

Superagent checks the `Domain` attribute of each `Set-Cookie` header before storing it, but stops at the first occurrence, while the cookie jar it hands the header to parses every occurrence and keeps the last. A header with two `Domain` attributes therefore passes the host check for one host and is stored for another.

## The bug

Superagent's node agent filters incoming cookies in `filterCookiesForHost` (`lib/node/agent.js:52`) so a server can only set cookies for itself. It splits the header on `;`, finds the first `Domain` attribute, checks it against the request host, and returns that decision immediately:

```js
for (const part of parts.slice(1)) {
  const index = part.indexOf("=");
  const name = (index === -1 ? part : part.slice(0, index)).trim().toLowerCase();
  if (name !== "domain") continue;
  const domain = (index === -1 ? "" : part.slice(index + 1))
    .trim()
    .replace(/^\./, "")
    .toLowerCase();
  if (!domain) return true;
  if (domain !== requestHost && !domain.includes(".")) return false;
  return domainMatches(requestHost, domain);
}
```

The surviving headers are then passed to `CookieJar.setCookies`, whose parser (`cookiejar/cookiejar.js:94`) loops over **all** attributes and overwrites `this.domain` on each `domain` token, so the last one wins.

A single response from `localhost` carrying `Set-Cookie: session=attacker-controlled; Path=/; Domain=localhost; Domain=127.0.0.1` therefore passes Superagent's check against `localhost`, is stored for `127.0.0.1`, and is sent on the agent's next request to `127.0.0.1`:

```console
$ node audit/repro/superagent-domain-cookie.mjs
first status 200
second status 200
Cookie received by 127.0.0.1: "session=attacker-controlled"
```

Measured with `superagent@10.4.2` and `cookiejar@2.1.4` on Node v26.15.1. On a shared host or a redirect chain an agent follows, a response from one origin can plant a cookie that the agent sends to another origin.

## The model

The model restates the observed result and does not run superagent. One `Set-Cookie` header is validated by its first `Domain` attribute and stored by its last. The invariant: a stored cookie keeps the host it was checked against.

```ts
let tested = false;
let requestHost = "";
let storedDomain = "";

export function set(): void {
  if (tested) return;
  requestHost = "localhost";
  storedDomain = "127.0.0.1";
  tested = true;
}

export function cookieStaysOnResponseHost(): boolean {
  return !tested || storedDomain === requestHost;
}
```

## What TLA-ts found

```text
Error: Invariant cookieStaysOnResponseHost is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ requestHost = ""
/\ storedDomain = ""

State 2: <set()>
/\ tested = TRUE
/\ requestHost = "localhost"
/\ storedDomain = "127.0.0.1"
```

## The fix

Do not return on the first `Domain` attribute. If the header repeats the attribute, every value has to pass the host check — or the last one, which the jar will keep, has to be the one checked.

```diff
--- a/lib/node/agent.js
+++ b/lib/node/agent.js
@@ -60,9 +60,9 @@ function filterCookiesForHost(cookies, requestHost) {
       const domain = (index === -1 ? '' : part.slice(index + 1)).trim().replace(/^\./, '').toLowerCase();
       // an empty Domain attribute means "host-only"; cookiejar treats it
       // the same way
-      if (!domain) return true;
+      if (!domain) continue;
       if (domain !== requestHost && !domain.includes('.')) return false;
-      return domainMatches(requestHost, domain);
+      if (!domainMatches(requestHost, domain)) return false;
     }
     return true;
   });
```
