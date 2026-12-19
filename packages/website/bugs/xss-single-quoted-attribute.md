# `xss` lets a single quote break out of an attribute in single-quoted mode

With the documented `singleQuotedAttributeValue: true` option, `xss@1.0.17` wraps allowed attribute values in single quotes but escapes only double quotes. An attacker-controlled `href` containing `'` ends the attribute and adds an event handler, so the sanitized HTML carries an event handler that runs when the user hovers the link. This was reported upstream on 2024-09-30 as https://github.com/leizongmin/js-xss/issues/291, with fix PR https://github.com/leizongmin/js-xss/pull/290. Both are still open, and 1.0.17 is still affected.

## The bug

`lib/xss.js:149` selects `attributeWrapSign` from the option, and `lib/xss.js:242` emits each allowed value between that character:

```js
this.attributeWrapSign = Object.prototype.hasOwnProperty.call(options, 'singleQuotedAttributeValue') && options.singleQuotedAttributeValue === true ? "'" : DEFAULT.attributeWrapSign;
...
return name + '=' + attributeWrapSign + value + attributeWrapSign;
```

The value comes from `safeAttrValue`, whose default implementation calls `escapeAttrValue`. `escapeQuote` (`lib/default.js:259`) replaces only `"`, so a `'` in the value survives unchanged. The sanitized string is therefore parsed as two attributes instead of one:

```console
$ node audit/repro/xss-single-quoted-attribute.mjs
input          => <a href="http://x/' onmouseover='alert(1)">x</a>
default        => <a href="http://x/' onmouseover='alert(1)">x</a>
single-quoted  => <a href='http://x/' onmouseover='alert(1)'>x</a>
parsed href    => http://x/
parsed handler => alert(1)
```

Measured with `xss@1.0.17` on Node v26.13.1. The default double-quoted output keeps the apostrophized value inside `href`; enabling `singleQuotedAttributeValue` turns the same input into an `onmouseover` handler that JSDOM parses as `alert(1)`. Any application that sanitizes untrusted HTML with this option and inserts the result into a page is exposed to script execution through an injected event handler.

## The model

The model imports `lib/index.js` from `xss@1.0.17` and sanitizes one anchor with `singleQuotedAttributeValue: true`. The sanitizer emits an attribute value containing `'` inside single quotes. The invariant: the sanitized anchor still has one attribute and no event handler.

```ts
import filterXSS from "./package/lib/index.js";

let tested = false;
let sanitized = "";
let parsedAttributes = 0;
let handlerPresent = false;

export function sanitize(): void {
  if (tested) return;
  sanitized = filterXSS("<a href=\"http://x/' onmouseover='alert(1)\">x</a>", {
    singleQuotedAttributeValue: true,
  });
  const tag = sanitized.slice(0, sanitized.indexOf(">"));
  const attributes = tag.match(/ [a-z]+='[^']*'/g) ?? [];
  parsedAttributes = attributes.length;
  handlerPresent = attributes.some((attribute) => attribute.startsWith(" on"));
  tested = true;
}

export function sanitizedTagKeepsOneAttribute(): boolean {
  return !tested || (parsedAttributes === 1 && !handlerPresent);
}
```

## What TLA-ts found

```text
Error: Invariant sanitizedTagKeepsOneAttribute is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ sanitized = ""
/\ parsedAttributes = 0
/\ handlerPresent = FALSE

State 2: <sanitize>
/\ tested = TRUE
/\ sanitized = "<a href='http://x/' onmouseover='alert(1)'>x</a>"
/\ parsedAttributes = 2
/\ handlerPresent = TRUE
```

## The fix

Escape apostrophes before wrapping the value in single quotes, keeping them inside the attribute value.

```diff
--- a/lib/xss.js
+++ b/lib/xss.js
@@ -239,6 +239,9 @@
             // call `safeAttrValue()`
             value = safeAttrValue(tag, name, value, cssFilter);
             if (value) {
+              if (attributeWrapSign === "'") {
+                value = value.replace(/'/g, "&#39;");
+              }
               return name + '=' + attributeWrapSign + value + attributeWrapSign;
             } else {
               return name;
```
