# Lightning CSS 1.33.0 crashes Node and stalls parsing on tiny crafted CSS

`lightningcss@1.33.0` (latest npm release, published 2026-07-20) and its native Rust addon `lightningcss-linux-x64-gnu@1.33.0` abort the host Node process on two tiny stylesheets and consume exponentially more CPU as nested math expressions grow. A 62-byte `calc()` stylesheet triggers `SIGSEGV` during `transform()`; an 89-byte gradient containing `light-dark(currentcolor, red)` with Chrome 90 targets triggers a Rust panic and `SIGABRT` at `src/values/color.rs:517:47`. Nested `calc(... var(--x) ...)` expressions also parse roughly four times slower for every two extra nesting levels: 264 bytes at depth 20 took 4.8 seconds in the live run. Upstream fixes for both native crashes and the exponential parsing paths were merged on `main` between 2026-11-24 and 2026-12-13 (PRs #1245, #1311, #1383, #1390, #1434), but npm `latest` and the latest GitHub release remain `1.33.0` as of 2026-12-19.

## The bug

The panic path is in `CssColor::get_fallback` at `src/values/color.rs:510-522` in tag `v1.33.0`:

```rust
/// Returns a fallback color for the given fallback type.
pub fn get_fallback(&self, kind: ColorFallbackKind) -> CssColor {
  if matches!(self, CssColor::RGBA(_)) {
    return self.clone();
  }

  match kind {
    ColorFallbackKind::RGB => self.to_rgb().unwrap(),
    ColorFallbackKind::P3 => self.to_p3().unwrap(),
    ColorFallbackKind::LAB => self.to_lab().unwrap(),
    _ => unreachable!(),
  }
}
```

For targets that need RGB/P3/LAB fallbacks (such as Chrome 90), `get_fallbacks` also calls `self.to_rgb().unwrap()` directly at `src/values/color.rs:584-593`. `light-dark(currentcolor, red)` contains a `CurrentColor` branch; `to_rgb()` returns `Err(())` for it, and the `.unwrap()` panics inside the native addon, aborting the Node process with `SIGABRT` and the message:

```text
thread '<unnamed>' (3187214) panicked at src/values/color.rs:517:47:
called `Result::unwrap()` on an `Err` value: ()
```

The segfault path is in `Calc::add` at `src/values/calc.rs:960` in `v1.33.0`:

```rust
(a @ Calc::Sum(..), b @ Calc::Sum(..)) => V::try_from(a)?.add(V::try_from(b)?).into(),
```

Converting the flattened `Calc::Sum` back through `V::try_from(...)` recurses into a malformed value for `calc((100dvh - 10.5rem) + (4vh + 230px))`, causing a native stack overflow and `SIGSEGV`. The nested math parser also re-parses math functions at each nesting level, so each pairing of levels multiplies work; the timing branch uses `value = calc(value - 1px)` wrapped in `.foo { width: ... }` with `minify: true`.

A fresh exact install (`lightningcss@1.33.0`, `lightningcss-linux-x64-gnu@1.33.0`) served the stylesheets from non-loopback `172.31.2.11:39640`. Each victim child fetched the CSS over HTTP before calling `transform()`; both native crashes occurred after receiving HTTP 200, and the four nested expressions showed the exponential growth. Verbatim output:

```console
$ LIGHTNINGCSS_NODE_MODULES=…/node_modules node audit/repro/lightningcss-crafted-css-crash.mjs
lightningcss=1.33.0 listening=http://172.31.2.11:39640
server request GET /segfault.css from=172.31.2.11
case=segfault url=http://172.31.2.11:39640/segfault.css status=null signal=SIGSEGV
stdout: fetched url=http://172.31.2.11:39640/segfault.css status=200 bytes=62
server request GET /panic.css from=172.31.2.11
case=panic url=http://172.31.2.11:39640/panic.css status=null signal=SIGABRT
stdout: fetched url=http://172.31.2.11:39640/panic.css status=200 bytes=89
stderr: thread '<unnamed>' (3187214) panicked at src/values/color.rs:517:47: | called `Result::unwrap()` on an `Err` value: () | note: run with `RUST_BACKTRACE=1` environment variable to display a backtrace
server request GET /calc-14.css from=172.31.2.11
timing: fetched url=http://172.31.2.11:39640/calc-14.css status=200 bytes=192 | OK ms=53.5 outBytes=188
server request GET /calc-16.css from=172.31.2.11
timing: fetched url=http://172.31.2.11:39640/calc-16.css status=200 bytes=216 | OK ms=252.8 outBytes=212
server request GET /calc-18.css from=172.31.2.11
timing: fetched url=http://172.31.2.11:39640/calc-18.css status=200 bytes=240 | OK ms=1031.9 outBytes=236
server request GET /calc-20.css from=172.31.2.11
timing: fetched url=http://172.31.2.11:39640/calc-20.css status=200 bytes=264 | OK ms=4833.9 outBytes=260
serverClosed=true
```

Exact-version OSV query for `lightningcss@1.33.0` returned `{}`; package-wide OSV returned zero advisories, and the GitHub repository has zero published security advisories. npm `dist-tags.latest` and GitHub release `v1.33.0` both date to 2026-07-20. Upstream PR `#1245` (`fix(calc): enhance sum term reduction in calculations to prevent segmentation faults`, merge commit `6c0df7c432e27c7b0109492936a5798b6f30fde7`) was merged 2026-12-08 and fixes the `calc.rs:960` conversion; the crash was previously reported publicly as issue `#910`. PR `#1311` (`Fix panic when generating color fallbacks for gradients using currentColor`, merge commit `fb6f8e6708a1c0320b6f3166e016c8a5b07f6c44`) was merged 2026-11-25 and makes `get_fallback` preserve `CurrentColor`, `RGBA`, `Float`, `System`, and `LightDark` values instead of unwrapping. PRs `#1383`, `#1390`, and `#1434` (merged 2026-11-24 to 2026-12-13) fix extra nested color/math parse-time complexity. None is in an npm release.

Preconditions: attacker-controlled CSS reaches Lightning CSS `transform()` or a bundler/service using it, with the native Node binding. The panic additionally needs color fallback generation (for example, legacy browser targets such as Chrome 90) and a `currentcolor`/light-dark value in a property that requests fallbacks; the segfault occurs during parsing/transformation with no special option (62 bytes reach it). The timing path shows exponential growth without crashing. Caveat: this is availability only; no memory corruption, RCE, or data exposure was proven, and if CSS is trusted build-time input the risk is lower. Honest CVSS 3.1 baseline is **7.5 High** (`AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:N/A:H`) for a service processing untrusted CSS; a library-only baseline with limited input reachability is lower. The live script exited normally and closed port `39640`.

## The model

A CSS transformer must survive attacker-supplied stylesheets without aborting the host process. The invariant: transforming untrusted CSS never aborts the Node process.

```ts
let stylesheetSubmitted = false;
let legacyFallbackRequired = false;
let lightDarkCurrentColorPresent = false;
let fallbackCallsColorUnwrap = false;
let rustPanicRaised = false;
let nodeProcessAborted = false;

export function submitUntrustedStylesheet(): void {
  if (stylesheetSubmitted) return;
  stylesheetSubmitted = true;
}

export function requireLegacyColorFallback(): void {
  if (!stylesheetSubmitted || legacyFallbackRequired) return;
  legacyFallbackRequired = true;
}

export function includeCurrentColorInLightDark(): void {
  if (!legacyFallbackRequired || lightDarkCurrentColorPresent) return;
  lightDarkCurrentColorPresent = true;
}

export function callColorFallbackUnwrap(): void {
  if (!lightDarkCurrentColorPresent || fallbackCallsColorUnwrap) return;
  fallbackCallsColorUnwrap = true;
}

export function raiseRustPanic(): void {
  if (!fallbackCallsColorUnwrap || rustPanicRaised) return;
  rustPanicRaised = true;
}

export function abortNodeProcess(): void {
  if (!rustPanicRaised || nodeProcessAborted) return;
  nodeProcessAborted = true;
}

export function cssTransformSurvivesUntrustedStylesheet(): boolean {
  return !nodeProcessAborted;
}
```

## What TLA-ts found

```text
Error: Invariant cssTransformSurvivesUntrustedStylesheet is violated.

State 1: <Initial predicate>
/\ stylesheetSubmitted = FALSE
/\ legacyFallbackRequired = FALSE
/\ lightDarkCurrentColorPresent = FALSE
/\ fallbackCallsColorUnwrap = FALSE
/\ rustPanicRaised = FALSE
/\ nodeProcessAborted = FALSE

State 2: <submitUntrustedStylesheet>
/\ stylesheetSubmitted = TRUE
/\ legacyFallbackRequired = FALSE
/\ lightDarkCurrentColorPresent = FALSE
/\ fallbackCallsColorUnwrap = FALSE
/\ rustPanicRaised = FALSE
/\ nodeProcessAborted = FALSE

State 3: <requireLegacyColorFallback>
/\ stylesheetSubmitted = TRUE
/\ legacyFallbackRequired = TRUE
/\ lightDarkCurrentColorPresent = FALSE
/\ fallbackCallsColorUnwrap = FALSE
/\ rustPanicRaised = FALSE
/\ nodeProcessAborted = FALSE

State 4: <includeCurrentColorInLightDark>
/\ stylesheetSubmitted = TRUE
/\ legacyFallbackRequired = TRUE
/\ lightDarkCurrentColorPresent = TRUE
/\ fallbackCallsColorUnwrap = FALSE
/\ rustPanicRaised = FALSE
/\ nodeProcessAborted = FALSE

State 5: <callColorFallbackUnwrap>
/\ stylesheetSubmitted = TRUE
/\ legacyFallbackRequired = TRUE
/\ lightDarkCurrentColorPresent = TRUE
/\ fallbackCallsColorUnwrap = TRUE
/\ rustPanicRaised = FALSE
/\ nodeProcessAborted = FALSE

State 6: <raiseRustPanic>
/\ stylesheetSubmitted = TRUE
/\ legacyFallbackRequired = TRUE
/\ lightDarkCurrentColorPresent = TRUE
/\ fallbackCallsColorUnwrap = TRUE
/\ rustPanicRaised = TRUE
/\ nodeProcessAborted = FALSE

State 7: <abortNodeProcess>
/\ stylesheetSubmitted = TRUE
/\ legacyFallbackRequired = TRUE
/\ lightDarkCurrentColorPresent = TRUE
/\ fallbackCallsColorUnwrap = TRUE
/\ rustPanicRaised = TRUE
/\ nodeProcessAborted = TRUE
```

## The fix

The merged fixes preserve non-convertible colors in `get_fallback`, use `get_fallback` at the fallback call sites, and flatten `Calc::Sum` without `TryFrom` (production changes from PRs `#1245` and `#1311`; test changes omitted):

```diff
diff --git a/src/values/calc.rs b/src/values/calc.rs
index cbcb4f9cf..28b8824c8 100644
--- a/src/values/calc.rs
+++ b/src/values/calc.rs
@@ -996,7 +996,7 @@ impl<V: AddInternal + std::convert::Into<Calc<V>> + std::convert::TryFrom<Calc<V
       (a, Calc::Function(b)) => Calc::Sum(Box::new(a), Box::new(Calc::Function(b))),
       (Calc::Value(a), b) => (a.add(V::try_from(b)?)).into(),
       (a, Calc::Value(b)) => (V::try_from(a)?.add(*b)).into(),
-      (a @ Calc::Sum(..), b @ Calc::Sum(..)) => V::try_from(a)?.add(V::try_from(b)?).into(),
+      (a @ Calc::Sum(..), Calc::Sum(b1, b2)) => a.add(*b1)?.add(*b2)?,
     })
   }
 }
diff --git a/src/properties/box_shadow.rs b/src/properties/box_shadow.rs
index 663761654..92c52da07 100644
--- a/src/properties/box_shadow.rs
+++ b/src/properties/box_shadow.rs
@@ -208,7 +208,7 @@ impl BoxShadowHandler {
           let rgb = box_shadows
             .iter()
             .map(|shadow| BoxShadow {
-              color: shadow.color.to_rgb().unwrap_or_else(|_| shadow.color.clone()),
+              color: shadow.color.get_fallback(ColorFallbackKind::RGB),
               ..shadow.clone()
             })
             .collect();
@@ -225,7 +225,7 @@ impl BoxShadowHandler {
           let p3 = box_shadows
             .iter()
             .map(|shadow| BoxShadow {
-              color: shadow.color.to_p3().unwrap_or_else(|_| shadow.color.clone()),
+              color: shadow.color.get_fallback(ColorFallbackKind::P3),
               ..shadow.clone()
             })
             .collect();
@@ -236,7 +236,7 @@ impl BoxShadowHandler {
           let lab = box_shadows
             .iter()
             .map(|shadow| BoxShadow {
-              color: shadow.color.to_lab().unwrap_or_else(|_| shadow.color.clone()),
+              color: shadow.color.get_fallback(ColorFallbackKind::LAB),
               ..shadow.clone()
             })
             .collect();
diff --git a/src/properties/text.rs b/src/properties/text.rs
index 622b870fa..160049146 100644
--- a/src/properties/text.rs
+++ b/src/properties/text.rs
@@ -1493,7 +1493,7 @@ impl FallbackValues for SmallVec<[TextShadow; 1]> {
       let rgb = self
         .iter()
         .map(|shadow| TextShadow {
-          color: shadow.color.to_rgb().unwrap(),
+          color: shadow.color.get_fallback(ColorFallbackKind::RGB),
           ..shadow.clone()
         })
         .collect();
@@ -1504,7 +1504,7 @@ impl FallbackValues for SmallVec<[TextShadow; 1]> {
       let p3 = self
         .iter()
         .map(|shadow| TextShadow {
-          color: shadow.color.to_p3().unwrap(),
+          color: shadow.color.get_fallback(ColorFallbackKind::P3),
           ..shadow.clone()
         })
         .collect();
@@ -1513,7 +1513,7 @@ impl FallbackValues for SmallVec<[TextShadow; 1]> {

     if fallbacks.contains(ColorFallbackKind::LAB) {
       for shadow in self.iter_mut() {
-        shadow.color = shadow.color.to_lab().unwrap();
+        shadow.color = shadow.color.get_fallback(ColorFallbackKind::LAB);
       }
     }

diff --git a/src/values/color.rs b/src/values/color.rs
index 789627654..002cd1e00 100644
--- a/src/values/color.rs
+++ b/src/values/color.rs
@@ -509,15 +509,17 @@ impl CssColor {

   /// Returns a fallback color for the given fallback type.
   pub fn get_fallback(&self, kind: ColorFallbackKind) -> CssColor {
-    if matches!(self, CssColor::RGBA(_)) {
-      return self.clone();
-    }
-
-    match kind {
-      ColorFallbackKind::RGB => self.to_rgb().unwrap(),
-      ColorFallbackKind::P3 => self.to_p3().unwrap(),
-      ColorFallbackKind::LAB => self.to_lab().unwrap(),
-      _ => unreachable!(),
+    match self {
+      CssColor::CurrentColor | CssColor::RGBA(_) | CssColor::Float(_) | CssColor::System(_) => self.clone(),
+      CssColor::LightDark(light, dark) => {
+        CssColor::LightDark(Box::new(light.get_fallback(kind)), Box::new(dark.get_fallback(kind)))
+      }
+      _ => match kind {
+        ColorFallbackKind::RGB => self.to_rgb().unwrap(),
+        ColorFallbackKind::P3 => self.to_p3().unwrap(),
+        ColorFallbackKind::LAB => self.to_lab().unwrap(),
+        _ => unreachable!(),
+      },
     }
   }

@@ -582,15 +584,15 @@ impl FallbackValues for CssColor {

     let mut res = Vec::new();
     if fallbacks.contains(ColorFallbackKind::RGB) {
-      res.push(self.to_rgb().unwrap());
+      res.push(self.get_fallback(ColorFallbackKind::RGB));
     }

     if fallbacks.contains(ColorFallbackKind::P3) {
-      res.push(self.to_p3().unwrap());
+      res.push(self.get_fallback(ColorFallbackKind::P3));
     }

     if fallbacks.contains(ColorFallbackKind::LAB) {
-      *self = self.to_lab().unwrap();
+      *self = self.get_fallback(ColorFallbackKind::LAB);
     }

     res
```
