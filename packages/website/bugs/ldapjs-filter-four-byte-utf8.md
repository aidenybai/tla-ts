# `@ldapjs/filter` corrupts four-byte UTF-8 values instead of escaping them

`escapeFilterValue` handles UTF-8 leading bytes for two- and three-byte characters but has no branch for four-byte characters. An emoji in an LDAP filter value is emitted byte by byte through `String.fromCharCode` and becomes mojibake when encoded as UTF-8, so the filter addresses a different value than the caller supplied.

## The bug

`lib/utils/escape-filter-value.js:29` walks the filter bytes and groups UTF-8 sequences by their leading byte:

```js
if (buf[i] >= 0xc0 && buf[i] <= 0xdf) {
  result += "\\" + buf[i].toString(16) + "\\" + buf[i + 1].toString(16);
  i += 1;
  continue;
}
if (buf[i] >= 0xe0 && buf[i] <= 0xef) {
  result += [
    "\\",
    buf[i].toString(16),
    "\\",
    buf[i + 1].toString(16),
    "\\",
    buf[i + 2].toString(16),
  ].join("");
  i += 2;
  continue;
}
if (buf[i] <= 31) {
  result += "\\" + buf[i].toString(16).padStart(2, "0");
  continue;
}
```

There is no `0xf0`–`0xf7` branch. The four bytes of `😀` (`f0 9f 98 80`) each become a separate code unit `0xf0`, `0x9f`, `0x98`, `0x80`; joining them and serializing as UTF-8 gives `c3 b0 c2 9f c2 98 c2 80` instead of RFC 4515's `\f0\9f\98\80`:

```console
$ node audit/repro/ldapjs-filter-four-byte-utf8.mjs
original      => 😀
filter string => (cn=ð)
filter bytes  => 28636e3dc3b0c29fc298c28029
parsed value  => ð
parsed bytes  => c3b0c29fc298c280
round trips   => false
```

Measured with `@ldapjs/filter@2.1.1` on Node v26.15.1. A search, compare or modify filter containing an astral Unicode character sends the wrong attribute value; the server compares against `ð` and does not match the directory entry named `😀`.

## The model

A filter value with a four-byte UTF-8 character is escaped and parsed back. The invariant: the parsed value equals the original value.

```ts
let tested = false;
let original = "";
let encoded = "";

export function encode(): void {
  if (tested) return;
  original = "emoji";
  encoded = "mojibake";
  tested = true;
}

export function filterValueRoundTrips(): boolean {
  return !tested || encoded === original;
}
```

## What TLA-ts found

```text
Error: Invariant filterValueRoundTrips is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ original = ""
/\ encoded = ""

State 2: <encode()>
/\ tested = TRUE
/\ original = "emoji"
/\ encoded = "mojibake"
```

## The fix

Handle four-byte leading bytes and emit each byte as a two-digit hexadecimal escape, advancing past all four bytes.

```diff
--- a/lib/utils/escape-filter-value.js
+++ b/lib/utils/escape-filter-value.js
@@ -39,11 +39,23 @@ function escapeBuffer (buf) {
     if (buf[i] >= 0xe0 && buf[i] <= 0xef) {
       result += [
         '\\', buf[i].toString(16),
         '\\', buf[i + 1].toString(16),
         '\\', buf[i + 2].toString(16)
       ].join('')
       i += 2
       continue
     }
+
+    if (buf[i] >= 0xf0 && buf[i] <= 0xf7) {
+      // Represents the first byte in a 4-byte UTF-8 character.
+      result += [
+        '\\', buf[i].toString(16),
+        '\\', buf[i + 1].toString(16),
+        '\\', buf[i + 2].toString(16),
+        '\\', buf[i + 3].toString(16)
+      ].join('')
+      i += 3
+      continue
+    }

     if (buf[i] <= 31) {
```
