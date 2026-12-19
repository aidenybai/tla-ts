# @lit-labs/ssr 4.1.0 serializes shadow-DOM CSS without escaping `</style>`

`@lit-labs/ssr@4.1.0` and `lit@3.3.3`, both published 2026-05-14, push an element's `style.cssText` into a raw `<style>` element during server-side rendering without escaping a closing `</style>` sequence. CSS containing that sequence — legal inside strings, comments, or `url()` tokens — closes the element early, and the remainder is parsed as HTML. A fresh server on non-loopback `172.31.2.11:39631` rendered shadow-DOM CSS holding an attacker-controlled value and Chromium 159 executed an injected `onerror` handler when it loaded the SSR page. Upstream PR #5459, merge commit `42d7d267dfecb5aeb5c72207a162b42027f9961a` (`escape </style> in serialized element styles`, 2026-12-17T20:18:21Z), adds a CSS escaping helper; no release contains it as of 2026-12-19.

## The bug

The installed `@lit-labs/ssr/lib/lit-element-renderer.js:111-117` renders element styles by pushing the literal raw-text element and `style.cssText`:

```js
if (styles !== undefined && styles.length > 0) {
    result.push('<style>');
    for (const style of styles) {
        result.push(style.cssText);
    }
    result.push('</style>');
}
```

HTML parses `<style>` content as raw text until the first `</style>` end tag, and character references are not decoded there, so HTML escaping alone cannot fix the value. Lit's `css` tag accepts literal strings and numbers, while dynamic values require `unsafeCSS` or another `CSSResult`; `unsafeCSS` deliberately wraps a value without escaping. When a dynamic or derived CSS value containing `</style><img src=x onerror=...>` reaches `static styles`, the serialized shadow root breaks out of the style element and the injected HTML executes.

A fresh install of `@lit-labs/ssr@4.1.0` and `lit@3.3.3` was served on non-loopback `172.31.2.11:39631` and loaded in Google Chrome for Testing 159.0.8154.6:

```console
$ LIT_NODE_MODULES=…/node_modules node audit/repro/lit-ssr-style-breakout-xss.mjs
@lit-labs/ssr version: 4.1.0
lit version: 3.3.3
HTTP target: http://172.31.2.11:39631/
untrusted CSS value: "</style><img src=x onerror=\"document.documentElement.setAttribute('data-xss','executed')\">"
rendered HTML sent to browser:
<!--lit-part gsGjAI2g9fI=--><x-widget><template shadowroot="open" shadowrootmode="open"><style>main::after { content: "</style><img src=x onerror="document.documentElement.setAttribute('data-xss','executed')">"; }</style><!--lit-part /W9yDrBMXig=--><main>hello</main><!--/lit-part--></template></x-widget><!--/lit-part-->
browser: Google Chrome for Testing 159.0.8154.6
browser DOM contains data-xss="executed": true
browser <html> tag: <html data-xss="executed">
RESULT: raw </style> breaks out of SSR shadow-DOM style and onerror executes in Chromium
```

Exact-version OSV queries for `@lit-labs/ssr@4.1.0` returned `{}`; no published advisory was found for this fix. GitHub's latest release listing is `@lit-labs/ssr-dom-shim@1.6.0`, published 2026-05-14, and both packages remain at 4.1.0 and 3.3.3 on npm. The upstream changeset marks the fix as a patch for `@lit-labs/ssr` and adds a regression test with a literal CSS string containing `</style><img src=x>`.

CVSS 3.1 is **4.7** (`AV:N/AC:H/PR:N/UI:R/S:C/C:L/I:L/A:N`). Preconditions: untrusted input reaches a Lit element's `static styles` or another SSR-serialized `CSSResult` value, for example through `unsafeCSS`; the SSR HTML is parsed by a browser. Ordinary literal CSS is developer-authored unless derived from untrusted input, so this is conditional XSS rather than default-configuration injection. Lit's documentation warns that `unsafeCSS` must only receive trusted values because untrusted CSS can already exfiltrate data; the SSR serializer still has to prevent a CSS value from becoming HTML, as the upstream fix and test do.

## The model

Shadow-DOM CSS serialization must not let CSS text close the `<style>` element. The model connects untrusted CSS, the raw serializer, browser parsing, and handler execution.

```ts
let untrustedCssReachesStyles = false;
let cssContainsClosingStyleTag = false;
let styleSerializedRaw = false;
let injectedMarkupParsed = false;
let injectedHandlerExecuted = false;

export function includeUntrustedCssInElementStyles(): void {
  if (untrustedCssReachesStyles) return;
  untrustedCssReachesStyles = true;
}

export function embedClosingStyleTagInCss(): void {
  if (!untrustedCssReachesStyles || cssContainsClosingStyleTag) return;
  cssContainsClosingStyleTag = true;
}

export function serializeShadowStyleDuringSsr(): void {
  if (!cssContainsClosingStyleTag || styleSerializedRaw) return;
  styleSerializedRaw = true;
}

export function parseSsrHtmlInBrowser(): void {
  if (!styleSerializedRaw || injectedMarkupParsed) return;
  injectedMarkupParsed = true;
}

export function executeInjectedEventHandler(): void {
  if (!injectedMarkupParsed || injectedHandlerExecuted) return;
  injectedHandlerExecuted = true;
}

export function styleSerializationCannotEscapeStyleElement(): boolean {
  return !injectedHandlerExecuted;
}
```

## What TLA-ts found

```text
Error: Invariant styleSerializationCannotEscapeStyleElement is violated.

State 1: <Initial predicate>
/\ untrustedCssReachesStyles = FALSE
/\ cssContainsClosingStyleTag = FALSE
/\ styleSerializedRaw = FALSE
/\ injectedMarkupParsed = FALSE
/\ injectedHandlerExecuted = FALSE

State 2: <includeUntrustedCssInElementStyles>
/\ untrustedCssReachesStyles = TRUE
/\ cssContainsClosingStyleTag = FALSE
/\ styleSerializedRaw = FALSE
/\ injectedMarkupParsed = FALSE
/\ injectedHandlerExecuted = FALSE

State 3: <embedClosingStyleTagInCss>
/\ untrustedCssReachesStyles = TRUE
/\ cssContainsClosingStyleTag = TRUE
/\ styleSerializedRaw = FALSE
/\ injectedMarkupParsed = FALSE
/\ injectedHandlerExecuted = FALSE

State 4: <serializeShadowStyleDuringSsr>
/\ untrustedCssReachesStyles = TRUE
/\ cssContainsClosingStyleTag = TRUE
/\ styleSerializedRaw = TRUE
/\ injectedMarkupParsed = FALSE
/\ injectedHandlerExecuted = FALSE

State 5: <parseSsrHtmlInBrowser>
/\ untrustedCssReachesStyles = TRUE
/\ cssContainsClosingStyleTag = TRUE
/\ styleSerializedRaw = TRUE
/\ injectedMarkupParsed = TRUE
/\ injectedHandlerExecuted = FALSE

State 6: <executeInjectedEventHandler>
/\ untrustedCssReachesStyles = TRUE
/\ cssContainsClosingStyleTag = TRUE
/\ styleSerializedRaw = TRUE
/\ injectedMarkupParsed = TRUE
/\ injectedHandlerExecuted = TRUE
```

## The fix

Upstream escapes `</style` in CSS text with a CSS backslash escape that preserves CSS semantics while preventing HTML breakout:

```diff
diff --git a/packages/labs/ssr/src/lib/lit-element-renderer.ts b/packages/labs/ssr/src/lib/lit-element-renderer.ts
--- a/packages/labs/ssr/src/lib/lit-element-renderer.ts
+++ b/packages/labs/ssr/src/lib/lit-element-renderer.ts
@@ -38,6 +38,16 @@ const cssTextFromStyle = (style: CSSResultOrNative): string => {
   return cssText;
 };

+/**
+ * A `<style>` element's contents are raw text: the HTML parser ends the
+ * element at the first `</style`, and character references are not decoded
+ * there, so HTML escaping cannot be used. CSS strings, comments and `url()`
+ * tokens may legally contain that sequence, so escape the `/` with a CSS
+ * escape, which parses to the same CSS.
+ */
+const escapeStyleText = (cssText: string): string =>
+  cssText.replace(/<\/(style)/gi, '<\\/$1');
+
 // We want consumers to be able to implement their own createRenderRoot
 // and to detect whether it breaks during SSR. Due to this, we
 // patch the createRenderRoot method on LitElement.
@@ -221,7 +231,7 @@ export class LitElementRenderer extends ElementRenderer {
     if (styles !== undefined && styles.length > 0) {
       result.push('<style>');
       for (const style of styles) {
-        result.push(cssTextFromStyle(style));
+        result.push(escapeStyleText(cssTextFromStyle(style)));
       }
       result.push('</style>');
     }
```
