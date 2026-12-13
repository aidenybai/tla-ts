# Number.round returned Infinity in Effect

`Number.round(2.5, 308)` returned `Infinity`, because an intermediate multiplier overflowed.

## The bug

`Number.round` multiplies by `10 ** precision`, rounds, then divides. At precision 308 the multiplied value overflows, and `Number.round(2.5, 308)` returns `Infinity`. At precision 309 it returns `NaN`. The rounded result is finite in both cases.

## The model

The model imports the real `Number.round`. `roundFraction` picks precision 307, 308 or 309 and rounds 2.5. `increasingPrecisionPreservesExactFraction` says the result must still be 2.5.

```ts
import { round } from "../../src/Number.ts";

let tested = false;
let precisionUsed = 0;
let actual = "";
export function roundFraction(precision: 307 | 308 | 309): void {
  precisionUsed = precision;
  actual = String(round(2.5, precision));
  tested = true;
}

export function increasingPrecisionPreservesExactFraction(): boolean {
  return !tested || actual === "2.5";
}
```

## What TLA-ts found

`npx tla` on the code before the fix (trimmed):

```text
Error: Invariant increasingPrecisionPreservesExactFraction is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ precisionUsed = 0
/\ actual = ""

State 2: <roundFraction(308)>
/\ tested = TRUE
/\ precisionUsed = 308
/\ actual = "Infinity"
```

After the fix, the same model checks all 4 distinct states and finds no violation.

## The fix

When the multiplied value overflows, the fix shifts the decimal exponent instead of multiplying. The [pull request](https://github.com/aidenybai/effect/pull/1) also adds tests.

```diff
--- a/packages/effect/src/Number.ts
+++ b/packages/effect/src/Number.ts
@@ -784,7 +784,17 @@ export const round: {
     return self
   }
   const factor = Math.pow(10, precision)
-  return Math.round(self * factor) / factor
+  const rounded = Math.round(self * factor)
+  if (precision > 0 && Number.isInteger(precision) && Number.isFinite(self) && !Number.isFinite(rounded)) {
+    const [coefficient, exponent] = self.toExponential().split("e")
+    const shifted = Number(`${coefficient}e${Number(exponent) + precision}`)
+    if (!Number.isFinite(shifted)) return self
+    const value = Math.round(shifted)
+    if (value === 0) return value
+    const [roundedCoefficient, roundedExponent] = value.toExponential().split("e")
+    return Number(`${roundedCoefficient}e${Number(roundedExponent) - precision}`)
+  }
+  return rounded / factor
 })

 /**
```
