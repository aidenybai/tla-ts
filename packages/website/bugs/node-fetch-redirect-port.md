# `node-fetch` forwards credentials across a redirect to another port

When following a redirect, `node-fetch` strips `Authorization` and `Cookie` only when the hostname is not the same or a subdomain, or when the protocol changes. Port is not part of the comparison, although a port is part of the web origin.

## The bug

The redirect path in `node-fetch` (`src/index.js:200`) deletes sensitive headers when the new URL is not a domain-or-subdomain match of the old one or changes protocol:

```js
if (!isDomainOrSubdomain(request.url, locationURL) || !isSameProtocol(request.url, locationURL)) {
  for (const name of ["authorization", "www-authenticate", "cookie", "cookie2"]) {
    requestOptions.headers.delete(name);
  }
}
```

`isDomainOrSubdomain` (`src/utils/is.js:68`) compares only `hostname`, and `isSameProtocol` (`src/utils/is.js:82`) compares only `protocol`. `https://example.com:444` and `https://example.com:8443` are different origins, but both helpers return true.

A service on one port redirecting to another port on the same hostname receives both headers:

```console
$ node audit/repro/node-fetch-redirect-port.mjs
status 200 target
target saw [{"cookie":"session=secret","authorization":"Bearer secret"}]
```

Measured with `node-fetch@3.3.2` on Node v26.15.1. Node's built-in `fetch` treats the port as part of the origin and strips both headers; any application using `node-fetch` behind a host running several services forwards its credentials to a less-trusted service on another port.

## The model

A redirect changes the port while keeping the hostname and scheme. The invariant: sensitive headers do not survive a cross-origin redirect.

```ts
let tested = false;
let origin = "";
let destination = "";
let forwardedCredentials = false;

export function follow(): void {
  if (tested) return;
  origin = "http://127.0.0.1:4001";
  destination = "http://127.0.0.1:4002";
  forwardedCredentials = true;
  tested = true;
}

export function credentialsStayOnOrigin(): boolean {
  return !tested || !forwardedCredentials || origin === destination;
}
```

## What TLA-ts found

```text
Error: Invariant credentialsStayOnOrigin is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ origin = ""
/\ destination = ""
/\ forwardedCredentials = FALSE

State 2: <follow()>
/\ tested = TRUE
/\ origin = "http://127.0.0.1:4001"
/\ destination = "http://127.0.0.1:4002"
/\ forwardedCredentials = TRUE
```

## The fix

Compare ports as well as hostname and protocol. Any change in port is a different origin and must drop the sensitive headers.

```diff
--- a/src/utils/is.js
+++ b/src/utils/is.js
@@ -82,2 +82,8 @@ export const isSameProtocol = (destination, original) => {
 	return orig === dest;
 };
+
+export const isSamePort = (destination, original) => {
+	const orig = new URL(original).port;
+	const dest = new URL(destination).port;
+	return orig === dest;
+};
--- a/src/index.js
+++ b/src/index.js
@@ -22,1 +22,1 @@
-import {isDomainOrSubdomain, isSameProtocol} from './utils/is.js';
+import {isDomainOrSubdomain, isSamePort, isSameProtocol} from './utils/is.js';
@@ -206,1 +206,1 @@
-						if (!isDomainOrSubdomain(request.url, locationURL) || !isSameProtocol(request.url, locationURL)) {
+						if (!isDomainOrSubdomain(request.url, locationURL) || !isSameProtocol(request.url, locationURL) || !isSamePort(request.url, locationURL)) {
```
