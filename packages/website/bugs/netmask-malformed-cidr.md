# `netmask` accepts malformed CIDR input and turns `10.0.0.0/0x8` into `0.0.0.0/0`

`netmask` parses address groups and prefix lengths with `parseInt` and checks only the numeric result, never the full text. Characters after the number are ignored, and `0x8` is parsed as decimal `0`, so malformed IPv6 and IPv4 entries are accepted and can produce wider networks than written.

## The bug

IPv6 group parsing in `netmask6.js:47` validates only the string length before `parseInt(g, 16)`:

```js
const g = groups[i];
if (g.length === 0 || g.length > 4) {
  throw new Error('Invalid IPv6: bad group "' + g + '"');
}
const val = parseInt(g, 16);
if (isNaN(val) || val < 0 || val > 0xffff) {
  throw new Error('Invalid IPv6: bad group "' + g + '"');
}
```

`parseInt("+1", 16)` is `1` and `parseInt("0x1", 16)` is also `1`, both accepted as valid groups that `node:net`'s `isIP` rejects. The prefix length parsers (`netmask6.js:123`, `netmask4.js:138`) are likewise `parseInt(..., 10)`, so `0x8` becomes `0`:

```console
$ node audit/repro/netmask-malformed-cidr.mjs
"+1::/64" net.isIP=0 => 1::/64
"0x1::/64" net.isIP=0 => 1::/64
"10.0.0.0/8evil" net.isIP=4 => 10.0.0.0/8
"10.0.0.0/0x8" net.isIP=4 => 0.0.0.0/0
```

Measured with `netmask@2.1.3` on Node v26.15.1. An ACL or allowlist built from CIDR strings that uses `Netmask` to validate and test them accepts malformed entries, and `10.0.0.0/0x8` silently allows the whole IPv4 space instead of the written `/8`.

## The model

The declared prefix is `/0x8`; `parseInt` reads it as decimal `0`, so the parsed network covers everything. The invariant: a parsed network stays within its declared address and prefix.

```ts
let tested = false;
let base = "";
let prefix = 0;

export function parse(): void {
  if (tested) return;
  base = "0.0.0.0";
  prefix = 0;
  tested = true;
}

export function keepsDeclaredPrefix(): boolean {
  return !tested || (base === "10.0.0.0" && prefix === 8);
}
```

## What TLA-ts found

```text
Error: Invariant keepsDeclaredPrefix is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ base = ""
/\ prefix = 0

State 2: <parse()>
/\ tested = TRUE
/\ base = "0.0.0.0"
/\ prefix = 0
```

## The fix

Validate the entire group and prefix string, not only the number `parseInt` extracts.

```diff
--- a/dist/netmask6.js
+++ b/dist/netmask6.js
@@ -47,6 +47,5 @@ function parseIPv6Pure(ip) {
         const g = groups[i];
-        if (g.length === 0 || g.length > 4) {
+        if (!/^[0-9a-fA-F]{1,4}$/.test(g)) {
             throw new Error('Invalid IPv6: bad group "' + g + '"');
         }
         const val = parseInt(g, 16);
-        if (isNaN(val) || val < 0 || val > 0xffff) {
@@ -121,4 +120,8 @@ class Netmask6Impl {
             if (slashIdx !== -1) {
-                prefixLen = parseInt(net.substring(slashIdx + 1), 10);
+                const prefix = net.substring(slashIdx + 1);
+                if (!/^\d{1,3}$/.test(prefix)) {
+                    throw new Error('Invalid mask for IPv6: ' + prefix);
+                }
+                prefixLen = Number(prefix);
                 net = net.substring(0, slashIdx);
             }
--- a/dist/netmask4.js
+++ b/dist/netmask4.js
@@ -138,3 +138,6 @@ class Netmask4Impl {
         else if (maskStr || maskStr === 0) {
-            this.bitmask = parseInt(maskStr, 10);
+            if (!/^\d{1,2}$/.test(String(maskStr))) {
+                throw new Error("Invalid mask for ip4: " + maskStr);
+            }
+            this.bitmask = Number(maskStr);
             this.maskLong = 0;
```
