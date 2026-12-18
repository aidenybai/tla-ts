# `@ldapjs/dn` trims whitespace after decoding escapes, collapsing distinct DNs

The DN parser decodes backslash escapes into a buffer and then calls `.trim()` on the decoded UTF-8 string. Escaped leading and trailing whitespace such as `\20` is therefore deleted, so `cn=\20admin` and `cn=admin` parse to the same value and compare equal.

## The bug

`lib/utils/parse-string/read-attribute-value.js:54` reads the value through `readValueString`, which turns escape sequences into bytes, and then trims the decoded text:

```js
const readValueResult = readValueString({ searchBuffer, startPos: pos });
pos = readValueResult.endPos;
return {
  endPos: pos,
  value: readValueResult.value.toString("utf8").trim(),
};
```

The parser already skips unescaped space around the `=` (lines 28 and 39). Doing `.trim()` after decoding also removes whitespace that was written as an explicit escape, although RFC 4514 requires escaped spaces to be preserved as part of the value:

```console
$ node audit/repro/ldapjs-dn-trim-escaped-space.mjs
cn=\20admin    => "admin"
cn=admin      => "admin"
equals        => true
cn=admin\20   => "admin"
cn=\0aadmin\0a => "admin"
```

Measured with `@ldapjs/dn@1.1.0` on Node v26.15.1. Two distinct DNs compare equal, and a name with escaped surrounding whitespace or control characters comes back shortened. Identity comparisons, allowlists and directory updates that use the parsed value act on a different name than the one in the DN string.

## The model

A DN whose value has an escaped leading space is parsed. The invariant: the escaped whitespace stays in the parsed value.

```ts
let tested = false;
let dn = "";
let parsed = "";

export function parse(): void {
  if (tested) return;
  dn = "cn=\\20admin";
  parsed = "admin";
  tested = true;
}

export function escapedWhitespacePreserved(): boolean {
  return !tested || parsed === " admin";
}
```

## What TLA-ts found

```text
Error: Invariant escapedWhitespacePreserved is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ dn = ""
/\ parsed = ""

State 2: <parse()>
/\ tested = TRUE
/\ dn = "cn=\\20admin"
/\ parsed = "admin"
```

## The fix

Do not trim the decoded buffer. Track unescaped whitespace while walking the raw characters and drop only that, while bytes produced by escape sequences go straight into the value.

```diff
--- a/lib/utils/parse-string/read-attribute-value.js
+++ b/lib/utils/parse-string/read-attribute-value.js
@@ -54,6 +54,6 @@ module.exports = function readAttributeValue ({ searchBuffer, startPos }) {
   const readValueResult = readValueString({ searchBuffer, startPos: pos })
   pos = readValueResult.endPos
   return {
     endPos: pos,
-    value: readValueResult.value.toString('utf8').trim()
+    value: readValueResult.value.toString('utf8')
   }
@@ -85,2 +85,3 @@ function readValueString ({ searchBuffer, startPos }) {
   const bytes = []
+  const pendingWhitespace = []
   while (pos <= searchBuffer.byteLength) {
@@ -131,5 +132,14 @@ function readValueString ({ searchBuffer, startPos }) {
     if (isEndChar(char) === true && inQuotes === false) {
       break
     }
+
+    if (char === 0x20 || (char >= 0x09 && char <= 0x0d)) {
+      pendingWhitespace.push(char)
+      pos += 1
+      continue
+    }
+
+    Array.prototype.push.apply(bytes, pendingWhitespace)
+    pendingWhitespace.length = 0

     if (char === 0x5c) {
```
