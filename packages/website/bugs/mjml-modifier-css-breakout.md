# MJML 6.0.0-alpha.1 interpolates dark-mode modifier values into `<style>` without escaping

`mjml@6.0.0-alpha.1`, the npm `experimental` release published 2026-10-09, interpolates the `background-color--dark` attribute value raw into a generated `.mj-dark-1 { background-color: <value> !important; }` rule inside a `<style>` element. A value containing `</style>` closes the style element early and injects arbitrary HTML or `<script>` into the rendered email HTML, even with the default `validationLevel` of `soft`.

## The bug

In the installed `mjml-section@6.0.0-alpha.1` code at `lib/index.js:138-143`, the `background-color--dark` attribute is passed as `cssValue` to `registerDarkModeRule`; `lib/index.js:717` declares it with type `'color'`:

```js
const darkBackgroundColor = this.attributes["background-color--dark"];
if (darkBackgroundColor) {
  this.darkClasses.background = (0, _colorSchemeDarkMode.registerDarkModeRule)(globalData, {
    cssProperty: "background-color",
    cssValue: darkBackgroundColor,
  });
}
```

`mjml-core/lib/helpers/colorSchemeDarkMode.js:47-69` forwards the raw value to `modifierEngine.registerModifierRuleGroup`. In `mjml-core/lib/helpers/modifierEngine.js`, `registerModifierRuleGroup` at lines 183-196 only checks that `cssValue` is truthy, `formatGroupedRules` at lines 53-62 interpolates it directly into a CSS declaration, and `emitModifierHeadStyle` at lines 267-298 wraps the result in `<style>...</style>` and pushes it into `globalData.headRaw`:

```js
const declaration = `${cssProperty}: ${cssValue} !important;`;
```

```js
const validDeclarations = Array.isArray(cssDeclarations)
  ? cssDeclarations.filter(({ cssProperty, cssValue }) => Boolean(cssProperty && cssValue))
  : [];
```

```js
const styleTag = `<style>\n${styleBlocks.join("\n")}\n</style>`;
```

The value is never escaped or constrained to safe CSS. `createComponent.js:59-63` applies attribute formatting but performs no safety check on modifier values.

A fresh `mjml@6.0.0-alpha.1` install was served on non-loopback `172.31.2.11:33232` with default render options. The server accepted the dark-mode color from the `dark` query parameter and rendered `<mj-section background-color--dark="...">`. A value of `red; color: blue` produced injected CSS declarations; `red</style><script>document.documentElement.dataset.mjmlXss='MJML_XSS_MARKER'</script><style>` produced HTTP 200 HTML with an actual `</style>` breakout and a standalone `<script>` element inside the response:

```console
$ MJML_NODE_MODULES=…/node_modules node audit/repro/mjml-modifier-css-breakout.mjs
mjml=6.0.0-alpha.1 listening=http://172.31.2.11:33232
validation=default options (validationLevel soft)
case=baseline
request=GET /render?dark=%23222222
status=200
styleLine="  .mj-dark-1 { background-color: #222222 !important; }"
valueInterpolatedRaw=true
case=css injection
request=GET /render?dark=red%3B%20color%3A%20blue
status=200
styleLine="  .mj-dark-1 { background-color: red; color: blue !important; }"
valueInterpolatedRaw=true
case=html breakout
request=GET /render?dark=red%3C%2Fstyle%3E%3Cb%20id%3Dmjml-injected%3EMJML_INJECTED_MARKER%3C%2Fb%3E%3Cstyle%3E
status=200
styleLine="  .mj-dark-1 { background-color: red</style><b id=mjml-injected>MJML_INJECTED_MARKER</b><style> !important; }"
valueInterpolatedRaw=true
case=script breakout
request=GET /render?dark=red%3C%2Fstyle%3E%3Cscript%3Edocument.documentElement.dataset.mjmlXss%3D'MJML_XSS_MARKER'%3C%2Fscript%3E%3Cstyle%3E
status=200
styleLine="  .mj-dark-1 { background-color: red</style><script>document.documentElement.dataset.mjmlXss='MJML_XSS_MARKER'</script><style> !important; }"
valueInterpolatedRaw=true
```

Default and `soft` validation return the HTML with the breakout plus an `Attribute background-color--dark has invalid value ... for type Color` warning; `validationLevel: "skip"` also returns it, while `validationLevel: "strict"` throws a `ValidationError`. The upstream fix PR `mjmlio/mjml#3183` (created 2026-12-18, still open) adds `modifierCssSafety.js` and rejects unsafe modifier values before CSS emission. OSV returns `{}` for both `mjml@6.0.0-alpha.1` and `mjml-core@6.0.0-alpha.1`; package-wide records are older advisories fixed before `5.4.1`.

CVSS 3.1 is **5.4** (`AV:N/AC:L/PR:L/UI:R/S:C/C:L/I:L/A:N`) for an authenticated template editor whose modifier color value is reflected into a victim preview. If the input is reflected to a victim without authentication, `PR:N` gives **6.1**. Only the experimental `mjml@6.0.0-alpha.1` release is affected: stable `mjml@5.4.1` does not contain the modifier engine. The `--dark` vector requires `support-dark-mode="true"` and an attacker-controlled modifier attribute value; strict validation blocks the malformed value, but real applications commonly use the default/soft mode. In email clients that strip `<script>` this degrades to CSS/HTML injection or phishing, while browser previews execute the injected script.

## The model

A modifier value must remain CSS inside the generated `<style>` element. The invariant: markup is injected only after the modifier value is escaped.

```ts
let rendererStarted = false;
let darkModeEnabled = false;
let untrustedModifierValue = false;
let emailRendered = false;
let modifierInterpolated = false;
let markupInjected = false;
let modifierValueEscaped = false;

export function startRenderer(): void {
  if (rendererStarted) return;
  rendererStarted = true;
}

export function enableDarkMode(): void {
  if (!rendererStarted || darkModeEnabled) return;
  darkModeEnabled = true;
}

export function acceptModifierAttribute(): void {
  if (!darkModeEnabled || untrustedModifierValue) return;
  untrustedModifierValue = true;
}

export function renderEmail(): void {
  if (!untrustedModifierValue || emailRendered) return;
  emailRendered = true;
}

export function interpolateModifierValue(): void {
  if (!emailRendered || modifierInterpolated) return;
  modifierInterpolated = true;
}

export function emitStyleBlock(): void {
  if (!modifierInterpolated || markupInjected) return;
  markupInjected = true;
}

export function modifierMarkupStaysInStyle(): boolean {
  return !markupInjected || modifierValueEscaped;
}
```

## What TLA-ts found

```text
Error: Invariant modifierMarkupStaysInStyle is violated.

State 1: <Initial predicate>
/\ rendererStarted = FALSE
/\ darkModeEnabled = FALSE
/\ untrustedModifierValue = FALSE
/\ emailRendered = FALSE
/\ modifierInterpolated = FALSE
/\ markupInjected = FALSE
/\ modifierValueEscaped = FALSE

State 2: <startRenderer()>
/\ rendererStarted = TRUE
/\ darkModeEnabled = FALSE
/\ untrustedModifierValue = FALSE
/\ emailRendered = FALSE
/\ modifierInterpolated = FALSE
/\ markupInjected = FALSE
/\ modifierValueEscaped = FALSE

State 3: <enableDarkMode()>
/\ rendererStarted = TRUE
/\ darkModeEnabled = TRUE
/\ untrustedModifierValue = FALSE
/\ emailRendered = FALSE
/\ modifierInterpolated = FALSE
/\ markupInjected = FALSE
/\ modifierValueEscaped = FALSE

State 4: <acceptModifierAttribute()>
/\ rendererStarted = TRUE
/\ darkModeEnabled = TRUE
/\ untrustedModifierValue = TRUE
/\ emailRendered = FALSE
/\ modifierInterpolated = FALSE
/\ markupInjected = FALSE
/\ modifierValueEscaped = FALSE

State 5: <renderEmail()>
/\ rendererStarted = TRUE
/\ darkModeEnabled = TRUE
/\ untrustedModifierValue = TRUE
/\ emailRendered = TRUE
/\ modifierInterpolated = FALSE
/\ markupInjected = FALSE
/\ modifierValueEscaped = FALSE

State 6: <interpolateModifierValue()>
/\ rendererStarted = TRUE
/\ darkModeEnabled = TRUE
/\ untrustedModifierValue = TRUE
/\ emailRendered = TRUE
/\ modifierInterpolated = TRUE
/\ markupInjected = FALSE
/\ modifierValueEscaped = FALSE

State 7: <emitStyleBlock()>
/\ rendererStarted = TRUE
/\ darkModeEnabled = TRUE
/\ untrustedModifierValue = TRUE
/\ emailRendered = TRUE
/\ modifierInterpolated = TRUE
/\ markupInjected = TRUE
/\ modifierValueEscaped = FALSE
```

## The fix

Upstream PR #3183 validates modifier CSS values before registering or formatting rules, using `isSafeModifierCssValue` from a new `modifierCssSafety.js` helper. The enforcement hunks in `modifierEngine.js` are:

```diff
--- a/packages/mjml-core/src/helpers/modifierEngine.js
+++ b/packages/mjml-core/src/helpers/modifierEngine.js
@@ -1,3 +1,5 @@
+import { isSafeModifierCssValue } from './modifierCssSafety'
+
 export const MODIFIER_SEPARATOR = '--'
 const EMITTED_STYLE_CONTENT_SET_KEY = 'modifierEmittedStyleContents'
 const MODIFIER_STYLE_REVISION_KEY = 'modifierStyleRevision'
@@ -489,5 +491,8 @@ export function registerModifierRule(
 ) {
   const modifierKeyword = normalizeModifierKeyword(modifier)
-  if (!globalData || !cssValue || !cssProperty || !modifierKeyword) {
+  if (
+    !globalData || !cssValue || !cssProperty || !modifierKeyword ||
+    !isSafeModifierCssValue(cssValue, globalData.templateSyntax, cssProperty === 'background-image')
+  ) {
     return null
   }
@@ -558,6 +563,13 @@ export function registerModifierRuleGroup(
   options = {},
 ) {
   const validDeclarations = Array.isArray(cssDeclarations)
-    ? cssDeclarations.filter(({ cssProperty, cssValue }) => Boolean(cssProperty && cssValue))
+    ? cssDeclarations.filter(({ cssProperty, cssValue }) =>
+      Boolean(cssProperty && cssValue) &&
+      isSafeModifierCssValue(
+        cssValue,
+        globalData && globalData.templateSyntax,
+        cssProperty === 'background-image',
+      ),
+    )
     : []
   if (!globalData || validDeclarations.length === 0) {
```
