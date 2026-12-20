# `@ldapjs/dn` does not escape backslashes, so distinct values serialize to the same DN

RFC 4514 distinguished names use backslash as the escape introducer. `@ldapjs/dn`'s value serializer escapes commas, plus signs and other reserved characters but emits a literal backslash unchanged, so a comma and a literal `\2c` sequence produce the same DN string. ldapjs is archived and unmaintained, and 1.1.0 (2023-04-24) is the last release.

## The bug

`lib/utils/escape-value.js:20` lists the characters that need hex escaping and says the reverse solidus will be handled separately:

```js
// We will handle the reverse solidus ('\') on its own.
const embeddedReservedChars = [
  0x22, // '"'
  0x2b, // '+'
  0x2c, // ','
  0x3b, // ';'
  0x3c, // '<'
  0x3e, // '>'
];
```

There is no backslash branch in the loop. Byte `0x5c` is not in `embeddedReservedChars`, so it falls through to `String.fromCharCode(charHex)` and is emitted raw. Escaping the comma in `"a,b"` produces `cn=a\2cb`; the literal value `"a\2cb"` is also emitted as `cn=a\2cb`, and parsing that string decodes the `\2c` as a comma:

```console
$ node audit/repro/ldapjs-dn-backslash.mjs
value "a,b"           => "cn=a\\2cb"
value "a\\2cb"        => "cn=a\\2cb"
same serialization    => true
reparse "cn=a\\2cb"   => "a,b"
reparse "cn=a\\5c2cb" => "a\\2cb"
```

Measured with `@ldapjs/dn@1.1.0` on Node v26.15.1. The escaping is not round-trip safe: two different attribute values map to one DN serialization, and the literal backslash value comes back as the comma value. An application that compares, authorizes or stores DNs as strings can conflate the two identities.

## The model

The model imports `lib/utils/escape-value.js` from `@ldapjs/dn`, with the `buffer` package as `Buffer`. Two different input values are serialized; both produce the same DN string. The invariant: distinct values serialize to distinct DNs.

```ts
import escapeValue from "./package/lib/utils/escape-value.js";
import buffer from "./node_modules/buffer/index.js";

Object.defineProperty(globalThis, "Buffer", {
  value: buffer.Buffer,
  writable: true,
  configurable: true,
});

let tested = false;
let valueA = "";
let valueB = "";
let dnA = "";
let dnB = "";

export function serialize(): void {
  if (tested) return;
  valueA = "a,b";
  valueB = "a\\2cb";
  dnA = "cn=" + escapeValue(valueA);
  dnB = "cn=" + escapeValue(valueB);
  tested = true;
}

export function distinctValuesSerializeDistinctly(): boolean {
  return !tested || valueA === valueB || dnA !== dnB;
}
```

## What TLA-ts found

```text
Error: Invariant distinctValuesSerializeDistinctly is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ valueA = ""
/\ valueB = ""
/\ dnA = ""
/\ dnB = ""

State 2: <serialize>
/\ tested = TRUE
/\ valueA = "a,b"
/\ valueB = "a\\2cb"
/\ dnA = "cn=a\\2cb"
/\ dnB = "cn=a\\2cb"
```

## The fix

Hex-escape the backslash byte (`0x5c`) like the other reserved characters, so a literal backslash becomes `\5c` and cannot be read as the start of another escape.

```diff
--- a/lib/utils/escape-value.js
+++ b/lib/utils/escape-value.js
@@ -27,2 +27,3 @@ module.exports = function escapeValue (value) {
-    0x3e // '>'
+    0x3e, // '>'
+    0x5c // '\\'
   ]
```
