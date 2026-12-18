# Strict `sax` accepts duplicate attributes and keeps the first value

In strict mode the `sax` XML parser silently ignores a repeated attribute name in one start tag instead of reporting a well-formedness error. It keeps the first value and discards the second, while XML 1.0 requires attribute names to be unique within an element.

## The bug

When an attribute closes, `attrib` (`lib/sax.js:921`) checks whether the tag already has that attribute. If it does, it clears the name and value and returns:

```js
if (Object.prototype.hasOwnProperty.call(parser.tag.attributes, parser.attribName)) {
  parser.attribName = parser.attribValue = "";
  return;
}
```

`strictFail` is never called, so strict mode emits no error. A document with `<r a="1" a="2"/>` parses as `{ a: "1" }`, and a repeated namespace declaration is accepted the same way:

```console
$ node audit/repro/sax-duplicate-attribute.mjs
duplicate attribute
  xml     => <r a="1" a="2"/>
  errors  => []
  opentag => {"name":"r","attributes":{"a":"1"},"isSelfClosing":true}
duplicate namespace declaration
  xml     => <r xmlns:p="u" xmlns:p="v"/>
  errors  => []
  opentag => {"name":"r","attributes":{"xmlns:p":{"name":"xmlns:p","value":"u","prefix":"xmlns","local":"p","uri":"http://www.w3.org/2000/xmlns/"}},"ns":{"p":"u"},"prefix":"","local":"r","uri":"","isSelfClosing":true}
```

Measured with `sax@1.8.1` on Node v26.15.1. A document that another parser rejects as malformed can pass a `sax`-based validator, and two consumers that disagree about which duplicate wins see different attribute values. That parser differential can bypass checks keyed on an attribute, a namespace URI, or a signature over parsed fields.

## The model

A start tag has a duplicate attribute name and strict parsing sees no error. The invariant: strict parsing reports an error for a document with duplicate attributes.

```ts
let tested = false;
let duplicateAttribute = false;
let strictError = false;

export function parse(): void {
  if (tested) return;
  duplicateAttribute = true;
  strictError = false;
  tested = true;
}

export function strictRejectsDuplicate(): boolean {
  return !tested || !duplicateAttribute || strictError;
}
```

## What TLA-ts found

```text
Error: Invariant strictRejectsDuplicate is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ duplicateAttribute = FALSE
/\ strictError = FALSE

State 2: <parse()>
/\ tested = TRUE
/\ duplicateAttribute = TRUE
/\ strictError = FALSE
```

## The fix

Report a strict-mode error when the attribute name is already present, before dropping the duplicate.

```diff
--- a/lib/sax.js
+++ b/lib/sax.js
@@ -921,9 +921,10 @@
     if (
       Object.prototype.hasOwnProperty.call(
         parser.tag.attributes,
         parser.attribName
       )
     ) {
+      strictFail(parser, 'Duplicate attribute: ' + parser.attribName)
       parser.attribName = parser.attribValue = ''
       return
     }
```
