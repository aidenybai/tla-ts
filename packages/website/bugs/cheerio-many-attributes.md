# `cheerio` parses one tag with many attributes in quadratic time

`cheerio@1.2.0` bundles `parse5@7.3.0`, whose tokenizer checks every new attribute name with a linear scan of all previous attributes. A single element with thousands of unique attributes makes `cheerio.load()` do quadratic work.

## The bug

When an attribute name ends, `_leaveAttrName` (`parse5/dist/cjs/tokenizer/index.js:339`) calls `getTokenAttr` to look for a duplicate:

```js
if ((0, token_js_1.getTokenAttr)(token, this.currentAttr.name) === null) {
  token.attrs.push(this.currentAttr);
  ...
}
```

`getTokenAttr` (`dist/cjs/common/token.js:17`) scans the existing attributes backwards:

```js
function getTokenAttr(token, attrName) {
  for (let i = token.attrs.length - 1; i >= 0; i--) {
    if (token.attrs[i].name === attrName) {
      return token.attrs[i].value;
    }
  }
  return null;
}
```

For `n` unique attributes that is `n(n - 1) / 2` comparisons: 127,992,000 at 16,000 attributes. `parse5@8.1.1` switches to a `Set` once a tag has 64 attribute names:

```console
$ node audit/repro/cheerio-many-attributes.mjs
attributes=4000: 58.7 ms, parsed=true
attributes=8000: 239.3 ms, parsed=true
attributes=16000: 696.4 ms, parsed=true
```

Measured with `cheerio@1.2.0` and its `parse5@7.3.0` on Node v26.13.1. Doubling the attribute count increases parse time by about four times. An application that parses untrusted HTML with current cheerio can be held in the tokenizer by one start tag.

## The model

A start tag with 16,000 unique attributes is parsed. The invariant: duplicate-name checking does at most eight comparisons per attribute.

```ts
let tested = false;
let attributes = 0;
let comparisons = 0;

export function parse(): void {
  if (tested) return;
  attributes = 16000;
  comparisons = 127992000;
  tested = true;
}

export function comparisonsStayLinear(): boolean {
  return !tested || comparisons <= attributes * 8;
}
```

## What TLA-ts found

```text
Error: Invariant comparisonsStayLinear is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ attributes = 0
/\ comparisons = 0

State 2: <parse()>
/\ tested = TRUE
/\ attributes = 16000
/\ comparisons = 127992000
```

## The fix

Track attribute names in a `Set` after the first 64 names, mirroring the fix in `parse5@8.1.1`.

```diff
--- a/dist/cjs/tokenizer/index.js
+++ b/dist/cjs/tokenizer/index.js
@@ -7,6 +7,7 @@
 const decode_1 = require("entities/decode");
 const error_codes_js_1 = require("../common/error-codes.js");
 const html_js_1 = require("../common/html.js");
+const ATTR_NAME_SET_THRESHOLD = 64;
 //States
 var State;
 (function (State) {
@@ -163,6 +164,7 @@
         this.currentCharacterToken = null;
         this.currentToken = null;
         this.currentAttr = { name: '', value: '' };
+        this.currentAttrNames = null;
         this.preprocessor = new preprocessor_js_1.Preprocessor(handler);
         this.currentLocation = this.getCurrentLocation(-1);
         this.entityDecoder = new decode_1.EntityDecoder(decode_1.htmlDecodeTree, (cp, consumed) => {
@@ -336,7 +338,24 @@
         var _a;
         var _b;
         const token = this.currentToken;
-        if ((0, token_js_1.getTokenAttr)(token, this.currentAttr.name) === null) {
+        const { name } = this.currentAttr;
+        const names = this.currentAttrNames;
+        let duplicate;
+        if (names === null) {
+            duplicate = (0, token_js_1.getTokenAttr)(token, name) !== null;
+            if (!duplicate && token.attrs.length === ATTR_NAME_SET_THRESHOLD) {
+                this.currentAttrNames = new Set(token.attrs.map((attr) => attr.name)).add(name);
+            }
+        }
+        else {
+            duplicate = names.has(name);
+            if (!duplicate)
+                names.add(name);
+        }
+        if (duplicate) {
+            this._err(error_codes_js_1.ERR.duplicateAttribute);
+        }
+        else {
             token.attrs.push(this.currentAttr);
             if (token.location && this.currentLocation) {
                 const attrLocations = ((_a = (_b = token.location).attrs) !== null && _a !== void 0 ? _a : (_b.attrs = Object.create(null)));
@@ -345,9 +364,6 @@
                 this._leaveAttrValue();
             }
         }
-        else {
-            this._err(error_codes_js_1.ERR.duplicateAttribute);
-        }
     }
     _leaveAttrValue() {
         if (this.currentLocation) {
@@ -369,6 +385,7 @@
     }
     emitCurrentTagToken() {
         const ct = this.currentToken;
+        this.currentAttrNames = null;
         this.prepareToken(ct);
         ct.tagID = (0, html_js_1.getTagID)(ct.tagName);
         if (ct.type === token_js_1.TokenType.START_TAG) {
```
