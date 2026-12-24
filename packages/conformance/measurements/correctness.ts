import type { CorrectnessStudy } from "./model";

export const CORRECTNESS_STUDIES: CorrectnessStudy[] = [
  {
    kind: "correctness",
    name: "bezier-js",
    project: "Bézier.js",
    slug: "bezier-js-control-point-key",
    file: "src/bezier.js",
    line: 196,
    title: "Moving a control point can leave the old midpoint in the lookup table",
    summary:
      "The curve detects edits by joining coordinates without separators. A control point at (1, 23) and one at (12, 3) contribute the same digits, so the second lookup can reuse stale samples.",
    workload:
      "Use the middle control point `(1, 20 + n)`, sample the curve and move it to `(12, n)`. Read twice the midpoint height after resampling.",
    calculation:
      "A quadratic with both endpoints at height zero has half the middle control height at the midpoint. Twice that height must now be `n`.",
    unit: "twice the midpoint height",
    example: `import { Bezier } from "./package/src/bezier.js";

export const run = (n: number) => {
  const curve = new Bezier(0, 0, 1, 20 + n, 20, 0);
  curve.getLUT(2);
  curve.point(1).x = 12;
  curve.point(1).y = n;
  return 2 * curve.getLUT(2)[1].y;
};`,
    controls: `export const controls = () => { const curve = new Bezier(0, 0, 1, 3, 5, 0); const table = curve.getLUT(4); return [curve.getLUT(4) === table, curve.get(0.5)]; };`,
    action: "RefreshCurveSamples",
    expected: "n",
    samples: [
      [21, 1],
      [22, 2],
      [23, 3],
      [24, 4],
      [25, 5],
      [26, 6],
      [27, 7],
      [28, 8],
    ],
    fix: "Separate coordinate fields and end each point with a delimiter. A change in field width can no longer disguise an edit.",
    patch: `diff --git a/src/bezier.js b/src/bezier.js
--- a/src/bezier.js
+++ b/src/bezier.js
@@ -193,7 +193,7 @@ class Bezier {
   coordDigest() {
     return this.points
       .map(function (c, pos) {
-        return "" + pos + c.x + c.y + (c.z ? c.z : 0);
+        return [pos, c.x, c.y, c.z].join(",") + ";";
       })
       .join("");
   }
`,
  },
  {
    kind: "correctness",
    name: "bezier-js",
    project: "Bézier.js",
    slug: "bezier-js-elevated-height",
    file: "src/bezier.js",
    line: 329,
    title: "Raising a quadratic curve to a cubic loses its height",
    summary:
      "Degree elevation computes new interior control points with x and y only. The constructor then reads a mixture of two- and three-dimensional coordinates, shifting values into the wrong positions.",
    workload:
      "Raise a quadratic whose three control points lie in the plane `z = n`. Read the height halfway along the raised curve. Use minus one for a missing or nonfinite height.",
    calculation:
      "Degree elevation preserves the curve. Every control height starts at `n`, so their weighted average must stay at `n`.",
    unit: "midpoint height",
    example: `import { Bezier } from "./package/src/bezier.js";

export const run = (n: number) => {
  const curve = new Bezier(0, 0, n, 1, 2, n, 2, 0, n);
  const height = curve.raise().get(0.5).z;
  return Number.isFinite(height) ? Math.round(height) : -1;
};`,
    controls: `export const controls = () => new Bezier(0, 0, 1, 2, 2, 0).raise().get(0.5);`,
    action: "RaiseCurveDegree",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Apply the same convex combination to the z coordinate when the original curve has three dimensions. Keep the original endpoints.",
    patch: `diff --git a/src/bezier.js b/src/bezier.js
--- a/src/bezier.js
+++ b/src/bezier.js
@@ -328,6 +328,7 @@ class Bezier {
         x: ((k - i) / k) * pi.x + (i / k) * pim.x,
         y: ((k - i) / k) * pi.y + (i / k) * pim.y,
       };
+      if (this._3d) np[i].z = ((k - i) / k) * pi.z + (i / k) * pim.z;
     }
     np[k] = p[k - 1];
     return new Bezier(np);
`,
  },
  {
    kind: "correctness",
    name: "bezier-js",
    project: "Bézier.js",
    slug: "bezier-js-point-parameter",
    file: "src/bezier.js",
    line: 271,
    title: "Looking up an exact point on a curve threw a ReferenceError",
    summary:
      "When `on` found a matching point, it tried to return a parameter using `t` outside the loop that declared it. If no point matched, the method returned before reading `t`.",
    workload:
      "Use a straight quadratic curve from `x = 0` to `x = 100`. Look up the point at `x = 10n` and report its parameter in hundredths. Record `-1` for a `ReferenceError`.",
    calculation:
      "With the control point halfway between the endpoints, `x(t) = 100t`. At `x = 10n`, the lookup table contains a sample with `t = 10n / 100`. The expected result in hundredths is `10n`.",
    unit: "parameter in hundredths",
    example: `import { Bezier } from "./package/src/bezier.js";

export const run = (n: number) => {
  const curve = new Bezier(0, 0, 50, 0, 100, 0);
  try {
    return Math.round(100 * Number(curve.on({ x: n * 10, y: 0 }, 0.01)));
  } catch (error) {
    if (error instanceof ReferenceError) return -1;
    throw error;
  }
};`,
    controls: `export const controls = () => new Bezier(0, 0, 1, 2, 3, 0).on({ x: 0, y: 40 }, 0.1);`,
    action: "LocateCurvePoint",
    expected: "10 * n",
    samples: [
      [-1, 10],
      [-1, 20],
      [-1, 30],
      [-1, 40],
      [-1, 50],
      [-1, 60],
      [-1, 70],
      [-1, 80],
    ],
    fix: "Keep the sum and count in function scope. Average the `t` values stored on matching samples. Those values already account for the endpoint in the lookup table.",
    patch: `diff --git a/src/bezier.js b/src/bezier.js
--- a/src/bezier.js
+++ b/src/bezier.js
@@ -258,17 +258,15 @@ class Bezier {
\x20
   on(point, error) {
     error = error || 5;
-    const lut = this.getLUT(),
-      hits = [];
-    for (let i = 0, c, t = 0; i < lut.length; i++) {
-      c = lut[i];
-      if (utils.dist(c, point) < error) {
-        hits.push(c);
-        t += i / lut.length;
+    const lut = this.getLUT();
+    let sum = 0, hits = 0;
+    for (const pointOnCurve of lut) {
+      if (utils.dist(pointOnCurve, point) < error) {
+        hits++;
+        sum += pointOnCurve.t;
       }
     }
-    if (!hits.length) return false;
-    return (t /= hits.length);
+    return hits ? sum / hits : false;
   }
\x20
   project(point) {
`,
  },
  {
    kind: "correctness",
    name: "bezier-js",
    project: "Bézier.js",
    slug: "bezier-js-projection-distance",
    file: "src/bezier.js",
    line: 301,
    title: "Projection understated the distance beyond a curve endpoint",
    summary:
      "For `x = -5`, the projection returned the endpoint at `x = 0` but reported a distance of `0` instead of `5`. The search found a match at `t = -0.005` and clamped the parameter to `0` without updating the distance.",
    workload:
      "Project a point `n` units to the left of a horizontal curve that runs from `x = 0` to `x = 1000`. Round the reported distance to the nearest unit.",
    calculation:
      "The nearest point on the segment is its left endpoint. Its distance from the query is exactly `n`, even when the extended line passes through the query.",
    unit: "reported distance",
    example: `import { Bezier } from "./package/src/bezier.js";

export const run = (n: number) => Math.round(new Bezier(0, 0, 500, 0, 1000, 0).project({ x: -n, y: 0 }).d);`,
    controls: `export const controls = () => [new Bezier(0, 0, 100, 0, 100, 100).project({ x: 80, y: 20 }), new Bezier(0, 0, 1, 1, 2, 0).project({ x: 0, y: 0 })];`,
    action: "ClampProjection",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Start with the nearest grid point, including either endpoint. Restrict the search to the segment so the stored distance corresponds to the returned parameter.",
    patch: `diff --git a/src/bezier.js b/src/bezier.js
--- a/src/bezier.js
+++ b/src/bezier.js
@@ -277,17 +277,17 @@ class Bezier {
       l = LUT.length - 1,
       closest = utils.closest(LUT, point),
       mpos = closest.mpos,
-      t1 = (mpos - 1) / l,
-      t2 = (mpos + 1) / l,
+      t1 = max(0, (mpos - 1) / l),
+      t2 = min(1, (mpos + 1) / l),
       step = 0.1 / l;
\x20
     // step 2: fine check
     let mdist = closest.mdist,
       t = t1,
-      ft = t,
+      ft = mpos / l,
       p;
-    mdist += 1;
-    for (let d; t < t2 + step; t += step) {
+
+    for (let d; t <= t2; t += step) {
       p = this.compute(t);
       d = utils.dist(point, p);
       if (d < mdist) {
`,
  },
  {
    kind: "correctness",
    name: "bezier-js",
    project: "Bézier.js",
    slug: "bezier-js-quartic-height",
    file: "src/utils.js",
    line: 164,
    title: "A fourth-degree curve drops the z coordinate between endpoints",
    summary:
      "The general interpolation loop replaces the left control point with a two-coordinate object and then tests that new object for a z coordinate. The subsequent depth interpolation never runs.",
    workload:
      "Use five control points at constant height `n`. Evaluate the fourth-degree curve at its midpoint and read the z coordinate, using minus one if absent.",
    calculation:
      "Every interpolation step combines two values equal to `n`. Their linear interpolation stays at `n` until the final point.",
    unit: "height",
    example: `import { Bezier } from "./package/src/bezier.js";

export const run = (n: number) => {
  const points = Array.from({ length: 5 }, (_, x) => ({ x, y: x * x, z: n }));
  return new Bezier(points).get(0.5).z ?? -1;
};`,
    controls: `export const controls = () => new Bezier([{x:0,y:0},{x:1,y:1},{x:2,y:2},{x:3,y:1},{x:4,y:0}]).get(0.25);`,
    action: "InterpolateQuartic",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Use the existing interpolation helper. It reads the two original control points before writing a result and handles both two- and three-dimensional points.",
    patch: `diff --git a/src/utils.js b/src/utils.js
--- a/src/utils.js
+++ b/src/utils.js
@@ -157,13 +157,7 @@ const utils = {
     const dCpts = JSON.parse(JSON.stringify(points));
     while (dCpts.length > 1) {
       for (let i = 0; i < dCpts.length - 1; i++) {
-        dCpts[i] = {
-          x: dCpts[i].x + (dCpts[i + 1].x - dCpts[i].x) * t,
-          y: dCpts[i].y + (dCpts[i + 1].y - dCpts[i].y) * t,
-        };
-        if (typeof dCpts[i].z !== "undefined") {
-          dCpts[i].z = dCpts[i].z + (dCpts[i + 1].z - dCpts[i].z) * t;
-        }
+        dCpts[i] = utils.lerp(t, dCpts[i], dCpts[i + 1]);
       }
       dCpts.splice(dCpts.length - 1, 1);
     }
`,
  },
  {
    kind: "correctness",
    name: "bezier-js",
    project: "Bézier.js",
    slug: "bezier-js-spatial-curvature",
    file: "src/utils.js",
    line: 675,
    title: "Curvature became NaN when a planar curve gained a z coordinate",
    summary:
      "The spatial curvature formula uses the cross product of two derivatives. For this quadratic curve, the helper dropped the first derivative’s `z` component. The constant second derivative kept all three components.",
    workload:
      "Use a quadratic curve with control points `(0, 0)`, `(1, 2)` and `(2, 0)` in the plane. Set the `z` coordinate of each point to `n`. Measure curvature at the midpoint and record `-1` if the result is nonfinite.",
    calculation:
      "At the midpoint, velocity is `(2, 0, 0)` and acceleration is `(0, -8, 0)`. Their cross product has length 16. Dividing by the cubed speed gives `16 / 8 = 2` at every height.",
    unit: "midpoint curvature",
    example: `import { Bezier } from "./package/src/bezier.js";

export const run = (n: number) => {
  const curve = new Bezier(0, 0, n, 1, 2, n, 2, 0, n);
  const value = curve.curvature(0.5).k;
  return Number.isFinite(value) ? value : -1;
};`,
    controls: `export const controls = () => new Bezier(0, 0, 1, 2, 2, 0).curvature(0.5);`,
    action: "ComputeSpatialCurvature",
    expected: "2",
    samples: [
      [-1, 2],
      [-1, 2],
      [-1, 2],
      [-1, 2],
      [-1, 2],
      [-1, 2],
      [-1, 2],
      [-1, 2],
    ],
    fix: "Pass the flag for three dimensions to both derivative evaluations. For a curve in a horizontal plane, both derivatives then have a `z` component of zero.",
    patch: `diff --git a/src/utils.js b/src/utils.js
--- a/src/utils.js
+++ b/src/utils.js
@@ -672,8 +672,8 @@ const utils = {
     //                     (x'² + y'² + z'²)^(3/2)
     //
\x20
-    const d = utils.compute(t, d1);
-    const dd = utils.compute(t, d2);
+    const d = utils.compute(t, d1, _3d);
+    const dd = utils.compute(t, d2, _3d);
     const qdsum = d.x * d.x + d.y * d.y;
\x20
     if (_3d) {
`,
  },
  {
    kind: "correctness",
    name: "color-convert",
    project: "color-convert",
    slug: "color-convert-basic-palette",
    file: "conversions.js",
    line: 736,
    title: "The first 16 terminal colors produced negative RGB values",
    summary:
      "Palette index `0` became `[-51, -153, -204]`. The decoder subtracted 16 to locate a color in the RGB cube even when the index belongs to the terminal's basic palette.",
    workload:
      "Decode index `n − 1` and its bright counterpart at `n + 7`. Count the colors with at least one channel outside the range from 0 through 255.",
    calculation:
      "Eight pairs cover all 16 basic colors. Terminals can choose different shades for the same index, but each red, green and blue channel must stay within the RGB range.",
    unit: "colors outside the RGB range",
    example: `import convert from "./package/conversions.js";

export const run = (n: number) => [n - 1, n + 7].filter(index =>
  convert.ansi256.rgb([index]).some((channel: number) => channel < 0 || channel > 255)
).length;`,
    controls: `export const controls = () => Array.from({ length: 240 }, (_, index) =>
  convert.ansi256.rgb([index + 16])
);`,
    action: "DecodePalettePair",
    expected: "0",
    samples: [
      [2, 0],
      [2, 0],
      [2, 0],
      [2, 0],
      [2, 0],
      [2, 0],
      [2, 0],
      [2, 0],
    ],
    fix: "Map the eight basic colors to foreground codes 30 through 37 and the bright colors to 90 through 97. Reuse the library's 16-color decoder. Keep the cube and grayscale conversions for the other 240 indices.",
    patch: `diff --git a/conversions.js b/conversions.js
--- a/conversions.js
+++ b/conversions.js
@@ -727,6 +727,11 @@ convert.ansi16.rgb = function (args) {
 convert.ansi256.rgb = function (args) {
 \targs = args[0];
\x20
+	if (args >= 0 && args < 16) {
+		const code = args < 8 ? 30 + args : 90 + (args - 8);
+		return convert.ansi16.rgb([code]);
+	}
+
 \t// Handle greyscale
 \tif (args >= 232) {
 \t\tconst c = (args - 232) * 10 + 8;
`,
  },
  {
    kind: "correctness",
    name: "color-convert",
    project: "color-convert",
    slug: "color-convert-hwb-chroma",
    file: "conversions.js",
    line: 927,
    title: "Equal amounts of white and black yield negative chroma",
    summary:
      "The HWB to RGB path normalizes white and black when their total exceeds 100%. The direct conversion to hue, chroma and gray skips that step and subtracts both percentages from 100.",
    workload:
      "Set white and black to `50 + n` percent each. Convert directly to HCG and round the chroma percentage.",
    calculation:
      "White and black together leave no room for the original hue. Their equal ratio gives middle gray with zero chroma, regardless of the excess.",
    unit: "chroma percent",
    example: `import convert from "./package/conversions.js";

export const run = (n: number) => Math.round(convert.hwb.hcg([120, 50 + n, 50 + n])[1]);`,
    controls: `export const controls = () => [convert.hwb.hcg([60, 10, 45]), convert.hwb.hcg([0, 0, 0]), convert.hwb.hcg([120, 100, 0])];`,
    action: "MixWhiteAndBlack",
    expected: "0",
    samples: [
      [-2, 0],
      [-4, 0],
      [-6, 0],
      [-8, 0],
      [-10, 0],
      [-12, 0],
      [-14, 0],
      [-16, 0],
    ],
    fix: "Handle the achromatic case first. Return zero chroma and the white share of the combined white and black components as the gray percentage.",
    patch: `diff --git a/conversions.js b/conversions.js
--- a/conversions.js
+++ b/conversions.js
@@ -923,6 +923,7 @@ convert.hcg.hwb = function (hcg) {
 convert.hwb.hcg = function (hwb) {
 \tconst w = hwb[1] / 100;
 \tconst b = hwb[2] / 100;
+	if (w + b >= 1) return [hwb[0], 0, 100 * w / (w + b)];
 \tconst v = 1 - b;
 \tconst c = v - w;
 \tlet g = 0;
`,
  },
  {
    kind: "correctness",
    name: "color",
    project: "Color",
    slug: "color-lightness-bound",
    file: "index.js",
    line: 320,
    title: "A lighter color reports more than 100% lightness",
    summary:
      "The setter and constructor bound HSL lightness at 100. The adjustment method writes straight into the channel array after constructing the color. Its object representation can disagree with its own lightness getter.",
    workload:
      "Start with lightness 80%. Increase it by `n / 4` of the original value and read the lightness from the public object representation.",
    calculation:
      "The first adjustment reaches 100%. Every larger adjustment saturates at that same upper bound.",
    unit: "lightness percent",
    example: `import Color from "./package/index.js";

export const run = (n: number) => Color.hsl(180, 30, 80).lighten(n / 4).object().l;`,
    controls: `export const controls = () => [Color.hsl(120, 30, 60).lighten(0.5).object(), Color.rgb(20, 10, 10).lighten(0).array()];`,
    action: "AdjustLightness",
    expected: "100",
    samples: [
      [100, 100],
      [120, 100],
      [140, 100],
      [160, 100],
      [180, 100],
      [200, 100],
      [220, 100],
      [240, 100],
    ],
    fix: "Apply the same bounds as the lightness setter when updating the channel. Every representation then sees the bounded value.",
    patch: `diff --git a/index.js b/index.js
--- a/index.js
+++ b/index.js
@@ -317,7 +317,7 @@ Color.prototype = {
\x20
 \tlighten(ratio) {
 \t\tconst hsl = this.hsl();
-		hsl.color[2] += hsl.color[2] * ratio;
+		hsl.color[2] = Math.min(100, Math.max(0, hsl.color[2] + hsl.color[2] * ratio));
 \t\treturn hsl;
 \t},
\x20
`,
  },
  {
    kind: "correctness",
    name: "complex.js",
    project: "Complex.js",
    slug: "complex-js-arcsine-cancellation",
    file: "src/complex.js",
    line: 743,
    title: "An inverse sine loses the difference between two close values",
    summary:
      "For input `100000000i`, the square root in the inverse sine rounds to 100000000. Subtracting the imaginary coordinate gives zero, and the next step takes its logarithm.",
    workload:
      "Take the inverse sine of `10^(2n)i`, apply sine, then divide the recovered imaginary part by the original. Record whether it differs from one by less than `1e-9`.",
    calculation:
      "The sine of the principal inverse sine returns its input. This round trip stays on the imaginary axis, away from the real branch cuts.",
    unit: "recovered inputs",
    example: `import Complex from "./package/src/complex.js";

export const run = (n: number) => {
  const height = 10 ** (2 * n);
  const value = new Complex(0, height).asin().sin();
  return Number(Math.abs(value.im / height - 1) < 1e-9 && value.re === 0);
};`,
    controls: `export const controls = () => [new Complex(1, 2).asin().toVector(), new Complex(0).asin().toString()];`,
    action: "RecoverImaginaryAngle",
    expected: "1",
    samples: [
      [1, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Use `asin(iy) = i asinh(y)` on the imaginary axis. The real inverse hyperbolic sine keeps the information that subtraction loses.",
    patch: `diff --git a/src/complex.js b/src/complex.js
--- a/src/complex.js
+++ b/src/complex.js
@@ -735,6 +735,8 @@ Complex.prototype = {
     const a = this['re'];
     const b = this['im'];
\x20
+    if (a === 0) return new Complex(0, Math.asinh(b));
+
     const t1 = new Complex(
       b * b - a * a + 1,
       -2 * a * b)['sqrt']();
`,
  },
  {
    kind: "correctness",
    name: "complex.js",
    project: "Complex.js",
    slug: "complex-js-imaginary-tangent",
    file: "src/complex.js",
    line: 669,
    title: "An imaginary tangent divides two infinities",
    summary:
      "The tangent routine doubles the imaginary part. For `400i` both hyperbolic functions at 800 overflow, leaving `NaN` where the imaginary part should round to one.",
    workload:
      "Take the tangent of `50ni`. Record one when its real part is zero and its imaginary part equals the real hyperbolic tangent of `50n` to twelve decimal places.",
    calculation:
      "On the imaginary axis, sine becomes `i sinh(y)` and cosine becomes `cosh(y)`. Their ratio is `i tanh(y)`.",
    unit: "matching tangents",
    example: `import Complex from "./package/src/complex.js";

export const run = (n: number) => {
  const result = new Complex(0, 50 * n).tan();
  return Number(result.re === 0 && Math.abs(result.im - Math.tanh(50 * n)) < 1e-12);
};`,
    controls: `export const controls = () => [new Complex(0, -0.5).tan().toString(), new Complex(1, 2).tan().toVector()];`,
    action: "TakeTangent",
    expected: "1",
    samples: [
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [0, 1],
    ],
    fix: "Use the real hyperbolic tangent on the imaginary axis. It evaluates the ratio directly without constructing the two overflowing terms.",
    patch: `diff --git a/src/complex.js b/src/complex.js
--- a/src/complex.js
+++ b/src/complex.js
@@ -660,6 +660,8 @@ Complex.prototype = {
     //        = ( e^2iz - 1 ) / i( e^2iz + 1 )
     //        = ( sin(2a) + i sinh(2b) ) / ( cos(2a) + cosh(2b) )
\x20
+    if (this['re'] === 0) return new Complex(0, Math.tanh(this['im']));
+
     const a = 2 * this['re'];
     const b = 2 * this['im'];
     const d = Math.cos(a) + cosh(b);
`,
  },
  {
    kind: "correctness",
    name: "complex.js",
    project: "Complex.js",
    slug: "complex-js-log-magnitude",
    file: "src/complex.js",
    line: 137,
    title: "The real part of a complex logarithm overflowed at 1e200",
    summary:
      "With both components set to `1e200`, `logHypot` returned infinity instead of about `460.864`. Even after the function halved each component, squaring it overflowed.",
    workload:
      'Set both components to `10^(32n)`. Take the real part of the natural logarithm, convert it to base ten and round. Use zero to flag a nonfinite result. The test runner adds `export default Complex` to its local copy of `src/complex.js`. To run the example with the npm release, use `import Complex from "complex.js"`.',
    calculation:
      "The magnitude equals the component times the square root of two. Its decimal logarithm adds about 0.15 to `32n`, so rounding gives `32n`.",
    unit: "rounded decimal exponent",
    example: `import Complex from "./package/src/complex.js";

export const run = (n: number) => {
  const side = 10 ** (32 * n);
  const result = new Complex(side, side).log().re;
  return Number.isFinite(result) ? Math.round(result / Math.LN10) : 0;
};`,
    controls: `export const controls = () => [new Complex(1, 1e10).log().toVector(), new Complex(3, 4).log().toVector(), new Complex(0, -1).log().toVector()];`,
    action: "TakeLogarithm",
    expected: "32 * n",
    samples: [
      [32, 32],
      [64, 64],
      [96, 96],
      [128, 128],
      [0, 160],
      [0, 192],
      [0, 224],
      [0, 256],
    ],
    fix: "When the components are too large or too small to square safely, factor out the larger absolute value `m`. Divide the smaller absolute value by `m` to get `r`. Compute `ln(m) + ln(1 + r²) / 2`. Keep the existing rounding for ordinary magnitudes.",
    patch: `diff --git a/src/complex.js b/src/complex.js
--- a/src/complex.js
+++ b/src/complex.js
@@ -95,6 +95,13 @@ function logHypot(a, b) {
     return Math.log(_a);
   }
\x20
+  const scale = Math.max(_a, _b);
+  if (scale > 1e154 || scale < 1e-150) {
+    if (!isFinite(scale)) return Math.log(scale);
+    const ratio = Math.min(_a, _b) / scale;
+    return Math.log(scale) + Math.log1p(ratio * ratio) * 0.5;
+  }
+
   if (_a < 3000 && _b < 3000) {
     return Math.log(a * a + b * b) * 0.5;
   }
`,
  },
  {
    kind: "correctness",
    name: "complex.js",
    project: "Complex.js",
    slug: "complex-js-reciprocal-scale",
    file: "src/complex.js",
    line: 1262,
    title: "A finite reciprocal collapses to zero",
    summary:
      "`inverse` squares the two coordinates to form a denominator. Both squares overflow for `1e180 + 1e180i`, even though the reciprocal has two representable components.",
    workload:
      "Give both coordinates the value `10^(30n)`. Multiply by the computed reciprocal and record whether the result equals one within `1e-12`.",
    calculation:
      "A reciprocal has product one with its nonzero input. The two components of the reciprocal here are equal in magnitude and opposite in sign.",
    unit: "unit products",
    example: `import Complex from "./package/src/complex.js";

export const run = (n: number) => {
  const side = 10 ** (30 * n);
  const value = new Complex(side, side);
  const product = value.mul(value.inverse());
  return Number(Math.abs(product.re - 1) < 1e-12 && product.im === 0);
};`,
    controls: `export const controls = () => [new Complex(1, 3).inverse().toString(), new Complex(3, 4).inverse().toString(), new Complex(0).inverse().toString(), new Complex(1).inverse().toString()];`,
    action: "MultiplyReciprocal",
    expected: "1",
    samples: [
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "If the squared magnitude overflows or approaches zero, divide the components by the larger absolute value. Invert that pair and divide by the scale. Keep the existing quotient for ordinary magnitudes.",
    patch: `diff --git a/src/complex.js b/src/complex.js
--- a/src/complex.js
+++ b/src/complex.js
@@ -1260,6 +1260,12 @@ Complex.prototype = {
     const b = this['im'];
\x20
     const d = a * a + b * b;
+    if (!Number.isFinite(d) || d < 1e-300) {
+      const scale = Math.max(Math.abs(a), Math.abs(b));
+      const x = a / scale, y = b / scale;
+      const norm = x * x + y * y;
+      return new Complex((x / norm) / scale, (-y / norm) / scale);
+    }
\x20
     return new Complex(a / d, -b / d);
   },
`,
  },
  {
    kind: "correctness",
    name: "complex.js",
    project: "Complex.js",
    slug: "complex-js-self-division",
    file: "src/complex.js",
    line: 425,
    title: "A finite number divided by itself returns NaN",
    summary:
      "The ratio in complex division is one when both components match. With components of `1e308`, the numerator and denominator both add two such values and overflow.",
    workload:
      "Divide `n × 2e307` plus the same imaginary component by itself. Record one if the quotient equals one.",
    calculation:
      "Every input is finite and nonzero. Multiplying it by one recovers the dividend, so the quotient must have real part one and imaginary part zero.",
    unit: "unit quotients",
    example: `import Complex from "./package/src/complex.js";

export const run = (n: number) => {
  const value = new Complex(n * 2e307, n * 2e307);
  return Number(value.div(value).equals(1));
};`,
    controls: `export const controls = () => [new Complex(1, 2).div(3, 4).toVector(), new Complex(1).div(0).toVector()];`,
    action: "DivideBySelf",
    expected: "1",
    samples: [
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Halve both operands when a denominator component exceeds half the largest finite number. The quotient stays the same and the scaled divisor takes the ordinary division path.",
    patch: `diff --git a/src/complex.js b/src/complex.js
--- a/src/complex.js
+++ b/src/complex.js
@@ -410,6 +410,12 @@ Complex.prototype = {
       return new Complex(this['re'] / z['re'], this['im'] / z['re']);
     }
\x20
+    if (Math.max(Math.abs(z['re']), Math.abs(z['im'])) > Number.MAX_VALUE / 2) {
+      const re = z['re'] / 2, im = z['im'] / 2;
+      const half = new Complex(this['re'] / 2, this['im'] / 2);
+      return half['div'](re, im);
+    }
+
     if (Math.abs(z['re']) < Math.abs(z['im'])) {
\x20
       const x = z['re'] / z['im'];
`,
  },
  {
    kind: "correctness",
    name: "complex.js",
    project: "Complex.js",
    slug: "complex-js-square-root-sum",
    file: "src/complex.js",
    line: 525,
    title: "A finite square root overflows before the division by two",
    summary:
      "For `1e308 + i` the magnitude fits, as does the root. The sum of the magnitude and the real part overflows before the formula takes their average.",
    workload:
      "Add an imaginary unit to `n × 2e307`. Count a root if both components are finite and their product is within `1e-12` of one half.",
    calculation:
      "Squaring `a + bi` gives imaginary part `2ab`. The input has imaginary part one, so a finite root must satisfy `ab = 1/2`.",
    unit: "roots satisfying the product",
    example: `import Complex from "./package/src/complex.js";

export const run = (n: number) => {
  const root = new Complex(n * 2e307, 1).sqrt();
  return Number(root.isFinite() && Math.abs(root.re * root.im - 0.5) < 1e-12);
};`,
    controls: `export const controls = () => [new Complex(-3, 4).sqrt().toVector(), new Complex(16).sqrt().toVector()];`,
    action: "TakeSquareRoot",
    expected: "1",
    samples: [
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Divide both components by four before computing the square root. Double the two components of that root. This also bounds the magnitude used in the sum.",
    patch: `diff --git a/src/complex.js b/src/complex.js
--- a/src/complex.js
+++ b/src/complex.js
@@ -520,6 +520,12 @@ Complex.prototype = {
       }
     }
\x20
+    if (Number.isFinite(a) && Number.isFinite(b) &&
+        Math.max(Math.abs(a), Math.abs(b)) > Number.MAX_VALUE / 4) {
+      const half = new Complex(a / 4, b / 4)['sqrt']();
+      return new Complex(2 * half['re'], 2 * half['im']);
+    }
+
     const r = hypot(a, b);
\x20
     let re = Math.sqrt(0.5 * (r + Math.abs(a))); // sqrt(2x) / 2 = sqrt(x / 2)
`,
  },
  {
    kind: "correctness",
    name: "complex.js",
    project: "Complex.js",
    slug: "complex-js-tiny-length",
    file: "src/complex.js",
    line: 67,
    title: "A nonzero complex number has length zero",
    summary:
      "The length of `3e-200 + 4e-200i` fits in a JavaScript number. Squaring the components first rounds both squares to zero.",
    workload:
      "Scale the sides of a 3-4-5 triangle by `10^(-40n)`. Divide the reported length by that scale and round to the nearest integer.",
    calculation:
      "Scaling both legs scales the hypotenuse by the same factor. Dividing it out must recover five.",
    unit: "rescaled length",
    example: `import Complex from "./package/src/complex.js";

export const run = (n: number) => {
  const scale = 10 ** (-40 * n);
  return Math.round(new Complex(3 * scale, 4 * scale).abs() / scale);
};`,
    controls: `export const controls = () => [new Complex(0).abs(), new Complex(-3, 4).abs(), new Complex(1e180, 0).abs()];`,
    action: "MeasureVector",
    expected: "5",
    samples: [
      [5, 5],
      [5, 5],
      [5, 5],
      [5, 5],
      [0, 5],
      [0, 5],
      [0, 5],
      [0, 5],
    ],
    fix: "Keep the fast path for zero and moderate lengths. For tiny vectors, divide the smaller component by the larger one before squaring, as the code already does for large vectors.",
    patch: `diff --git a/src/complex.js b/src/complex.js
--- a/src/complex.js
+++ b/src/complex.js
@@ -64,7 +64,7 @@ const hypot = function (x, y) {
   if (x < y) [x, y] = [y, x];
\x20
   // If both are below the threshold, use straightforward Pythagoras
-  if (x < 1e8) return Math.sqrt(x * x + y * y);
+  if (x === 0 || (x >= 1e-150 && x < 1e8)) return Math.sqrt(x * x + y * y);
\x20
   // For larger values, scale to avoid overflow
   y /= x;
`,
  },
  {
    kind: "correctness",
    name: "culori",
    project: "Culori",
    slug: "culori-blend-input",
    file: "src/blend.js",
    line: 50,
    title: "Blending colors writes an alpha field onto the originals",
    summary:
      "The RGB converter returns the input object when it already has the requested mode. Filling in a default opacity on that object changes the caller's palette during blending.",
    workload:
      "Blend `n` RGB records that omit opacity. Count how many source records have an alpha property after the call.",
    calculation:
      "Default opacity is part of the calculation. Reading a palette to produce a blended result should leave all original records unchanged.",
    unit: "modified input colors",
    example: `import { blend } from "./package/src/index.js";

export const run = (n: number) => {
  const colors = Array.from({ length: n }, (_, i) =>
    ({ mode: "rgb", r: i / n, g: 0, b: 0 }));
  blend(colors);
  return colors.filter(item => Object.hasOwn(item, "alpha")).length;
};`,
    controls: `export const controls = () => [blend(['red', 'white']), blend([{ mode: 'rgb', r: 1, g: 0, b: 0, alpha: 0.2 }, 'black'], 'multiply')];`,
    action: "PreserveSwatch",
    expected: "0",
    samples: [
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
    ],
    fix: "Add the default alpha to a private copy only when the field is missing. Keep the direct path for a color that already specifies opacity.",
    patch: `diff --git a/src/blend.js b/src/blend.js
--- a/src/blend.js
+++ b/src/blend.js
@@ -47,7 +47,7 @@ const blend = (colors, type = 'normal', mode = 'rgb') => {
 \tlet converted = colors.map(c => {
 \t\tlet cc = conv(c);
 \t\tif (cc.alpha === undefined) {
-			cc.alpha = 1;
+			return { ...cc, alpha: 1 };
 \t\t}
 \t\treturn cc;
 \t});
`,
  },
  {
    kind: "correctness",
    name: "culori",
    project: "Culori",
    slug: "culori-full-palette",
    file: "src/nearest.js",
    line: 15,
    title: "Requesting the full palette dropped the farthest color",
    summary:
      "Requesting all three swatches from `nearest` returns two even with no distance limit. For palettes with at least two colors, `nearest` caps finite requests at one less than the palette size.",
    workload:
      "Create a palette of `n + 1` shades of red. Ask `nearest` for the `n + 1` colors closest to black and count the results.",
    calculation:
      "Every swatch has finite distance from black and the default limit is infinite. All `n + 1` colors qualify.",
    unit: "returned colors",
    example: `import { nearest } from "./package/src/index.js";

export const run = (n: number) => {
  const colors = Array.from({ length: n + 1 }, (_, index) =>
    ({ mode: "rgb", r: index / n, g: 0, b: 0 }));
  return nearest(colors)("black", colors.length).length;
};`,
    controls: `export const controls = () => [nearest(['red', 'blue', 'white'])('red', 2), nearest(['red'])('red'), nearest([])('red')];`,
    action: "SelectPalette",
    expected: "n + 1",
    samples: [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 8],
      [8, 9],
    ],
    fix: "Cap the count at the palette length. `slice(0, n)` already excludes the element at index `n`.",
    patch: `diff --git a/src/nearest.js b/src/nearest.js
--- a/src/nearest.js
+++ b/src/nearest.js
@@ -12,7 +12,7 @@ const nearest = (colors, metric = differenceEuclidean(), accessor = d => d) => {
 \tlet arr = colors.map((c, idx) => ({ color: accessor(c), i: idx }));
 \treturn (color, n = 1, τ = Infinity) => {
 \t\tif (isFinite(n)) {
-			n = Math.max(1, Math.min(n, arr.length - 1));
+			n = Math.max(1, Math.min(n, arr.length));
 \t\t}
\x20
 \t\tarr.forEach(c => {
`,
  },
  {
    kind: "correctness",
    name: "culori",
    project: "Culori",
    slug: "culori-hard-light",
    file: "src/blend.js",
    line: 18,
    title: "Hard light turns a white blend black",
    summary:
      "The bright branch of hard light subtracts one after multiplying the channels. A white source then produces a negative value that the channel clamp turns into black. Overlay has the same expression with the inputs reversed.",
    workload:
      "Blend an opaque white source over `n` tenths of red using hard light. Read the output red channel as an eight-bit value.",
    calculation:
      "Hard light uses screen for a bright source. With white, the complement of the source is zero, so the result is one on every channel.",
    unit: "red channel",
    example: `import { blend } from "./package/src/index.js";

export const run = (n: number) => {
  const base = { mode: "rgb", r: n / 10, g: 0, b: 0 };
  return Math.round(255 * blend([base, "white"], "hard-light").r);
};`,
    controls: `export const controls = () => [blend(['red', 'black'], 'hard-light'), blend(['black', 'white'], 'overlay'), blend(['blue', 'red'], 'normal')];`,
    action: "ScreenLightChannel",
    expected: "255",
    samples: [
      [204, 255],
      [153, 255],
      [102, 255],
      [51, 255],
      [0, 255],
      [0, 255],
      [0, 255],
      [0, 255],
    ],
    fix: "Use the complement product for the bright branch of both modes. Preserve the multiply branch and the separate opacity calculation.",
    patch: `diff --git a/src/blend.js b/src/blend.js
--- a/src/blend.js
+++ b/src/blend.js
@@ -15,8 +15,8 @@ const BLENDS = {
 \tnormal: (b, s) => s,
 \tmultiply: (b, s) => b * s,
 \tscreen: (b, s) => b + s - b * s,
-	'hard-light': (b, s) => (s < 0.5 ? b * 2 * s : 2 * s * (1 - b) - 1),
-	overlay: (b, s) => (b < 0.5 ? s * 2 * b : 2 * b * (1 - s) - 1),
+	'hard-light': (b, s) => (s < 0.5 ? b * 2 * s : 1 - 2 * (1 - s) * (1 - b)),
+	overlay: (b, s) => (b < 0.5 ? s * 2 * b : 1 - 2 * (1 - b) * (1 - s)),
 \tdarken: (b, s) => Math.min(b, s),
 \tlighten: (b, s) => Math.max(b, s),
 \t'color-dodge': (b, s) =>
`,
  },
  {
    kind: "correctness",
    name: "culori",
    project: "Culori",
    slug: "culori-zero-hint",
    file: "src/interpolate/interpolate.js",
    line: 116,
    title: "A gradient ignored a midpoint hint at zero",
    summary:
      "Halfway from black to white, a gradient with a midpoint hint of zero returned a red channel of `0.5`. The equivalent easing function returned `1`.",
    workload:
      "Sample a black-to-white gradient with a zero midpoint hint at positions `0.1` through `0.8`. Multiply the red channel by ten and round to the nearest integer.",
    calculation:
      "Culori documents [two ways to set the midpoint](https://github.com/danburzo/culori/blob/5e5bddb37b1dafeb88e4531bd19afeb1cc24ad29/docs/api.md#L569-L582). At zero, [the easing function](https://github.com/danburzo/culori/blob/5e5bddb37b1dafeb88e4531bd19afeb1cc24ad29/src/easing/midpoint.js#L1-L3) returns `1` at every interior sample. That gives a red channel of `1`, or ten tenths.",
    unit: "red channel in tenths",
    example: `import { interpolate } from "./package/src/index.js";

export const run = (n: number) => Math.round(10 * interpolate(["black", 0, "white"])(n / 10).r);`,
    controls: `export const controls = () => [interpolate(['red', 0.25, 'blue'])(0.2), interpolate(['white', 'black'])(0.3)];`,
    action: "ApplyMidpoint",
    expected: "10",
    samples: [
      [1, 10],
      [2, 10],
      [3, 10],
      [4, 10],
      [5, 10],
      [6, 10],
      [7, 10],
      [8, 10],
    ],
    fix: "The lookup treated zero as a missing hint. Check for zero before falling back to the global easing function. This keeps the code compatible with [Node 12.20](https://github.com/danburzo/culori/blob/5e5bddb37b1dafeb88e4531bd19afeb1cc24ad29/package.json#L86-L88), which cannot parse `??`.",
    patch:
      "diff --git a/src/interpolate/interpolate.js b/src/interpolate/interpolate.js\n--- a/src/interpolate/interpolate.js\n+++ b/src/interpolate/interpolate.js\n@@ -113,7 +113,7 @@ const interpolate_fn = (colors, mode = 'rgb', overrides, premap) => {\n \t\tlet P = (t - start) / delta;\n \n \t\t// use either the local easing, or the global easing, if any\n-\t\tlet fn = fns[idx] || fns[0];\n+\t\tlet fn = fns[idx] === 0 ? 0 : fns[idx] || fns[0];\n \t\tif (fn !== undefined) {\n \t\t\tif (isnum(fn)) {\n \t\t\t\tfn = easingMidpoint((fn - start) / delta);\ndiff --git a/test/midpoint-zero.test.js b/test/midpoint-zero.test.js\nnew file mode 100644\n--- /dev/null\n+++ b/test/midpoint-zero.test.js\n@@ -0,0 +1,29 @@\n+import test from 'node:test';\n+import assert from 'node:assert/strict';\n+import { easingMidpoint, interpolate } from '../src/index.js';\n+\n+test('zero and an explicit zero midpoint give the same gradient', () => {\n+\tconst numeric = interpolate(['black', 0, 'white']);\n+\tconst explicit = interpolate(['black', easingMidpoint(0), 'white']);\n+\tfor (let i = 0; i <= 10; i++) {\n+\t\tassert.deepEqual(numeric(i / 10), explicit(i / 10));\n+\t}\n+});\n+\n+test('a zero hint overrides a global easing only on its own segment', () => {\n+\tconst global = t => t * t;\n+\tconst numeric = interpolate([global, 'black', 0, 'white', 'black']);\n+\tconst explicit = interpolate([\n+\t\tglobal, 'black', easingMidpoint(0), 'white', 'black'\n+\t]);\n+\tfor (const t of [0, 0.25, 0.5, 0.75, 1]) {\n+\t\tassert.deepEqual(numeric(t), explicit(t));\n+\t}\n+});\n+\n+test('a positive midpoint and a missing hint keep their original meaning', () => {\n+\tconst shifted = interpolate(['black', 0.25, 'white']);\n+\tconst linear = interpolate(['black', 'white']);\n+\tassert.equal(shifted(0.25).r, 0.5);\n+\tassert.equal(linear(0.25).r, 0.25);\n+});\n",
  },
  {
    kind: "correctness",
    name: "d3-array",
    project: "d3-array",
    slug: "d3-array-date-overlap",
    file: "src/disjoint.js",
    line: 10,
    title: "disjoint missed two dates with the same timestamp",
    summary:
      "`disjoint` returns `true` for two single-element collections containing distinct `Date` objects with the same timestamp. It compares newly read dates by object identity even though its set compares them by timestamp.",
    workload:
      "Create two distinct `Date` objects from timestamp `n`. Put each in a separate collection and record `1` if `disjoint` returns `true`.",
    calculation:
      "The set uses each date's numeric value as its key. Both dates represent the same millisecond, so the collections share a key and `disjoint` should return `false`.",
    unit: "disjoint results",
    example: `import disjoint from "./package/src/disjoint.js";

export const run = (n: number) => Number(disjoint([new Date(n)], [new Date(n)]));`,
    controls: `export const controls = () => [disjoint([new Date(0)], [new Date(1)]), disjoint([1], [2, 1]), disjoint([], [1]), disjoint([{}], [{}])];`,
    action: "CompareDates",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Use the existing `InternSet` to check newly read values as well as earlier values. It compares dates by timestamp and ordinary objects by identity.",
    patch: `diff --git a/src/disjoint.js b/src/disjoint.js
--- a/src/disjoint.js
+++ b/src/disjoint.js
@@ -7,8 +7,8 @@ export default function disjoint(values, other) {
     let value, done;
     while (({value, done} = iterator.next())) {
       if (done) break;
-      if (Object.is(v, value)) return false;
       set.add(value);
+      if (set.has(v)) return false;
     }
   }
   return true;
`,
  },
  {
    kind: "correctness",
    name: "d3-array",
    project: "d3-array",
    slug: "d3-array-exact-rank",
    file: "src/quantile.js",
    line: 20,
    title: "An infinite neighbor turns a finite median into NaN",
    summary:
      "An exact quantile rank still goes through linear interpolation. In a sample of zero, a finite positive number and infinity, the last gap is infinite and its weight is zero.",
    workload:
      "Take the median of `[0, n, Infinity]`. Return the median when it is finite and minus one when the calculation fails.",
    calculation:
      "The middle position is exactly the second observation. No fraction of the distance to the next observation should enter the answer.",
    unit: "median",
    example: `import quantile, { quantileSorted } from "./package/src/quantile.js";

export const run = (n: number) => {
  const middle = quantile([0, n, Infinity], 0.5);
  return Number.isFinite(middle) ? middle : -1;
};`,
    controls: `export const controls = () => [quantile([1, 4], 0.5), quantileSorted([2, 3, 9], 0.5), quantile([-Infinity, 2, 3], 1)];`,
    action: "ReadMedian",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Return the selected value when its rank is integral. Use the upper neighbor only for interpolation. Apply the same rule to already sorted samples.",
    patch: `diff --git a/src/quantile.js b/src/quantile.js
--- a/src/quantile.js
+++ b/src/quantile.js
@@ -15,8 +15,9 @@ export default function quantile(values, p, valueof) {
   var n,
       i = (n - 1) * p,
       i0 = Math.floor(i),
-      value0 = max(quickselect(values, i0).subarray(0, i0 + 1)),
-      value1 = min(values.subarray(i0 + 1));
+      value0 = max(quickselect(values, i0).subarray(0, i0 + 1));
+  if (i === i0) return value0;
+  const value1 = min(values.subarray(i0 + 1));
   return value0 + (value1 - value0) * (i - i0);
 }
\x20
@@ -29,6 +30,7 @@ export function quantileSorted(values, p, valueof = number) {
       i0 = Math.floor(i),
       value0 = +valueof(values[i0], i0, values),
       value1 = +valueof(values[i0 + 1], i0 + 1, values);
+  if (i === i0) return value0;
   return value0 + (value1 - value0) * (i - i0);
 }
\x20
`,
  },
  {
    kind: "correctness",
    name: "d3-force",
    project: "d3-force",
    slug: "d3-force-balanced-strengths",
    file: "src/manyBody.js",
    line: 56,
    title: "Equal and opposite strengths caused the force to skip both particles",
    summary:
      "Equal and opposite strengths sum to zero at the root of the quadtree. Even with the approximation threshold set to zero, the force skips the entire cell. Neither particle receives the other's contribution.",
    workload:
      "Place particles at `(0, 0)` and `(1, 1)` with strengths `2n` and `−2n`, respectively. Disable approximation and apply the force once with alpha `1`. Read the first particle's horizontal velocity.",
    calculation:
      "The first particle excludes its own strength. The horizontal offset is `1` and the squared distance is `2`, so the other particle contributes `−2n / 2 = −n` to the horizontal velocity.",
    unit: "horizontal velocity",
    example: `import manyBody from "./package/src/manyBody.js";

export const run = (n: number) => {
  const nodes = [0, 1].map(index => ({ index, x: index, y: index, vx: 0, vy: 0 }));
  const force = manyBody().theta(0).strength(d => d.index === 0 ? 2 * n : -2 * n);
  force.initialize(nodes, () => 0.75);
  force(1);
  return nodes[0].vx;
};`,
    controls: `export const controls = () => { const nodes = [0, 1, 2].map(index => ({ index, x: index, y: index, vx: 0, vy: 0 })); const force = manyBody().strength(-2); force.initialize(nodes, () => 0.75); force(1); return nodes; };`,
    action: "ApplyOpposingForces",
    expected: "-n",
    samples: [
      [0, -1],
      [0, -2],
      [0, -3],
      [0, -4],
      [0, -5],
      [0, -6],
      [0, -7],
      [0, -8],
    ],
    fix: "Track whether each cell contains a particle with nonzero strength. Skip inactive cells and inspect the children when active strengths sum to zero. Coincident sources with zero total strength cancel unless the target's own strength must be excluded. If both random offsets are zero, use a small horizontal offset to avoid division by zero.",
    patch: `diff --git a/src/manyBody.js b/src/manyBody.js
index 746a0d0..b17a4a5 100644
--- a/src/manyBody.js
+++ b/src/manyBody.js
@@ -27,12 +27,14 @@ export default function() {
   }
\x20
   function accumulate(quad) {
-    var strength = 0, q, c, weight = 0, x, y, i;
+    var strength = 0, active = false, q, c, weight = 0, x, y, i;
\x20
     // For internal nodes, accumulate forces from child quadrants.
     if (quad.length) {
       for (x = y = i = 0; i < 4; ++i) {
-        if ((q = quad[i]) && (c = Math.abs(q.value))) {
+        if (!(q = quad[i]) || !q.active) continue;
+        active = true;
+        if (c = Math.abs(q.value)) {
           strength += q.value, weight += c, x += c * q.x, y += c * q.y;
         }
       }
@@ -45,15 +47,25 @@ export default function() {
       q = quad;
       q.x = q.data.x;
       q.y = q.data.y;
-      do strength += strengths[q.data.index];
-      while (q = q.next);
+      do {
+        c = strengths[q.data.index];
+        if (c) active = true;
+        strength += c;
+      } while (q = q.next);
     }
\x20
     quad.value = strength;
+    quad.active = active && !isNaN(strength);
   }
\x20
   function apply(quad, x1, _, x2) {
-    if (!quad.value) return true;
+    if (!quad.active) return true;
+    if (quad.value === 0) {
+      // Opposite strengths at different positions can exert a net force.
+      if (quad.length) return;
+      // Coincident sources cancel unless we exclude the target itself.
+      if (quad.x !== node.x || quad.y !== node.y || !strengths[node.index]) return true;
+    }
\x20
     var x = quad.x - node.x,
         y = quad.y - node.y,
@@ -80,6 +92,8 @@ export default function() {
     if (quad.data !== node || quad.next) {
       if (x === 0) x = jiggle(random), l += x * x;
       if (y === 0) y = jiggle(random), l += y * y;
+      // Both jiggles can be zero if the random source returns 0.5.
+      if (l === 0) x = 0.5e-6, l = x * x;
       if (l < distanceMin2) l = Math.sqrt(distanceMin2 * l);
     }
\x20
`,
  },
  {
    kind: "correctness",
    name: "d3-force",
    project: "d3-force",
    slug: "d3-force-coincident-leaf",
    file: "src/collide.js",
    line: 43,
    title: "A third point hides a collision between two circles",
    summary:
      "D3 stores nodes at identical coordinates in a linked list. The collision force reads only its first member. A point of radius zero at the front can leave two overlapping circles at rest.",
    workload:
      "Put two circles of radius `n` and a point of radius zero at the origin. Use the same small displacement for coincident coordinates. Apply one collision pass and round the distance between the circles' predicted centers.",
    calculation:
      "The point has zero weight and takes the whole correction when it touches a circle. The two equal circles share their own correction. Their predicted separation rounds to the sum of their radii, `2n`.",
    unit: "rounded separation",
    example: `import collide from "./package/src/collide.js";

export const run = (n: number) => {
  const nodes = [n, n, 0].map((radius, index) => ({ radius, index, x: 0, y: 0, vx: 0, vy: 0 }));
  const force = collide(d => d.radius);
  force.initialize(nodes, () => 0.75);
  force();
  const [a, b] = nodes;
  return Math.round(Math.hypot(a.vx - b.vx, a.vy - b.vy));
};`,
    controls: `export const controls = () => { const nodes = [0, 1].map(index => ({ index, x: index, y: index, vx: 0, vy: 0 })); const force = collide(1); force.initialize(nodes, () => 0.75); force(); return nodes; };`,
    action: "ResolveContact",
    expected: "2 * n",
    samples: [
      [0, 2],
      [0, 4],
      [0, 6],
      [0, 8],
      [0, 10],
      [0, 12],
      [0, 14],
      [0, 16],
    ],
    fix: "Walk the chain and test each pair once using its own radii. Store the largest radius for the bounding box test. The upstream ten-node fixture changes because the first pass now includes every coincident pair.",
    patch: `diff --git a/src/collide.js b/src/collide.js
--- a/src/collide.js
+++ b/src/collide.js
@@ -40,9 +40,12 @@ export default function(radius) {
     }
\x20
     function apply(quad, x0, y0, x1, y1) {
-      var data = quad.data, rj = quad.r, r = ri + rj;
-      if (data) {
-        if (data.index > node.index) {
+      var r = ri + quad.r, rj;
+      if (quad.data) {
+        for (; quad; quad = quad.next) {
+          var data = quad.data;
+          if (data.index <= node.index) continue;
+          rj = radii[data.index], r = ri + rj;
           var x = xi - data.x - data.vx,
               y = yi - data.y - data.vy,
               l = x * x + y * y;
@@ -63,7 +66,11 @@ export default function(radius) {
   }
\x20
   function prepare(quad) {
-    if (quad.data) return quad.r = radii[quad.data.index];
+    if (quad.data) {
+      var r = 0;
+      for (var leaf = quad; leaf; leaf = leaf.next) r = Math.max(r, radii[leaf.data.index]);
+      return quad.r = r;
+    }
     for (var i = quad.r = 0; i < 4; ++i) {
       if (quad[i] && quad[i].r > quad.r) {
         quad.r = quad[i].r;
diff --git a/test/collide-test.js b/test/collide-test.js
--- a/test/collide-test.js
+++ b/test/collide-test.js
@@ -47,5 +47,5 @@ it("forceCollide jiggles equal positions", () => {
 it("forceCollide jiggles in a reproducible way", () => {
   const nodes = Array.from({length:10}, () => ({x: 0, y: 0}));
   forceSimulation().nodes(nodes).force("collide", forceCollide()).stop().tick(50);
-  assertNodeEqual(nodes[0], {x: -5.371433857229194, y: -2.6644608278592576, index: 0, vy: 0, vx: 0});
+  assertNodeEqual(nodes[0], {x: -3.76892473677355, y: 3.080883253225983, index: 0, vy: 0, vx: 0});
 });
`,
  },
  {
    kind: "correctness",
    name: "d3-force",
    project: "d3-force",
    slug: "d3-force-radial-drift",
    file: "src/radial.js",
    line: 17,
    title: "A horizontal radial force moves a node vertically",
    summary:
      "The force substitutes a small positive value for each zero coordinate. A node directly to the right of the center gains vertical velocity, even when the radial direction is well defined.",
    workload:
      "Start a node one unit to the right of the origin. Target radius `n + 1` at full strength. Apply the force once and round the vertical velocity to millionths.",
    calculation:
      "Changing the radius should move the node along the horizontal line through the center. The vertical component of that displacement is zero for every target radius.",
    unit: "vertical velocity in millionths",
    example: `import radial from "./package/src/radial.js";

export const run = (n: number) => {
  const node = { x: 1, y: 0, vx: 0, vy: 0 };
  const force = radial(n + 1).strength(1);
  force.initialize([node]);
  force(1);
  return Math.round(node.vy * 1e6);
};`,
    controls: `export const controls = () => { const nodes = [0, 1].map(x => ({ x, y: x, vx: 0, vy: 0 })); const force = radial(2); force.initialize(nodes); force(1); return nodes; };`,
    action: "AdjustRadius",
    expected: "0",
    samples: [
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
    ],
    fix: "Keep the fallback direction only for a node at the center. Preserve a zero component whenever the other component already defines a direction.",
    patch: `diff --git a/src/radial.js b/src/radial.js
--- a/src/radial.js
+++ b/src/radial.js
@@ -13,9 +13,10 @@ export default function(radius, x, y) {
   function force(alpha) {
     for (var i = 0, n = nodes.length; i < n; ++i) {
       var node = nodes[i],
-          dx = node.x - x || 1e-6,
-          dy = node.y - y || 1e-6,
-          r = Math.sqrt(dx * dx + dy * dy),
+          dx = node.x - x,
+          dy = node.y - y;
+      if (dx === 0 && dy === 0) dx = dy = 1e-6;
+      var r = Math.sqrt(dx * dx + dy * dy),
           k = (radiuses[i] - r) * strengths[i] * alpha / r;
       node.vx += dx * k;
       node.vy += dy * k;
`,
  },
  {
    kind: "correctness",
    name: "d3-geo",
    project: "d3-geo",
    slug: "d3-geo-closing-arc",
    file: "src/length.js",
    line: 26,
    title: "A polygon perimeter is missing the closing arc",
    summary:
      "The GeoJSON stream omits the repeated last coordinate of each ring. The spherical length listener finishes the line without joining it to its first point. The result depends on where the ring starts.",
    workload:
      "Measure a triangle from the equator to the North Pole, back down a meridian `n` degrees east and along the equator to the starting point. Convert the result from radians to degrees.",
    calculation:
      "Each meridian contributes 90 degrees. The final arc on the equator adds `n` more. The documented perimeter is therefore `180 + n` degrees.",
    unit: "angular degrees",
    example: `import geoLength from "./package/src/length.js";

export const run = (n: number) => {
  const coordinates = [[[0, 0], [0, 90], [n, 0], [0, 0]]];
  return Math.round(geoLength({ type: "Polygon", coordinates }) * 180 / Math.PI);
};`,
    controls: `export const controls = () => [geoLength({ type: 'LineString', coordinates: [[0, 0], [5, 0]] }), geoLength({ type: 'Point', coordinates: [4, 1] })];`,
    action: "CloseSphericalRing",
    expected: "180 + n",
    samples: [
      [180, 181],
      [180, 182],
      [180, 183],
      [180, 184],
      [180, 185],
      [180, 186],
      [180, 187],
      [180, 188],
    ],
    fix: "Remember the first coordinate of each polygon ring and close it at line end. Leave ordinary lines open. The upstream perimeter fixtures also omit the last edge, so the diff includes their corrected spherical distances.",
    patch: `diff --git a/src/length.js b/src/length.js
--- a/src/length.js
+++ b/src/length.js
@@ -3,7 +3,8 @@ import {abs, atan2, cos, radians, sin, sqrt} from "./math.js";
 import noop from "./noop.js";
 import stream from "./stream.js";
\x20
-var lengthSum,
+var ring = false, firstLambda, firstPhi,
+    lengthSum,
     lambda0,
     sinPhi0,
     cosPhi0;
@@ -13,8 +14,8 @@ var lengthStream = {
   point: noop,
   lineStart: lengthLineStart,
   lineEnd: noop,
-  polygonStart: noop,
-  polygonEnd: noop
+  polygonStart: function() { ring = true; },
+  polygonEnd: function() { ring = false; }
 };
\x20
 function lengthLineStart() {
@@ -23,10 +24,12 @@ function lengthLineStart() {
 }
\x20
 function lengthLineEnd() {
+  if (ring && lengthStream.point === lengthPoint) lengthPoint(firstLambda, firstPhi);
   lengthStream.point = lengthStream.lineEnd = noop;
 }
\x20
 function lengthPointFirst(lambda, phi) {
+  if (ring) firstLambda = lambda, firstPhi = phi;
   lambda *= radians, phi *= radians;
   lambda0 = lambda, sinPhi0 = sin(phi), cosPhi0 = cos(phi);
   lengthStream.point = lengthPoint;
diff --git a/test/length-test.js b/test/length-test.js
--- a/test/length-test.js
+++ b/test/length-test.js
@@ -20,16 +20,16 @@ it("geoLength(MultiLineString) returns the sum of its great-arc segments", () =>
 });
\x20
 it("geoLength(Polygon) returns the length of its perimeter", () => {
-  assertInDelta(geoLength({type: "Polygon", coordinates: [[[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]]]}), 0.157008, 1e-6);
+  assertInDelta(geoLength({type: "Polygon", coordinates: [[[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]]]}), 0.209367736482, 1e-6);
 });
\x20
 it("geoLength(Polygon) returns the length of its perimeter, including holes", () => {
-  assertInDelta(geoLength({type: "Polygon", coordinates: [[[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]]}), 0.209354, 1e-6);
+  assertInDelta(geoLength({type: "Polygon", coordinates: [[[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]], [[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]]}), 0.279167615930, 1e-6);
 });
\x20
 it("geoLength(MultiPolygon) returns the summed length of the perimeters", () => {
-  assertInDelta(geoLength({type: "MultiPolygon", coordinates: [[[[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]]]]}), 0.157008, 1e-6);
-  assertInDelta(geoLength({type: "MultiPolygon", coordinates: [[[[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]]], [[[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]]]}), 0.209354, 1e-6);
+  assertInDelta(geoLength({type: "MultiPolygon", coordinates: [[[[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]]]]}), 0.209367736482, 1e-6);
+  assertInDelta(geoLength({type: "MultiPolygon", coordinates: [[[[0, 0], [3, 0], [3, 3], [0, 3], [0, 0]]], [[[1, 1], [2, 1], [2, 2], [1, 2], [1, 1]]]]}), 0.279167615930, 1e-6);
 });
\x20
 it("geoLength(FeatureCollection) returns the sum of its features’ lengths", () => {
`,
  },
  {
    kind: "correctness",
    name: "d3-geo",
    project: "d3-geo",
    slug: "d3-geo-same-meridian",
    file: "src/distance.js",
    line: 9,
    title: "A point at 180° east fails to match 180° west",
    summary:
      "The great-circle calculation evaluates the sine of one full turn. Floating-point rounding leaves a tiny positive distance, which makes the point containment check return false.",
    workload:
      "Place a point at 180 degrees east and latitude `n`. Check containment at the same latitude and 180 degrees west. Record one for a match.",
    calculation:
      "The two longitudes identify the same meridian. With identical latitudes, the coordinates describe the same point on the sphere.",
    unit: "contained points",
    example: `import contains from "./package/src/contains.js";

export const run = (n: number) => Number(contains({ type: "Point", coordinates: [180, n] }, [-180, n]));`,
    controls: `export const controls = () => [contains({ type: 'Point', coordinates: [180, 1] }, [-179.99, 1]), contains({ type: 'Point', coordinates: [0, 0] }, [0, 0])];`,
    action: "CompareMeridians",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Return zero for equal latitudes separated by an exact whole number of turns. This fixes the equality test without making nearby distinct points coincide.",
    patch: `diff --git a/src/distance.js b/src/distance.js
--- a/src/distance.js
+++ b/src/distance.js
@@ -4,6 +4,7 @@ var coordinates = [null, null],
     object = {type: "LineString", coordinates: coordinates};
\x20
 export default function(a, b) {
+  if (a[1] === b[1] && (a[0] - b[0]) % 360 === 0) return 0;
   coordinates[0] = a;
   coordinates[1] = b;
   return length(object);
`,
  },
  {
    kind: "correctness",
    name: "d3-interpolate",
    project: "d3-interpolate",
    slug: "d3-interpolate-long-zoom",
    file: "src/zoom.js",
    line: 45,
    title: "A long pan receives an infinite zoom duration",
    summary:
      "At large separations the square root of `b² + 1` rounds to `b`. Subtracting the two gives zero and taking its logarithm gives negative infinity.",
    workload:
      "Move a unit-width viewport horizontally by `10^(n + 2)` units without changing its final width. Record whether the suggested duration is finite and positive.",
    calculation:
      "For equal widths the duration depends on the inverse hyperbolic sine of a finite positive distance. That value is finite, positive and grows logarithmically.",
    unit: "finite positive durations",
    example: `import zoom from "./package/src/zoom.js";

export const run = (n: number) => {
  const move = zoom([0, 0, 1], [10 ** (n + 2), 0, 1]);
  return Number(Number.isFinite(move.duration) && move.duration > 0);
};`,
    controls: `export const controls = () => zoom([2, 3, 2], [2, 3, 10])(0.5);`,
    action: "SetZoomDuration",
    expected: "1",
    samples: [
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Use the identity `log(sqrt(1 + b²) − b) = -asinh(b)` to avoid subtracting nearly equal terms. Leave the path for coincident centers intact.",
    patch: `diff --git a/src/zoom.js b/src/zoom.js
--- a/src/zoom.js
+++ b/src/zoom.js
@@ -42,8 +42,8 @@ export default (function zoomRho(rho, rho2, rho4) {
       var d1 = Math.sqrt(d2),
           b0 = (w1 * w1 - w0 * w0 + rho4 * d2) / (2 * w0 * rho2 * d1),
           b1 = (w1 * w1 - w0 * w0 - rho4 * d2) / (2 * w1 * rho2 * d1),
-          r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0),
-          r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
+          r0 = -Math.asinh(b0),
+          r1 = -Math.asinh(b1);
       S = (r1 - r0) / rho;
       i = function(t) {
         var s = t * S,
`,
  },
  {
    kind: "correctness",
    name: "d3-path",
    project: "d3-path",
    slug: "d3-path-implicit-start",
    file: "src/path.js",
    line: 132,
    title: "Closing an arc loses the start of the path",
    summary:
      "An arc on an empty path writes an SVG move command without saving the subpath origin. Closing it restores a null cursor. The next arc starts a disconnected path.",
    workload:
      "Draw a semicircle of radius `n`, close it, then draw a second arc that begins at the original point. Count the move commands in the serialized path.",
    calculation:
      "Closing a subpath leaves the cursor at the first point. The next arc starts there, so only the first arc should emit a move.",
    unit: "move commands",
    example: `import { path, pathRound } from "./package/src/path.js";

export const run = (n: number) => {
  const p = path();
  p.arc(0, 0, n, 0, Math.PI);
  p.closePath();
  p.arc(0, 0, n, 0, Math.PI / 2);
  return p.toString().split("M").length - 1;
};`,
    controls: `export const controls = () => {
  const p = path();
  p.moveTo(2, 4);
  p.arcTo(10, 4, 10, 6, 1);
  p.arc(10, 5, 3, 0, Math.PI);
  p.closePath();
  return p.toString();
};`,
    action: "CloseArcSubpath",
    expected: "1",
    samples: [
      [2, 1],
      [2, 1],
      [2, 1],
      [2, 1],
      [2, 1],
      [2, 1],
      [2, 1],
      [2, 1],
    ],
    fix: "Use the existing move and line methods for implicit commands. They update the cursor even when the arc has no sweep, and both arc entry points now remember the subpath start.",
    patch: `diff --git a/src/path.js b/src/path.js
--- a/src/path.js
+++ b/src/path.js
@@ -81,7 +81,7 @@ export class Path {
\x20
     // Is this path empty? Move to (x1,y1).
     if (this._x1 === null) {
-      this._append\`M\${this._x1 = x1},\${this._y1 = y1}\`;
+      this.moveTo(x1, y1);
     }
\x20
     // Or, is (x1,y1) coincident with (x0,y0)? Do nothing.
@@ -129,12 +129,12 @@ export class Path {
\x20
     // Is this path empty? Move to (x0,y0).
     if (this._x1 === null) {
-      this._append\`M\${x0},\${y0}\`;
+      this.moveTo(x0, y0);
     }
\x20
     // Or, is (x0,y0) not coincident with the previous point? Line to (x0,y0).
     else if (Math.abs(this._x1 - x0) > epsilon || Math.abs(this._y1 - y0) > epsilon) {
-      this._append\`L\${x0},\${y0}\`;
+      this.lineTo(x0, y0);
     }
\x20
     // Is this arc empty? We’re done.
`,
  },
  {
    kind: "correctness",
    name: "d3-path",
    project: "d3-path",
    slug: "d3-path-reverse-midpoint",
    file: "src/path.js",
    line: 158,
    title: "Rounding a counterclockwise arc moves its midpoint by a pixel",
    summary:
      "When the two ends of a large arc round to the same point, D3 splits it into two arcs. It adds the half angle even for a counterclockwise sweep, putting the join on the wrong side of the circle's midpoint.",
    workload:
      "Use a radius of `10n`, a center at y = 0.25 and an almost complete counterclockwise turn. Round to whole pixels and read the first arc's final y coordinate.",
    calculation:
      "The midpoint angle is `−π − 0.05 / radius`. Its y coordinate is about 0.30, which rounds to zero. Adding the half angle instead gives about 0.70.",
    unit: "midpoint y coordinate",
    example: `import { path, pathRound } from "./package/src/path.js";

export const run = (n: number) => {
  const p = pathRound(0);
  const radius = 10 * n;
  p.arc(0, 0.25, radius, -0.25 / radius, 0.15 / radius - 2 * Math.PI, true);
  return Number(p.toString().split("A")[1].split(",").at(-1));
};`,
    controls: `export const controls = () => {
  const p = path();
  p.moveTo(2, 4);
  p.arcTo(10, 4, 10, 6, 1);
  p.arc(10, 5, 3, 0, Math.PI);
  p.closePath();
  return p.toString();
};`,
    action: "SplitReverseArc",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Use the sweep direction when stepping halfway from the start angle. Leave clockwise paths and arcs with distinct rounded endpoints unchanged.",
    patch: `diff --git a/src/path.js b/src/path.js
--- a/src/path.js
+++ b/src/path.js
@@ -155,7 +155,7 @@ export class Path {
       const y1 = y + r * Math.sin(a1);
       if (da >= pi && this._equal(x0, y0, x1, y1)) {
         da /= 2;
-        let a00 = a0 + da;
+        let a00 = a0 + (ccw ? -da : da);
         this._append\`A\${r},\${r},0,\${+(da >= pi)},\${cw},\${x + r * Math.cos(a00)},\${y + r * Math.sin(a00)}\`;
       }
       this._append\`A\${r},\${r},0,\${+(da >= pi)},\${cw},\${this._x1 = x1},\${this._y1 = y1}\`;
`,
  },
  {
    kind: "correctness",
    name: "d3-path",
    project: "d3-path",
    slug: "d3-path-short-tangent",
    file: "src/path.js",
    line: 88,
    title: "A short horizontal approach makes a right angle disappear",
    summary:
      "`arcTo` compares a squared distance to a linear tolerance. An approach of 0.0008 units counts as a coincident point even though it is 800 times the coordinate tolerance.",
    workload:
      "Approach a right angle along a horizontal line of length `n / 10000`. Set the radius to half that length and the outgoing leg to one unit. Count circular arc commands.",
    calculation:
      "The legs are perpendicular and both are longer than the radius. The two tangent points are distinct, so the path needs one arc.",
    unit: "arc commands",
    example: `import { path, pathRound } from "./package/src/path.js";

export const run = (n: number) => {
  const p = path();
  const length = n / 10000;
  p.moveTo(0, 0);
  p.arcTo(length, 0, length, 1, length / 2);
  return p.toString().split("A").length - 1;
};`,
    controls: `export const controls = () => {
  const p = path();
  p.moveTo(2, 4);
  p.arcTo(10, 4, 10, 6, 1);
  p.arc(10, 5, 3, 0, Math.PI);
  p.closePath();
  return p.toString();
};`,
    action: "RoundShortCorner",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Square the coordinate tolerance before comparing it with the squared distance. Exact repeats still take the coincident-point branch.",
    patch: `diff --git a/src/path.js b/src/path.js
--- a/src/path.js
+++ b/src/path.js
@@ -85,7 +85,7 @@ export class Path {
     }
\x20
     // Or, is (x1,y1) coincident with (x0,y0)? Do nothing.
-    else if (!(l01_2 > epsilon));
+    else if (!(l01_2 > epsilon * epsilon));
\x20
     // Or, are (x0,y0), (x1,y1) and (x2,y2) collinear?
     // Equivalently, is (x1,y1) coincident with (x2,y2)?
`,
  },
  {
    kind: "correctness",
    name: "d3-polygon",
    project: "d3-polygon",
    slug: "d3-polygon-offset-rectangle",
    file: "src/area.js",
    line: 11,
    title: "A small rectangle far from the origin loses its area",
    summary:
      "The shoelace sum subtracts products of absolute coordinates. For a rectangle near one billion, the products round to multiples of 128, erasing differences as small as one square unit.",
    workload:
      "Place a one-unit-high rectangle of width `n` at (10⁹, 10⁹). Read the signed area with the vertices ordered for a positive result.",
    calculation:
      "Moving a rectangle preserves its area. The product of its side lengths is `n` for all eight widths.",
    unit: "square units",
    example: `import area from "./package/src/area.js";

export const run = (n: number) => {
  const x = 1e9;
  return area([[x, x], [x, x + 1], [x + n, x + 1], [x + n, x]]);
};`,
    controls: `export const controls = () => [area([]), area([[1, 1], [3, 2], [2, 3]]), area([[0, 0], [0, 1], [1, 1], [0, 0]])];`,
    action: "TranslateRectangle",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Shift the coordinates to the first vertex before multiplying. The centroid calculation uses the same determinant, so shift it too and add the origin back to the final center.",
    patch: `diff --git a/src/area.js b/src/area.js
--- a/src/area.js
+++ b/src/area.js
@@ -3,12 +3,13 @@ export default function(polygon) {
       n = polygon.length,
       a,
       b = polygon[n - 1],
+      x = n && +polygon[0][0], y = n && +polygon[0][1],
       area = 0;
\x20
   while (++i < n) {
     a = b;
     b = polygon[i];
-    area += a[1] * b[0] - a[0] * b[1];
+    area += (a[1] - y) * (b[0] - x) - (a[0] - x) * (b[1] - y);
   }
\x20
   return area / 2;
diff --git a/src/centroid.js b/src/centroid.js
--- a/src/centroid.js
+++ b/src/centroid.js
@@ -1,6 +1,7 @@
 export default function(polygon) {
   var i = -1,
       n = polygon.length,
+      dx = n && +polygon[0][0], dy = n && +polygon[0][1],
       x = 0,
       y = 0,
       a,
@@ -11,10 +12,11 @@ export default function(polygon) {
   while (++i < n) {
     a = b;
     b = polygon[i];
-    k += c = a[0] * b[1] - b[0] * a[1];
-    x += (a[0] + b[0]) * c;
-    y += (a[1] + b[1]) * c;
+    var ax = a[0] - dx, ay = a[1] - dy, bx = b[0] - dx, by = b[1] - dy;
+    k += c = ax * by - bx * ay;
+    x += (ax + bx) * c;
+    y += (ay + by) * c;
   }
\x20
-  return k *= 3, [x / k, y / k];
+  return k *= 3, [dx + x / k, dy + y / k];
 }
`,
  },
  {
    kind: "correctness",
    name: "d3-polygon",
    project: "d3-polygon",
    slug: "d3-polygon-ray-crossing",
    file: "src/contains.js",
    line: 11,
    title: "A diagonal edge counts a point outside a triangle as inside",
    summary:
      "Multiplying the horizontal span by the vertical offset can overflow before division by the edge height. The intersection appears infinitely far to the right even when both endpoints are finite.",
    workload:
      "Test a right triangle with legs `10²⁰⁰`. Place the query at 60% of the height and `50 + n` percent of the width. Record one when the query is inside.",
    calculation:
      "At this height the diagonal crosses at 40% of the width. Every query lies farther right, so a rightward ray crosses no edge.",
    unit: "inside results",
    example: `import contains from "./package/src/contains.js";

export const run = (n: number) => {
  const side = 1e200;
  const triangle = [[0, 0], [side, 0], [0, side]];
  return Number(contains(triangle, [side * ((50 + n) / 100), side * 0.6]));
};`,
    controls: `export const controls = () => [contains([[0, 0], [5, 0], [0, 5]], [1, 1]), contains([[0, 0], [0, 5], [5, 0]], [6, 1])];`,
    action: "CrossPolygonRay",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Find the fraction along the crossing edge first. That fraction lies between zero and one, so multiplying by the width keeps the intermediate value within the span.",
    patch: `diff --git a/src/contains.js b/src/contains.js
--- a/src/contains.js
+++ b/src/contains.js
@@ -8,7 +8,7 @@ export default function(polygon, point) {
\x20
   for (var i = 0; i < n; ++i) {
     p = polygon[i], x1 = p[0], y1 = p[1];
-    if (((y1 > y) !== (y0 > y)) && (x < (x0 - x1) * (y - y1) / (y0 - y1) + x1)) inside = !inside;
+    if (((y1 > y) !== (y0 > y)) && (x < (x0 - x1) * ((y - y1) / (y0 - y1)) + x1)) inside = !inside;
     x0 = x1, y0 = y1;
   }
\x20
`,
  },
  {
    kind: "correctness",
    name: "d3-scale",
    project: "d3-scale",
    slug: "d3-scale-date-endpoints",
    file: "src/sequential.js",
    line: 39,
    title: "Reading a sequential date range returns its end twice",
    summary:
      "Date interpolation reuses a single Date object. The range getter stores that reference at the start, then mutates it by requesting the end.",
    workload:
      "Give a sequential scale the dates at zero and `n` milliseconds after the epoch. Subtract the first returned timestamp from the second.",
    calculation:
      "Reading back the two endpoints should preserve the interval between them. The dates are `n` milliseconds apart.",
    unit: "elapsed milliseconds",
    example: `import sequential from "./package/src/sequential.js";

export const run = (n: number) => {
  const scale = sequential().range([new Date(0), new Date(n)]);
  const endpoints = scale.range();
  return +endpoints[1] - +endpoints[0];
};`,
    controls: `export const controls = () => [sequential().range([2, 8]).range(), sequential(x => x * x).range()];`,
    action: "ReadDateRange",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Copy each Date as soon as the interpolator returns it. This protects the first sample from the second call and both endpoints from later scale evaluations. Other return types keep their identity.",
    patch: `diff --git a/src/sequential.js b/src/sequential.js
--- a/src/sequential.js
+++ b/src/sequential.js
@@ -36,7 +36,16 @@ function transformer() {
   function range(interpolate) {
     return function(_) {
       var r0, r1;
-      return arguments.length ? ([r0, r1] = _, interpolator = interpolate(r0, r1), scale) : [interpolator(0), interpolator(1)];
+      if (arguments.length) {
+        [r0, r1] = _;
+        interpolator = interpolate(r0, r1);
+        return scale;
+      }
+      const sample = t => {
+        const value = interpolator(t);
+        return value instanceof Date ? new Date(+value) : value;
+      };
+      return [sample(0), sample(1)];
     };
   }
\x20
`,
  },
  {
    kind: "correctness",
    name: "d3-scale",
    project: "d3-scale",
    slug: "d3-scale-descending-stops",
    file: "src/continuous.js",
    line: 41,
    title: "Reversing a descending scale paired an extra stop with an output",
    summary:
      "When the descending domain had four stops and the range had three, the scale mapped `n` to `20` instead of `10`. It reversed both arrays before dropping the extra stop.",
    workload:
      "Pair descending domain stops `[3n, 2n, n, 0]` with outputs `[30, 20, 10]`. Read the output for the last matched stop, `n`.",
    calculation:
      "The [linear scale documentation](https://d3js.org/d3-scale/linear#linear_domain) limits the number of pairs to the shorter array length. The third pair is `(n, 10)`. Reversing the full arrays pairs `0` with `10` and `n` with `20`.",
    unit: "mapped value",
    example: `import linear from "./package/src/linear.js";

export const run = (n: number) => linear([3 * n, 2 * n, n, 0], [30, 20, 10])(n);`,
    controls: `export const controls = () => [linear([3, 2, 1], [30, 20, 10])(2), linear([1, 2, 3, 4], [0, 3, 6])(2)];`,
    action: "ReverseScaleStops",
    expected: "10",
    samples: [
      [20, 10],
      [20, 10],
      [20, 10],
      [20, 10],
      [20, 10],
      [20, 10],
      [20, 10],
      [20, 10],
    ],
    fix: "Take the paired prefix of each array before reversing it. Keep the complete domain and range in the scale's public getters.",
    patch: `diff --git a/src/continuous.js b/src/continuous.js
--- a/src/continuous.js
+++ b/src/continuous.js
@@ -38,8 +38,8 @@ function polymap(domain, range, interpolate) {
\x20
   // Reverse descending domains.
   if (domain[j] < domain[0]) {
-    domain = domain.slice().reverse();
-    range = range.slice().reverse();
+    domain = domain.slice(0, j + 1).reverse();
+    range = range.slice(0, j + 1).reverse();
   }
\x20
   while (++i < j) {
`,
  },
  {
    kind: "correctness",
    name: "d3-scale",
    project: "d3-scale",
    slug: "d3-scale-one-bucket",
    file: "src/quantize.js",
    line: 35,
    title: "invertExtent returned an undefined upper bound for a single bucket",
    summary:
      "With only one output value, a quantize scale has no internal thresholds. `invertExtent` still reads the first threshold and returns `undefined` for the upper bound.",
    workload:
      "Set the numeric domain to `[0, n]` and map every value to a single label. Read the upper bound for that label and report `-1` if it is missing.",
    calculation:
      "A [quantize scale](https://d3js.org/d3-scale/quantize#quantize_range) with one label has one bucket covering the whole domain. Its upper endpoint is `n`.",
    unit: "upper bound",
    example: `import quantize from "./package/src/quantize.js";

export const run = (n: number) => quantize().domain([0, n]).range(["all"]).invertExtent("all")[1] ?? -1;`,
    controls: `export const controls = () => [0, 1, 2, 3].map(value => quantize().domain([0, 9]).range([0, 1, 2]).invertExtent(value));`,
    action: "InvertSingleBucket",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Use the domain maximum for the first bucket when no threshold exists. Keep `[NaN, NaN]` for unknown labels and preserve the boundaries for multiple buckets.",
    patch: `diff --git a/src/quantize.js b/src/quantize.js
--- a/src/quantize.js
+++ b/src/quantize.js
@@ -32,7 +32,7 @@ export default function quantize() {
   scale.invertExtent = function(y) {
     var i = range.indexOf(y);
     return i < 0 ? [NaN, NaN]
-        : i < 1 ? [x0, domain[0]]
+        : i < 1 ? [x0, n ? domain[0] : x1]
         : i >= n ? [domain[n - 1], x1]
         : [domain[i - 1], domain[i]];
   };
`,
  },
  {
    kind: "correctness",
    name: "d3-shape",
    project: "d3-shape",
    slug: "d3-shape-area-edge",
    file: "src/area.js",
    line: 96,
    title: "A line derived from an area jumps to the vertical axis",
    summary:
      "The default area reuses each point's x coordinate on both edges. Asking for its second x line passes a null accessor to the line generator, which turns it into a constant zero.",
    workload:
      "Draw the boundary of an area with a first sample at x = `n`. Read the x coordinate of the first move in the SVG path returned by `lineX1`.",
    calculation:
      "With no separate `x1` accessor, the area draws the edge at `x0`. Its line should start at the same horizontal position as the sample.",
    unit: "first x coordinate",
    example: `import area from "./package/src/area.js";

export const run = (n: number) => {
  const path = area().lineX1()([[n, 7], [n + 1, 10]]);
  return Number(path.slice(1).split(",")[0]);
};`,
    controls: `export const controls = () => [area().x1(5).lineX1()([[2, 9]]), area().y1(4).lineY1()([[1, 1]]), area().lineX0()([[2, 1]])];`,
    action: "DrawAreaEdge",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Apply the same fallback as the area renderer on each axis. Keep the separate accessor when the caller supplied one.",
    patch: `diff --git a/src/area.js b/src/area.js
--- a/src/area.js
+++ b/src/area.js
@@ -89,11 +89,11 @@ export default function(x0, y0, y1) {
   };
\x20
   area.lineY1 = function() {
-    return arealine().x(x0).y(y1);
+    return arealine().x(x0).y(y1 || y0);
   };
\x20
   area.lineX1 = function() {
-    return arealine().x(x1).y(y0);
+    return arealine().x(x1 || x0).y(y0);
   };
\x20
   area.defined = function(_) {
`,
  },
  {
    kind: "correctness",
    name: "d3-shape",
    project: "d3-shape",
    slug: "d3-shape-slice-span",
    file: "src/pie.js",
    line: 41,
    title: "A pie made of equal finite values collapses to zero degrees",
    summary:
      "Adding two of the largest finite numbers produces infinity. The pie layout divides the requested angle by that sum, so every slice receives an angle of zero.",
    workload:
      "Draw `n + 1` equal slices with the largest finite JavaScript number as each value. Convert the final end angle to degrees and round to the nearest degree.",
    calculation:
      "All values are positive and equal. Together the slices must cover the default full turn, regardless of how large one value is.",
    unit: "degrees covered",
    example: `import pie from "./package/src/pie.js";

export const run = (n: number) => {
  const slices = pie()(Array(n + 1).fill(Number.MAX_VALUE));
  return Math.round(slices[n].endAngle * 180 / Math.PI);
};`,
    controls: `export const controls = () => [pie()([2, 5, 3]), pie().padAngle(0.2)([0, 3, -1]), pie()([])];`,
    action: "DividePie",
    expected: "360",
    samples: [
      [0, 360],
      [0, 360],
      [0, 360],
      [0, 360],
      [0, 360],
      [0, 360],
      [0, 360],
      [0, 360],
    ],
    fix: "Recompute an overflowing sum in units of the largest finite number. Use the same scale for each slice angle and keep the original values for sorting and for the returned data.",
    patch: `diff --git a/src/pie.js b/src/pie.js
--- a/src/pie.js
+++ b/src/pie.js
@@ -18,6 +18,7 @@ export default function() {
         j,
         k,
         sum = 0,
+        scale = 1,
         index = new Array(n),
         arcs = new Array(n),
         a0 = +startAngle.apply(this, arguments),
@@ -33,13 +34,18 @@ export default function() {
       }
     }
\x20
+    if (sum === Infinity) {
+      scale = Number.MAX_VALUE;
+      for (i = 0, sum = 0; i < n; ++i) if (arcs[i] > 0) sum += arcs[i] / scale;
+    }
+
     // Optionally sort the arcs by previously-computed values or by data.
     if (sortValues != null) index.sort(function(i, j) { return sortValues(arcs[i], arcs[j]); });
     else if (sort != null) index.sort(function(i, j) { return sort(data[i], data[j]); });
\x20
     // Compute the arcs! They are stored in the original data's order.
     for (i = 0, k = sum ? (da - n * pa) / sum : 0; i < n; ++i, a0 = a1) {
-      j = index[i], v = arcs[j], a1 = a0 + (v > 0 ? v * k : 0) + pa, arcs[j] = {
+      j = index[i], v = arcs[j], a1 = a0 + (v > 0 ? v / scale * k : 0) + pa, arcs[j] = {
         data: data[j],
         index: i,
         value: v,
`,
  },
  {
    kind: "correctness",
    name: "d3-time",
    project: "d3-time",
    slug: "d3-time-first-instant",
    file: "src/interval.js",
    line: 14,
    title: "A range loses its first millisecond at the start of JavaScript time",
    summary:
      "The ceiling calculation subtracts one millisecond before finding the next boundary. At the earliest representable instant the subtraction creates an invalid date, so even a nonempty range returns no entries.",
    workload:
      "Start at JavaScript's minimum timestamp and request the next `n` milliseconds with an exclusive stop. Count the dates in the range.",
    calculation:
      "The starting instant is already on a millisecond boundary. A half-open interval of length `n` milliseconds contains exactly `n` such instants.",
    unit: "dates returned",
    example: `import { millisecond } from "./package/src/millisecond.js";

export const run = (n: number) => {
  const start = -8640000000000000;
  return millisecond.range(start, start + n).length;
};`,
    controls: `export const controls = () => [millisecond.range(-2, 2), millisecond.range(2, 2), millisecond.ceil(new Date(0)), millisecond.ceil(new Date(NaN))];`,
    action: "CeilFirstInstant",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Check the minimum instant for an exact boundary before attempting subtraction. A minimum date that is also a boundary is its own ceiling.",
    patch: `diff --git a/src/interval.js b/src/interval.js
--- a/src/interval.js
+++ b/src/interval.js
@@ -11,6 +11,10 @@ export function timeInterval(floori, offseti, count, field) {
   };
\x20
   interval.ceil = (date) => {
+    if (+date === -8640000000000000) {
+      const boundary = interval.floor(date);
+      if (+boundary === +date) return boundary;
+    }
     return floori(date = new Date(date - 1)), offseti(date, 1), floori(date), date;
   };
\x20
`,
  },
  {
    kind: "correctness",
    name: "d3-time-format",
    project: "d3-time-format",
    slug: "d3-time-format-czech-july",
    file: "src/locale.js",
    line: 405,
    title: "A Czech date in July fails to parse",
    summary:
      "The Czech name for June, `červen`, is a prefix of July, `červenec`. The parser accepts June as soon as it matches, leaving the final two letters where it expects a space.",
    workload:
      "Format July `n` in the Czech locale shipped with the package, then parse the text with the same month, day and year directives. Return the one-based month or zero if parsing failed.",
    calculation:
      "The formatter emitted the full name for July. Reading that name back must produce the seventh month, including when an earlier month shares its prefix.",
    unit: "month number",
    example: `import locale from "./package/locale/cs-CZ.json";
import formatLocale from "./package/src/locale.js";

const cs = formatLocale(locale);
const pattern = "%B %d %Y";

export const run = (n: number) => {
  const text = cs.utcFormat(pattern)(new Date(Date.UTC(2024, 6, n)));
  const parsed = cs.utcParse(pattern)(text);
  return parsed ? parsed.getUTCMonth() + 1 : 0;
};`,
    controls: `export const controls = () => [cs.utcParse(pattern)('červen 03 2024'), cs.utcParse(pattern)('srpen 05 2024'), cs.utcParse(pattern)('unknown 01 2024')];`,
    action: "MatchMonthName",
    expected: "7",
    samples: [
      [0, 7],
      [0, 7],
      [0, 7],
      [0, 7],
      [0, 7],
      [0, 7],
      [0, 7],
      [0, 7],
    ],
    fix: "Try longer names first so a shorter alternative cannot consume their prefix. Sort a copy and keep the locale's original month order for the lookup.",
    patch: `diff --git a/src/locale.js b/src/locale.js
--- a/src/locale.js
+++ b/src/locale.js
@@ -402,7 +402,7 @@ function requote(s) {
 }
\x20
 function formatRe(names) {
-  return new RegExp("^(?:" + names.map(requote).join("|") + ")", "i");
+  return new RegExp("^(?:" + names.slice().sort((a, b) => b.length - a.length).map(requote).join("|") + ")", "i");
 }
\x20
 function formatLookup(names) {
`,
  },
  {
    kind: "correctness",
    name: "d3-time-format",
    project: "d3-time-format",
    slug: "d3-time-format-early-leap-day",
    file: "src/locale.js",
    line: 25,
    title: "Leap day in year 0004 turns into March 1",
    summary:
      "To avoid the 1900 offset for two-digit years, the parser first builds the date in year −1. That year has no February 29. Changing the year afterwards preserves the normalized date of March 1.",
    workload:
      "Parse February 29 of year `4n` in UTC, using four digits for the year. Read the day of the month from the returned date.",
    calculation:
      "Years 4 through 32 at four-year intervals are leap years. The requested date is valid, so each result must have day number 29.",
    unit: "day of month",
    example: `import { utcParse } from "./package/src/index.js";

export const run = (n: number) => {
  const year = String(4 * n).padStart(4, "0");
  return utcParse("%Y-%m-%d")(year + "-02-29").getUTCDate();
};`,
    controls: `export const controls = () => [utcParse('%Y-%m-%d')('0099-06-05'), utcParse('%Y-%m-%d')('1900-02-28'), utcParse('%Y-%m-%d')('2000-02-29')];`,
    action: "ParseEarlyYear",
    expected: "29",
    samples: [
      [1, 29],
      [1, 29],
      [1, 29],
      [1, 29],
      [1, 29],
      [1, 29],
      [1, 29],
      [1, 29],
    ],
    fix: "Construct the date one 400-year Gregorian cycle later, then subtract that cycle from the normalized year. This preserves leap days and any year change caused by a timezone offset.",
    patch: `diff --git a/src/locale.js b/src/locale.js
--- a/src/locale.js
+++ b/src/locale.js
@@ -13,8 +13,8 @@ import {
\x20
 function localDate(d) {
   if (0 <= d.y && d.y < 100) {
-    var date = new Date(-1, d.m, d.d, d.H, d.M, d.S, d.L);
-    date.setFullYear(d.y);
+    var date = new Date(d.y + 400, d.m, d.d, d.H, d.M, d.S, d.L);
+    date.setFullYear(date.getFullYear() - 400);
     return date;
   }
   return new Date(d.y, d.m, d.d, d.H, d.M, d.S, d.L);
@@ -22,8 +22,8 @@ function localDate(d) {
\x20
 function utcDate(d) {
   if (0 <= d.y && d.y < 100) {
-    var date = new Date(Date.UTC(-1, d.m, d.d, d.H, d.M, d.S, d.L));
-    date.setUTCFullYear(d.y);
+    var date = new Date(Date.UTC(d.y + 400, d.m, d.d, d.H, d.M, d.S, d.L));
+    date.setUTCFullYear(date.getUTCFullYear() - 400);
     return date;
   }
   return new Date(Date.UTC(d.y, d.m, d.d, d.H, d.M, d.S, d.L));
`,
  },
  {
    kind: "correctness",
    name: "d3-time-format",
    project: "d3-time-format",
    slug: "d3-time-format-negative-timestamps",
    file: "src/locale.js",
    line: 503,
    title: "The Unix timestamp parser rejected dates before 1970",
    summary:
      "The formatter writes a minus sign for timestamps before the Unix epoch. The `%s` and `%Q` parsers both use the unsigned pattern for calendar fields and stop at that sign.",
    workload:
      "Format the instant `n` milliseconds before the epoch with `%Q`. Parse the resulting string and return the recovered timestamp, using zero for a parse failure.",
    calculation:
      "The [timestamp parser](https://d3js.org/d3-time-format#locale_parse) should recover the signed number of milliseconds since the epoch. For this instant, the result is `-n`.",
    unit: "milliseconds since 1970",
    example: `import { utcFormat, utcParse } from "./package/src/index.js";

export const run = (n: number) => {
  const text = utcFormat("%Q")(new Date(-n));
  const parsed = utcParse("%Q")(text);
  return parsed ? parsed.getTime() : 0;
};`,
    controls: `export const controls = () => [utcParse('%Q')('0'), utcParse('%s')('42'), utcParse('%s')('no'), utcParse('%m')('-1')];`,
    action: "ReadUnixTime",
    expected: "0 - n",
    samples: [
      [0, -1],
      [0, -2],
      [0, -3],
      [0, -4],
      [0, -5],
      [0, -6],
      [0, -7],
      [0, -8],
    ],
    fix: "Allow a leading minus sign for seconds and milliseconds since the epoch. Keep rejecting a leading plus sign. Calendar fields still use the unsigned pattern.",
    patch: `diff --git a/src/locale.js b/src/locale.js
--- a/src/locale.js
+++ b/src/locale.js
@@ -387,6 +387,7 @@ export default function formatLocale(locale) {
\x20
 var pads = {"-": "", "_": " ", "0": "0"},
     numberRe = /^\\s*\\d+/, // note: ignores next directive
+    timestampRe = /^\\s*-?\\d+/,
     percentRe = /^%/,
     requoteRe = /[\\\\^$*+?|[\\]().{}]/g;
\x20
@@ -500,12 +501,12 @@ function parseLiteralPercent(d, string, i) {
 }
\x20
 function parseUnixTimestamp(d, string, i) {
-  var n = numberRe.exec(string.slice(i));
+  var n = timestampRe.exec(string.slice(i));
   return n ? (d.Q = +n[0], i + n[0].length) : -1;
 }
\x20
 function parseUnixTimestampSeconds(d, string, i) {
-  var n = numberRe.exec(string.slice(i));
+  var n = timestampRe.exec(string.slice(i));
   return n ? (d.s = +n[0], i + n[0].length) : -1;
 }
\x20
`,
  },
  {
    kind: "correctness",
    name: "@dagrejs/graphlib",
    project: "Graphlib",
    slug: "dagrejs-graphlib-empty-id-cycle",
    file: "lib/alg/find-cycles.ts",
    line: 28,
    title: "Cycle detection skipped a self-loop on an empty string ID",
    summary:
      'Graphlib accepts `""` as a node ID. The cycle finder mistakes a component containing only `""` for an empty component and skips its self-loop.',
    workload:
      'Create a self-loop on the node with ID `""` alongside `n` ordinary self-loops. Count the components the cycle finder returns.',
    calculation:
      "Every node has a direct edge back to itself. With no edges between nodes, there are exactly `n + 1` separate cycles.",
    unit: "cycle components",
    example: `import { Graph } from "./package/lib/graph.ts";
import { findCycles } from "./package/lib/alg/find-cycles.ts";

export const run = (n: number) => {
  const graph = new Graph();
  graph.setEdge("", "");
  for (let i = 0; i < n; i++) graph.setEdge(String(i), String(i));
  return findCycles(graph).length;
};`,
    controls: `export const controls = () => [findCycles(new Graph().setEdge('a', 'b')), findCycles(new Graph().setEdge('x', 'x')), findCycles(new Graph())];`,
    action: "RecognizeSelfLoop",
    expected: "n + 1",
    samples: [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 8],
      [8, 9],
    ],
    fix: 'Check whether the first entry is missing so the cycle finder tests `""` for a self-loop like any other ID.',
    patch: `diff --git a/lib/alg/find-cycles.ts b/lib/alg/find-cycles.ts
--- a/lib/alg/find-cycles.ts
+++ b/lib/alg/find-cycles.ts
@@ -25,7 +25,7 @@ export function findCycles(graph: Graph): CycleNodeIds[] {
\x20
     return components.filter(function (cmpt) {
         const firstNode = cmpt[0];
-        if (!firstNode) return false;
+        if (firstNode === undefined) return false;
         return cmpt.length > 1
             || (cmpt.length === 1 && (graph.outEdges(firstNode, firstNode) ?? []).length > 0);
     });
`,
  },
  {
    kind: "correctness",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-cloned-days",
    file: "src/plugin/duration/index.js",
    line: 229,
    title: "Cloning a 31-day duration turns it into a month and 14 hours",
    summary:
      "The clone reconstructs calendar units from a total number of milliseconds. An average month is shorter than 31 days, so the clone has different fields and can move a date by a different amount.",
    workload:
      "Build a duration with `30 + n` explicit days. Clone it and inspect the day field on the copy.",
    calculation:
      "A clone must preserve the supplied calendar units. The source has no month field and all `30 + n` days should remain in the day field.",
    unit: "calendar days",
    example: `import dayjs from "./package/src/index.js";
import duration from "./package/src/plugin/duration/index.js";

dayjs.extend(duration);

export const run = (n: number) => dayjs.duration({ days: 30 + n }).clone().days();`,
    controls: `export const controls = () => [dayjs.duration(61001).clone().asMilliseconds(), dayjs.duration({months:1,days:2}).clone().toISOString()];`,
    action: "CloneCalendarDays",
    expected: "30 + n",
    samples: [
      [0, 31],
      [1, 32],
      [2, 33],
      [3, 34],
      [4, 35],
      [5, 36],
      [6, 37],
      [7, 38],
    ],
    fix: "Copy the original fields through the object constructor and preserve the exact millisecond total. The clone gets its own unit object without reinterpreting days as months.",
    patch: `diff --git a/src/plugin/duration/index.js b/src/plugin/duration/index.js
--- a/src/plugin/duration/index.js
+++ b/src/plugin/duration/index.js
@@ -226,7 +226,9 @@ class Duration {
   }
\x20
   clone() {
-    return wrapper(this.$ms, this)
+    const copy = wrapper(this.$d, this)
+    copy.$ms = this.$ms
+    return copy
   }
\x20
   humanize(withSuffix) {
`,
  },
  {
    kind: "correctness",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-epoch-calendar",
    file: "src/plugin/calendar/index.js",
    line: 15,
    title: "The calendar treats timestamp zero as today",
    summary:
      "An explicit reference of zero is a valid millisecond timestamp. A truthiness check replaces it with an omitted reference, causing dates near the Unix epoch to receive a distant-date label.",
    workload:
      "Compare dates one through eight hours after the Unix epoch with the numeric reference zero in UTC. Record one for a same-day label.",
    calculation:
      "Midnight UTC and each of these eight instants all fall on January 1, 1970. The reference date should stay fixed when the calendar runs on another day.",
    unit: "same-day labels",
    example: `import dayjs from "./package/src/index.js";
import calendar from "./package/src/plugin/calendar/index.js";

dayjs.extend(calendar);

export const run = (n: number) => {
  const text = dayjs(n * 3600000).calendar(0, { sameDay: "[same]", sameElse: "[other]" });
  return Number(text === "same");
};`,
    controls: `export const controls = () => [dayjs(500).calendar(1), dayjs(86400000).calendar(1), dayjs(0).calendar(86400000)];`,
    action: "CompareCalendarDay",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Treat only null and undefined as absent references. Pass a supplied zero through to the date constructor.",
    patch: `diff --git a/src/plugin/calendar/index.js b/src/plugin/calendar/index.js
--- a/src/plugin/calendar/index.js
+++ b/src/plugin/calendar/index.js
@@ -12,7 +12,7 @@ export default (o, c, d) => {
   const proto = c.prototype
   proto.calendar = function (referenceTime, formats) {
     const format = formats || this.$locale().calendar || calendarFormat
-    const referenceStartOfDay = d(referenceTime || undefined).startOf('d')
+    const referenceStartOfDay = d(referenceTime == null ? undefined : referenceTime).startOf('d')
     const diff = this.diff(referenceStartOfDay, 'd', true)
     const sameElse = 'sameElse'
     /* eslint-disable no-nested-ternary */
`,
  },
  {
    kind: "correctness",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-hour-offset",
    file: "src/plugin/utc/index.js",
    line: 14,
    title: "An hour-only offset makes a valid date invalid",
    summary:
      "The UTC plugin accepts strings such as `+05`, but its minute field is optional. Adding an absent field to the hour count gives NaN, which then enters the date arithmetic.",
    workload:
      "Apply each positive hour-only offset from `+01` to `+08`. Read the offset in minutes, returning zero when the result is invalid.",
    calculation:
      "An offset expressed in whole hours has a zero-minute component. Each hour contributes 60 minutes.",
    unit: "minutes east of UTC",
    example: `import dayjs from "./package/src/index.js";
import utc from "./package/src/plugin/utc/index.js";

dayjs.extend(utc);

export const run = (n: number) => {
  const date = dayjs.utc(0).utcOffset("+0" + n);
  return date.isValid() ? date.utcOffset() : 0;
};`,
    controls: `export const controls = () => ['+02:30', '-04:00', '+0000', 'bad'].map(offset => dayjs.utc(0).utcOffset(offset).utcOffset());`,
    action: "ReadOffsetHours",
    expected: "60 * n",
    samples: [
      [0, 60],
      [0, 120],
      [0, 180],
      [0, 240],
      [0, 300],
      [0, 360],
      [0, 420],
      [0, 480],
    ],
    fix: "Default the missing minute capture to zero. Preserve any supplied minute field, including a written pair of zeros.",
    patch: `diff --git a/src/plugin/utc/index.js b/src/plugin/utc/index.js
--- a/src/plugin/utc/index.js
+++ b/src/plugin/utc/index.js
@@ -10,7 +10,7 @@ function offsetFromString(value = '') {
     return null
   }
\x20
-  const [indicator, hoursOffset, minutesOffset] = \`\${offset[0]}\`.match(REGEX_OFFSET_HOURS_MINUTES_FORMAT) || ['-', 0, 0]
+  const [indicator, hoursOffset, minutesOffset = 0] = \`\${offset[0]}\`.match(REGEX_OFFSET_HOURS_MINUTES_FORMAT) || ['-', 0, 0]
   const totalOffsetInMinutes = (+hoursOffset * 60) + (+minutesOffset)
\x20
   if (totalOffsetInMinutes === 0) {
`,
  },
  {
    kind: "correctness",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-invalid-interval",
    file: "src/plugin/isBetween/index.js",
    line: 9,
    title: "Day.js counted a missing date as a match in a closed interval",
    summary:
      "For a closed interval, `isBetween` returned `true` when the midpoint or either endpoint was `null`. Day.js treats `null` as an invalid date, so each call should return `false`.",
    workload:
      "Use a closed interval from the Unix epoch to `2n` milliseconds later, with the midpoint at `n` milliseconds. Replace the midpoint, the start and the end with `null` in three separate calls. Count the calls that return `true`.",
    calculation:
      "`isBetween` negates strict comparisons to include the endpoints. Both `isBefore` and `isAfter` return `false` for an invalid date, so negating them lets all three calls pass. Each call lacks a valid timestamp, so the expected count is zero.",
    unit: "matches",
    example: `import dayjs from "./package/src/index.js";
import isBetween from "./package/src/plugin/isBetween/index.js";

dayjs.extend(isBetween);

export const run = (n: number) => {
  const middle = dayjs(n);
  return Number(dayjs(null).isBetween(0, 2 * n, "millisecond", "[]"))
    + Number(middle.isBetween(null, 2 * n, "millisecond", "[]"))
    + Number(middle.isBetween(0, null, "millisecond", "[]"));
};`,
    controls: `export const controls = () => ["()", "[]", "(]", "[)"].flatMap(bounds =>
  [-1, 0, 1, 2, 3].flatMap(value => [
    dayjs(value).isBetween(0, 2, "millisecond", bounds),
    dayjs(value).isBetween(2, 0, "millisecond", bounds),
  ])
);`,
    action: "CheckClosedInterval",
    expected: "0",
    samples: [
      [3, 0],
      [3, 0],
      [3, 0],
      [3, 0],
      [3, 0],
      [3, 0],
      [3, 0],
      [3, 0],
    ],
    fix: "Check the date and both endpoints before comparing them. The existing comparison still handles reversed bounds and all four choices of open and closed ends. [Issue 2097](https://github.com/iamkun/dayjs/issues/2097) reports the invalid date. This patch combines the endpoint checks from [pull request 1578](https://github.com/iamkun/dayjs/pull/1578) with the check on the date being tested from [pull request 3130](https://github.com/iamkun/dayjs/pull/3130). The test covers all three positions, both endpoint orders and all four boundary settings. The example uses explicit `null`. Omitting a date instead asks Day.js for the current time.",
    patch:
      "diff --git a/src/plugin/isBetween/index.js b/src/plugin/isBetween/index.js\n--- a/src/plugin/isBetween/index.js\n+++ b/src/plugin/isBetween/index.js\n@@ -2,6 +2,7 @@ export default (o, c, d) => {\n   c.prototype.isBetween = function (a, b, u, i) {\n     const dA = d(a)\n     const dB = d(b)\n+    if (!this.isValid() || !dA.isValid() || !dB.isValid()) return false\n     i = i || '()'\n     const dAi = i[0] === '('\n     const dBi = i[1] === ')'\ndiff --git a/test/plugin/isBetween.test.js b/test/plugin/isBetween.test.js\n--- a/test/plugin/isBetween.test.js\n+++ b/test/plugin/isBetween.test.js\n@@ -686,3 +686,17 @@\n \n   expect(+m).toEqual(+mCopy, 'isBetween second should not change moment')\n })\n+\n+it('rejects an invalid date in any position and keeps valid intervals', () => {\n+  const middle = dayjs(1)\n+  const intervals = [[0, 2], [2, 0]]\n+  const bounds = ['()', '[]', '(]', '[)']\n+  intervals.forEach(([a, b]) => {\n+    bounds.forEach((mode) => {\n+      expect(dayjs(null).isBetween(a, b, 'millisecond', mode)).toBe(false)\n+      expect(middle.isBetween(null, b, 'millisecond', mode)).toBe(false)\n+      expect(middle.isBetween(a, null, 'millisecond', mode)).toBe(false)\n+      expect(middle.isBetween(a, b, 'millisecond', mode)).toBe(true)\n+    })\n+  })\n+})\n",
  },
  {
    kind: "correctness",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-minute-offset",
    file: "src/plugin/utc/index.js",
    line: 89,
    title: "A five-minute UTC offset becomes five hours",
    summary:
      "The offset parser has already converted a string to minutes. The numeric shortcut for small hour counts then multiplies those minutes by 60 a second time.",
    workload:
      "Apply the string offset `+00:0n` to the Unix epoch. Ask the resulting Day.js object for its offset from UTC in minutes.",
    calculation:
      "The hours field is zero. The minutes field alone specifies the requested offset, so the result must be `n`.",
    unit: "minutes east of UTC",
    example: `import dayjs from "./package/src/index.js";
import utc from "./package/src/plugin/utc/index.js";

dayjs.extend(utc);

export const run = (n: number) => dayjs.utc(0).utcOffset("+00:0" + n).utcOffset();`,
    controls: `export const controls = () => [5, -5, 120, '+05:30', '-0030', '+0000'].map(offset => dayjs.utc(0).utcOffset(offset).utcOffset());`,
    action: "ReadOffsetMinutes",
    expected: "n",
    samples: [
      [60, 1],
      [120, 2],
      [180, 3],
      [240, 4],
      [300, 5],
      [360, 6],
      [420, 7],
      [480, 8],
    ],
    fix: "Apply the hours shortcut only to numeric arguments. The string reader has already handled the sign and converted hours to minutes.",
    patch: `diff --git a/src/plugin/utc/index.js b/src/plugin/utc/index.js
--- a/src/plugin/utc/index.js
+++ b/src/plugin/utc/index.js
@@ -80,13 +80,14 @@ export default (option, Dayjs, dayjs) => {
       }
       return oldUtcOffset.call(this)
     }
-    if (typeof input === 'string') {
+    const fromString = typeof input === 'string'
+    if (fromString) {
       input = offsetFromString(input)
       if (input === null) {
         return this
       }
     }
-    const offset = Math.abs(input) <= 16 ? input * 60 : input
+    const offset = !fromString && Math.abs(input) <= 16 ? input * 60 : input
\x20
     if (offset === 0) {
       return this.utc(keepLocalTime)
`,
  },
  {
    kind: "correctness",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-second-offset",
    file: "src/plugin/utc/index.js",
    line: 104,
    title: "Changing a fixed offset twice displays the wrong hour",
    summary:
      "After the first change, `utcOffset` reports the chosen display offset. The second change treats that offset as the host timezone correction even though it starts from a fresh local date.",
    workload:
      "Start at the Unix epoch, set an offset of one hour, then switch to `n + 1` hours east of UTC. Read the hour on the final clock.",
    calculation:
      "The instant is still midnight UTC. Its display at the second offset must show `n + 1`, regardless of the first offset.",
    unit: "hour on the clock",
    example: `import dayjs from "./package/src/index.js";
import utc from "./package/src/plugin/utc/index.js";

dayjs.extend(utc);

export const run = (n: number) => dayjs.utc(0).utcOffset(1).utcOffset(n + 1).hour();`,
    controls: `export const controls = () => [dayjs.utc(0).utcOffset(2).format(), dayjs.utc(0).utcOffset(-5).valueOf(), dayjs.utc(0).utcOffset(2, true).format()];`,
    action: "ReplaceOffset",
    expected: "n + 1",
    samples: [
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 8],
      [8, 9],
    ],
    fix: "Read the host offset from the local copy used for the addition. This keeps the second conversion independent of the first display setting.",
    patch: `diff --git a/src/plugin/utc/index.js b/src/plugin/utc/index.js
--- a/src/plugin/utc/index.js
+++ b/src/plugin/utc/index.js
@@ -100,9 +100,9 @@ export default (option, Dayjs, dayjs) => {
       return ins
     }
\x20
-    const localTimezoneOffset = this.$u
-      ? this.toDate().getTimezoneOffset() : -1 * this.utcOffset()
-    ins = this.local().add(offset + localTimezoneOffset, MIN)
+    const local = this.local()
+    const localTimezoneOffset = -local.utcOffset()
+    ins = local.add(offset + localTimezoneOffset, MIN)
     ins.$offset = offset
     ins.$x.$localOffset = localTimezoneOffset
\x20
`,
  },
  {
    kind: "correctness",
    name: "es-toolkit",
    project: "es-toolkit",
    slug: "es-toolkit-past-start",
    file: "src/array/pullAt.ts",
    line: 21,
    title: "pullAt removed the last item for an index before the start",
    summary:
      "On a three-item array, `pullAt` returned `[undefined]` for `[-4]` but still removed the third item. It converted `-4` to `-1`, which `splice` counted from the end again.",
    workload:
      "For an array of length `n`, request index `-(n + 1)`, one position before the first item. Read the array length after `pullAt` returns.",
    calculation:
      "The requested position falls outside the array. There are no elements to delete, so all `n` items should remain.",
    unit: "remaining items",
    example: `import { pullAt } from "./package/src/array/pullAt.ts";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  pullAt(values, [-n - 1]);
  return values.length;
};`,
    controls: `export const controls = () => { const values = [1, 2, 3, 4]; return [pullAt(values, [0, -1, -1, 10]), values]; };`,
    action: "RemoveMissingIndex",
    expected: "n",
    samples: [
      [0, 1],
      [1, 2],
      [2, 3],
      [3, 4],
      [4, 5],
      [5, 6],
      [6, 7],
      [7, 8],
    ],
    fix: "Read every index just as `at` does. An empty slot in the list of indices selects position zero. Truncate each value, resolve negative offsets once and discard positions outside the array. Remove each remaining position once, starting at the end.",
    patch: `diff --git a/src/array/pullAt.ts b/src/array/pullAt.ts
--- a/src/array/pullAt.ts
+++ b/src/array/pullAt.ts
@@ -18,7 +18,11 @@ import { at } from './at.ts';
  */
 export function pullAt<T>(arr: T[], indicesToRemove: readonly number[]): T[] {
   const removed = at(arr, indicesToRemove);
-  const indices = new Set(indicesToRemove.map(index => (index < 0 ? index + arr.length : index)).sort((x, y) => y - x));
+  const normalized = Array.from({ length: indicesToRemove.length }, (_, i) => {
+    const index = Math.trunc(indicesToRemove[i]) || 0;
+    return index < 0 ? index + arr.length : index;
+  });
+  const indices = new Set(normalized.filter(index => index >= 0 && index < arr.length).sort((x, y) => y - x));
\x20
   for (const index of indices) {
     arr.splice(index, 1);
`,
  },
  {
    kind: "correctness",
    name: "es-toolkit",
    project: "es-toolkit",
    slug: "es-toolkit-view-content",
    file: "src/predicate/isEqualWith.ts",
    line: 283,
    title: "Deep equality ignores every byte of a DataView",
    summary:
      "Passing a `DataView` directly to the typed array constructor creates an empty array. Two views with equal offsets and lengths compare equal even when their last bytes differ.",
    workload:
      "Create two views of length `n` starting at offset one. Change only the final byte in the second view. Return one if deep equality accepts them.",
    calculation:
      "Both views expose the differing byte. A comparison of their contents must report false for every length.",
    unit: "equal pairs",
    example: `import { isEqual } from "./package/src/predicate/isEqual.ts";

export const run = (n: number) => {
  const left = new DataView(new ArrayBuffer(n + 1), 1, n);
  const right = new DataView(new ArrayBuffer(n + 1), 1, n);
  right.setUint8(n - 1, 42);
  return Number(isEqual(left, right));
};`,
    controls: `export const controls = () => [isEqual(new DataView(new ArrayBuffer(2)), new DataView(new ArrayBuffer(2))), isEqual(new DataView(Uint8Array.of(9, 3).buffer, 1), new DataView(Uint8Array.of(0, 3).buffer, 1)), isEqual(new ArrayBuffer(1), new ArrayBuffer(3))];`,
    action: "CompareViewBytes",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Construct a byte array over each view's buffer with its offset and length. Retain the existing shape check and compare only the visible bytes.",
    patch: `diff --git a/src/predicate/isEqualWith.ts b/src/predicate/isEqualWith.ts
--- a/src/predicate/isEqualWith.ts
+++ b/src/predicate/isEqualWith.ts
@@ -280,7 +280,8 @@ function areObjectsEqual(
           return false;
         }
\x20
-        return areObjectsEqual(new Uint8Array(a), new Uint8Array(b), stack, areValuesEqual);
+        return areObjectsEqual(new Uint8Array(a.buffer, a.byteOffset, a.byteLength),
+        new Uint8Array(b.buffer, b.byteOffset, b.byteLength), stack, areValuesEqual);
       }
\x20
       case errorTag: {
`,
  },
  {
    kind: "correctness",
    name: "es-toolkit",
    project: "es-toolkit",
    slug: "es-toolkit-wide-midpoint",
    file: "src/math/lerp.ts",
    line: 28,
    title: "The midpoint of two finite numbers becomes infinite",
    summary:
      "The endpoints −10³⁰⁸ and 10³⁰⁸ are both finite. Subtracting them overflows before the function halves the gap.",
    workload:
      "Interpolate halfway from `−n × 2 × 10³⁰⁷` to its opposite. Record one if the midpoint equals zero.",
    calculation:
      "The endpoints have equal magnitude and opposite signs. Their half-weighted contributions cancel exactly.",
    unit: "zero midpoints",
    example: `import { lerp } from "./package/src/math/lerp.ts";

export const run = (n: number) => Number(lerp(-n * 2e307, n * 2e307, 0.5) === 0);`,
    controls: `export const controls = () => [lerp(-5, 10, 1), lerp(0, 1, 0.5), lerp(10, 20, -1)];`,
    action: "InterpolateEndpoints",
    expected: "1",
    samples: [
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Weight the two finite endpoints separately when their difference overflows. Keep the endpoint shortcut and the existing arithmetic for representable differences.",
    patch: `diff --git a/src/math/lerp.ts b/src/math/lerp.ts
--- a/src/math/lerp.ts
+++ b/src/math/lerp.ts
@@ -25,5 +25,9 @@ export function lerp(start: number, stop: number, fraction: number): number {
     return stop;
   }
\x20
-  return start + (stop - start) * fraction;
+  const delta = stop - start;
+  if (!Number.isFinite(delta) && Number.isFinite(start) && Number.isFinite(stop)) {
+    return (1 - fraction) * start + fraction * stop;
+  }
+  return start + delta * fraction;
 }
`,
  },
  {
    kind: "correctness",
    name: "fp-ts",
    project: "fp-ts",
    slug: "fp-ts-branching-map",
    file: "src/ReadonlyMap.ts",
    line: 1015,
    title: "Map traversal replaces every choice with the last one",
    summary:
      "The array applicative explores several values for one key. The traversal writes each choice to the same mutable map, so the previously returned alternatives change as well.",
    workload:
      "Traverse a single map entry with choices from zero through `n`. Count the distinct values stored under that key in the resulting maps.",
    calculation:
      "Each choice should create a separate result. All `n + 1` input numbers differ, so reading the key across the results should recover all of them.",
    unit: "distinct mapped values",
    example: `import { getTraversableWithIndex } from "./package/src/ReadonlyMap.ts";
import { Applicative } from "./package/src/Array.ts";
import { Ord } from "./package/src/number.ts";

const traverse = getTraversableWithIndex(Ord).traverseWithIndex(Applicative);

export const run = (n: number) => {
  const choices = Array.from({ length: n + 1 }, (_, i) => i);
  const maps = traverse(new Map([[1, 0]]), () => choices);
  return new Set(maps.map(map => map.get(1))).size;
};`,
    controls: `export const controls = () => [traverse(new Map([[1, 2]]), () => [5]).map(map => Array.from(map)), traverse(new Map([[1, 2]]), () => [])];`,
    action: "TraverseMapChoices",
    expected: "n + 1",
    samples: [
      [1, 2],
      [1, 3],
      [1, 4],
      [1, 5],
      [1, 6],
      [1, 7],
      [1, 8],
      [1, 9],
    ],
    fix: "Copy the accumulated map before adding each choice. This keeps branches independent in both the mutable and read-only APIs, at the cost of copying the earlier entries.",
    patch: `diff --git a/src/ReadonlyMap.ts b/src/ReadonlyMap.ts
--- a/src/ReadonlyMap.ts
+++ b/src/ReadonlyMap.ts
@@ -1012,7 +1012,7 @@ export const getTraversableWithIndex = <K>(O: Ord<K>): TraversableWithIndex2C<UR
         const key = ks[i]
         const a = ta.get(key)!
         fm = F.ap(
-          F.map(fm, (m) => (b: B) => m.set(key, b)),
+          F.map(fm, (m) => (b: B) => new Map(m).set(key, b)),
           f(key, a)
         )
       }
diff --git a/src/Map.ts b/src/Map.ts
--- a/src/Map.ts
+++ b/src/Map.ts
@@ -767,7 +767,7 @@ export const getTraversableWithIndex = <K>(O: Ord<K>): TraversableWithIndex2C<UR
         const key = ks[i]
         const a = ta.get(key)!
         fm = F.ap(
-          F.map(fm, (m) => (b: B) => m.set(key, b)),
+          F.map(fm, (m) => (b: B) => new Map(m).set(key, b)),
           f(key, a)
         )
       }
`,
  },
  {
    kind: "correctness",
    name: "fraction.js",
    project: "Fraction.js",
    slug: "fraction-js-large-quotient",
    file: "src/fraction.js",
    line: 892,
    title: "A ratio close to one converted to NaN",
    summary:
      "`valueOf` converts the numerator `10^320 + 1` and denominator `10^320` to JavaScript numbers separately. Both conversions return `Infinity`, so division gives `NaN`.",
    workload:
      "Set the denominator to `10^(40n)` and add one for the numerator. Record whether conversion rounds to one. The test adds a default export to the local source file. To run the same example with the npm release, import `Fraction` from `fraction.js`.",
    calculation:
      "For `n ≥ 1`, the quotient exceeds one by at most `10^-40`. That difference is less than half the gap to the next JavaScript number above one, so the quotient rounds to one.",
    unit: "values rounding to one",
    example: `import Fraction from "./package/src/fraction.js";

export const run = (n: number) => {
  const denominator = 10n ** BigInt(40 * n);
  return Number(new Fraction(denominator + 1n, denominator).valueOf() === 1);
};`,
    controls: `export const controls = () => [new Fraction(-7, 3).valueOf(), new Fraction(0).valueOf(), new Fraction(1, 2).valueOf()];`,
    action: "ConvertRatio",
    expected: "1",
    samples: [
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [1, 1],
      [0, 1],
    ],
    fix: "Keep ordinary division when both operands convert to finite numbers. Convert integers directly. If either operand overflows for a noninteger fraction, scale the ratio by a power of two. Use the integer remainder to round to the nearest representable number, choosing the even significand at a tie.",
    patch: `diff --git a/src/fraction.js b/src/fraction.js
index 4292c48..f18546a 100644
--- a/src/fraction.js
+++ b/src/fraction.js
@@ -888,9 +888,32 @@ Fraction.prototype = {
    * Ex: new Fraction("100.'91823'").valueOf() => 100.91823918239183
    **/
   'valueOf': function () {
-    //if (this['n'] <= MAX_INTEGER && this['d'] <= MAX_INTEGER) {
-    return Number(this['s'] * this['n']) / Number(this['d']);
-    //}
+    let n = this['n'], d = this['d'];
+    const numerator = Number(this['s'] * n), denominator = Number(d);
+    if (d === C_ONE || typeof n !== 'bigint' || (isFinite(numerator) && isFinite(denominator))) {
+      return numerator / denominator;
+    }
+
+    // Bound the quotient before counting its bits.
+    const sign = Number(this['s']);
+    if ((n >> BigInt(1024)) >= d) return sign * Infinity;
+    if ((d >> BigInt(1075)) >= n) return sign * 0;
+
+    // Below one, count the powers of two strictly smaller than d / n.
+    const e = n >= d
+      ? (n / d).toString(2).length - 1
+      : -((d - C_ONE) / n).toString(2).length;
+
+    // Express the ratio in units of the last bit, including subnormals.
+    const scale = Math.max(e - 52, -1074);
+    if (scale < 0) n <<= BigInt(-scale);
+    else d <<= BigInt(scale);
+
+    // Round to nearest, breaking ties toward an even significand.
+    let q = n / d;
+    const twiceRemainder = C_TWO * (n % d);
+    if (twiceRemainder > d || (twiceRemainder === d && (q & C_ONE))) q++;
+    return sign * Number(q) * 2 ** scale;
   },
\x20
   /**
`,
  },
  {
    kind: "correctness",
    name: "fraction.js",
    project: "Fraction.js",
    slug: "fraction-js-negative-expansion",
    file: "src/fraction.js",
    line: 1008,
    title: "Continued fractions drop the sign of a negative input",
    summary:
      "`toContinued` reads the unsigned numerator. The expansions of `-3/2` and `3/2` both come out as `[1, 2]`, which reconstructs the positive value.",
    workload:
      "Expand `-(2n + 1)/2`. Rebuild the number by taking reciprocals from the last coefficient to the first, then multiply by two.",
    calculation:
      "The first coefficient must be the floor, `-n - 1`. The remaining half contributes a coefficient of two. Doubling the result recovers the signed numerator.",
    unit: "doubled value",
    example: `import Fraction from "./package/src/fraction.js";

export const run = (n: number) => {
  const terms = new Fraction(-2 * n - 1, 2).toContinued();
  const value = terms.map(Number).reduceRight((tail, term) => term + 1 / tail);
  return 2 * value;
};`,
    controls: `export const controls = () => [new Fraction(415, 93).toContinued(), new Fraction(0).toContinued(), new Fraction(1, 7).toContinued()];`,
    action: "ExpandFraction",
    expected: "-(2 * n + 1)",
    samples: [
      [3, -3],
      [5, -5],
      [7, -7],
      [9, -9],
      [11, -11],
      [13, -13],
      [15, -15],
      [17, -17],
    ],
    fix: "Start with the signed numerator. Make the remainder nonnegative before dividing so the first quotient rounds down. The later coefficients stay positive.",
    patch: `diff --git a/src/fraction.js b/src/fraction.js
--- a/src/fraction.js
+++ b/src/fraction.js
@@ -1005,13 +1005,14 @@ Fraction.prototype = {
    */
   'toContinued': function () {
\x20
-    let a = this['n'];
+    let a = this['s'] * this['n'];
     let b = this['d'];
     const res = [];
\x20
     while (b) {
-      res.push(ifloor(a / b));
-      const t = a % b;
+      let t = a % b;
+      if (t < C_ZERO) t += b;
+      res.push((a - t) / b);
       a = b;
       b = t;
     }
`,
  },
  {
    kind: "correctness",
    name: "fraction.js",
    project: "Fraction.js",
    slug: "fraction-js-unreduced-exponent",
    file: "src/fraction.js",
    line: 589,
    title: "An unreduced exponent turns an integer power into null",
    summary:
      "Raising `-2` to `2/2` returns `null`. The power routine tests the raw denominator and sends a whole exponent into the branch for roots of negative numbers.",
    workload:
      "Raise `-n` to the exponent given by the two arguments `n, n`. Record the result, with zero marking a rejected power.",
    calculation:
      "Every exponent in the workload equals one. The result must preserve both the magnitude and the sign of the base.",
    unit: "power",
    example: `import Fraction from "./package/src/fraction.js";

export const run = (n: number) => new Fraction(-n).pow(n, n)?.valueOf() ?? 0;`,
    controls: `export const controls = () => [new Fraction(-2).pow(3).valueOf(), new Fraction(-2).pow(1, 2), new Fraction(4).pow(1, 2).valueOf()];`,
    action: "RaiseToOne",
    expected: "-n",
    samples: [
      [-1, -1],
      [0, -2],
      [0, -3],
      [0, -4],
      [0, -5],
      [0, -6],
      [0, -7],
      [0, -8],
    ],
    fix: "Reduce the exponent before choosing between integer powers and roots. Leave the policy for genuinely fractional powers of negative numbers unchanged.",
    patch: `diff --git a/src/fraction.js b/src/fraction.js
--- a/src/fraction.js
+++ b/src/fraction.js
@@ -583,6 +583,11 @@ Fraction.prototype = {
   "pow": function (a, b) {
\x20
     parse(a, b);
+    if (P['d'] !== C_ONE) {
+      const factor = gcd(P['n'], P['d']);
+      P['n'] /= factor;
+      P['d'] /= factor;
+    }
\x20
     // Trivial case when exp is an integer
\x20
`,
  },
  {
    kind: "correctness",
    name: "fuse.js",
    project: "Fuse.js",
    slug: "fuse-js-expanded-highlight",
    file: "src/search/bitap/index.ts",
    line: 117,
    title: "An exact search for strasse highlighted past the end of Straße",
    summary:
      "With diacritics ignored, Fuse.js expands `ß` to `ss` for comparison. For an exact match, it reports the last index of the expanded string as the end of the highlight in the original text.",
    workload:
      "Repeat the word `Straße` `n` times and search for the same number of copies of `strasse`. Include match ranges and read the inclusive end of the first highlight.",
    calculation:
      "Each copy of `Straße` occupies six UTF-16 code units. The comparison string uses seven, so the highlight ends at `7n − 1`. The correct range starts at zero and ends at `6n − 1`.",
    unit: "last character index",
    example: `import Fuse from "./package/src/core/index.ts";

export const run = (n: number) => {
  const engine = new Fuse(["Straße".repeat(n)], { ignoreDiacritics: true, includeMatches: true });
  const [hit] = engine.search("strasse".repeat(n));
  return hit.matches?.[0].indices[0][1] ?? -1;
};`,
    controls: `export const controls = () => new Fuse(['Café', 'cafe'], {ignoreDiacritics: true, includeMatches: true}).search('cafe');`,
    action: "HighlightOriginalText",
    expected: "6 * n - 1",
    samples: [
      [6, 5],
      [13, 11],
      [20, 17],
      [27, 23],
      [34, 29],
      [41, 35],
      [48, 41],
      [55, 47],
    ],
    fix: "For an exact match in the default search, save the text length before lowercasing and removing diacritics. Use the original length to set the inclusive end of the highlight. Check both lengths against [the minimum match length](https://github.com/krisk/Fuse/blob/457fe762c6418357896d78311f7def8c937a64f8/docs/fuzzy-search.md#L96-L100). A minimum of seven now excludes `Straße` even though `strasse` has seven letters. Partial matches and extended search still need a separate mapping from normalized offsets.\n\nThe patch below targets `457fe76`. Fuse moved the [exact match check at c93ed10](https://github.com/krisk/Fuse/blob/c93ed10df0716a35260b762b3fd8346a3c0896c8/src/search/fuzzy/index.ts#L113-L136) to `src/search/fuzzy/index.ts`.",
    patch: `diff --git a/src/search/bitap/index.ts b/src/search/bitap/index.ts
--- a/src/search/bitap/index.ts
+++ b/src/search/bitap/index.ts
@@ -97,14 +97,15 @@
   searchIn(text: string): SearchResult {
     const { isCaseSensitive, ignoreDiacritics, includeMatches } = this.options
\x20
+    const originalLength = text.length
     text = isCaseSensitive ? text : text.toLowerCase()
     text = ignoreDiacritics ? stripDiacritics(text) : text
\x20
     // Exact match
     if (this.pattern === text) {
-      // The whole string is the match, so enforce minMatchCharLength here too,
-      // mirroring convertMaskToIndices on the fuzzy path.
-      if (text.length < this.options.minMatchCharLength) {
+      // Check the minimum before and after normalization.
+      const { minMatchCharLength } = this.options
+      if (Math.min(text.length, originalLength) < minMatchCharLength) {
         return { isMatch: false, score: 1 }
       }
\x20
@@ -114,7 +115,7 @@
       }
\x20
       if (includeMatches) {
-        result.indices = [[0, text.length - 1]]
+        result.indices = [[0, originalLength - 1]]
       }
\x20
       return result
`,
  },
  {
    kind: "correctness",
    name: "gl-matrix",
    project: "glMatrix",
    slug: "gl-matrix-arc-radius",
    file: "src/vec3.js",
    line: 412,
    title: "A spherical midpoint falls inside the sphere",
    summary:
      "`vec3.slerp` takes the dot product as a cosine. For a sphere of radius two the dot product can exceed one, so a 60-degree arc collapses to a straight chord.",
    workload:
      "Place two vectors of length `n` sixty degrees apart and take their midpoint. Measure the resulting length in thousandths of a unit.",
    calculation:
      "Both endpoints lie on the same sphere centered at the origin. Motion along its arc preserves length. The straight midpoint has only about 87% of the required radius.",
    unit: "thousandths of a unit",
    example: `import { slerp, length } from "./package/src/vec3.js";

export const run = (n: number) => {
  const end = [n / 2, n * Math.sqrt(3) / 2, 0];
  return Math.round(1000 * length(slerp([0, 0, 0], [n, 0, 0], end, 0.5)));
};`,
    controls: `export const controls = () => [0, 0.5, 1].map(t => slerp([0, 0, 0], [1, 0, 0], [0, 1, 0], t));`,
    action: "InterpolateSphere",
    expected: "1000 * n",
    samples: [
      [1000, 1000],
      [1732, 2000],
      [2598, 3000],
      [3464, 4000],
      [4330, 5000],
      [5196, 6000],
      [6062, 7000],
      [6928, 8000],
    ],
    fix: "Divide the dot product by the product of the lengths before taking the inverse cosine. Keep the original interpolation weights on the input vectors.",
    patch: `diff --git a/src/vec3.js b/src/vec3.js
--- a/src/vec3.js
+++ b/src/vec3.js
@@ -409,7 +409,9 @@ export function lerp(out, a, b, t) {
  * @returns {vec3} out
  */
 export function slerp(out, a, b, t) {
-  let angle = Math.acos(Math.min(Math.max(dot(a, b), -1), 1));
+  const product = length(a) * length(b);
+  const cosine = product ? dot(a, b) / product : 0;
+  let angle = Math.acos(Math.min(Math.max(cosine, -1), 1));
   let sinTotal = Math.sin(angle);
\x20
   let ratioA = sinTotal > glMatrix.EPSILON ? Math.sin((1 - t) * angle) / sinTotal : 1 - t;
`,
  },
  {
    kind: "correctness",
    name: "gl-matrix",
    project: "glMatrix",
    slug: "gl-matrix-nearby-directions",
    file: "src/quat.js",
    line: 712,
    title: "Two distinct directions receive the identity rotation",
    summary:
      "`rotationTo` treats unit vectors with a dot product above 0.999999 as identical. The neglected turn can move a point by nearly a thousandth of its distance from the origin.",
    workload:
      "Rotate the x unit vector toward a direction `n/5000` radians away. Read the transformed y coordinate in units of `1/5000`.",
    calculation:
      "The target has y coordinate `sin(n/5000)`. Multiplying by 5000 and rounding gives `n`. The identity rotation leaves the coordinate at zero.",
    unit: "scaled y coordinate",
    example: `import { rotationTo } from "./package/src/quat.js";
import { transformQuat } from "./package/src/vec3.js";

export const run = (n: number) => {
  const start = [1, 0, 0], angle = n / 5000;
  const target = [Math.cos(angle), Math.sin(angle), 0];
  const q = rotationTo([0, 0, 0, 0], start, target);
  return Math.round(transformQuat([0, 0, 0], start, q)[1] * 5000);
};`,
    controls: `export const controls = () => [[0, 1, 0], [1, 0, 0], [-1, 0, 0]].map(end => rotationTo([0, 0, 0, 0], [1, 0, 0], end));`,
    action: "AlignUnitVectors",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [8, 8],
    ],
    fix: "Let the normalized cross-product formula handle small positive turns. Its scalar term is close to two here, so normalization is well defined even for identical inputs.",
    patch: `diff --git a/src/quat.js b/src/quat.js
--- a/src/quat.js
+++ b/src/quat.js
@@ -709,12 +709,7 @@ export const rotationTo = (function () {
       vec3.normalize(tmpvec3, tmpvec3);
       setAxisAngle(out, tmpvec3, Math.PI);
       return out;
-    } else if (dot > 0.999999) {
-      out[0] = 0;
-      out[1] = 0;
-      out[2] = 0;
-      out[3] = 1;
-      return out;
+
     } else {
       vec3.cross(tmpvec3, a, b);
       out[0] = tmpvec3[0];
`,
  },
  {
    kind: "correctness",
    name: "gl-matrix",
    project: "glMatrix",
    slug: "gl-matrix-negative-unit-power",
    file: "src/quat.js",
    line: 262,
    title: "Odd powers of the negative unit quaternion return positive one",
    summary:
      "The logarithm routine sets the vector part to zero for every purely real quaternion. At negative one, this makes its logarithm identical to the logarithm of positive one.",
    workload:
      "Raise the unit quaternion `[0, 0, 0, -1]` to successive positive integer powers. Read its rounded scalar component.",
    calculation:
      "Quaternion multiplication agrees with ordinary multiplication on purely real inputs. Pairs of negative ones cancel, leaving a minus sign for every odd exponent.",
    unit: "scalar component",
    example: `import { pow } from "./package/src/quat.js";

export const run = (n: number) => Math.round(pow([0, 0, 0, 0], [0, 0, 0, -1], n)[3]);`,
    controls: `export const controls = () => [[0, 0, 0, 1], [0, 0, 1, 0]].map(value => pow([0, 0, 0, 0], value, 3));`,
    action: "RaiseQuaternion",
    expected: "IF n % 2 = 0 THEN 1 ELSE -1",
    samples: [
      [1, -1],
      [1, 1],
      [1, -1],
      [1, 1],
      [1, -1],
      [1, 1],
      [1, -1],
      [1, 1],
    ],
    fix: "Choose the x axis for the logarithm of a negative real quaternion. Its vector length is π, so exponentiation recovers the sign. The axis choice matters for fractional powers.",
    patch: `diff --git a/src/quat.js b/src/quat.js
--- a/src/quat.js
+++ b/src/quat.js
@@ -259,6 +259,12 @@ export function ln(out, a) {
     w = a[3];
\x20
   let r = Math.sqrt(x * x + y * y + z * z);
+  if (r === 0 && w < 0) {
+    out[0] = Math.PI;
+    out[1] = out[2] = 0;
+    out[3] = Math.log(-w);
+    return out;
+  }
   let t = r > 0 ? Math.atan2(r, w) / r : 0;
\x20
   out[0] = x * t;
`,
  },
  {
    kind: "correctness",
    name: "gl-matrix",
    project: "glMatrix",
    slug: "gl-matrix-reflection-scale",
    file: "src/mat4.js",
    line: 1253,
    title: "Decomposing a reflected matrix erased its reflection",
    summary:
      "Extracting three nonnegative column lengths removes the sign of a reflection. A rotation quaternion cannot represent the remaining change of handedness.",
    workload:
      "Build a transformation with scale factors `(-n, 2, 3)` along the x, y and z axes. Decompose it, rebuild it from the returned components and read the x coefficient.",
    calculation:
      "The original matrix maps the x unit vector to `(-n, 0, 0)`. Any valid decomposition must have the same effect after recomposition, regardless of which scale carries the sign.",
    unit: "reconstructed x coefficient",
    example: `import { create, decompose, fromRotationTranslationScale } from "./package/src/mat4.js";

export const run = (n: number) => {
  const rotation = [0, 0, 0, 1], position = [2, 3, 4], scale = [-n, 2, 3];
  const input = fromRotationTranslationScale(create(), rotation, position, scale);
  decompose(rotation, position, scale, input);
  return fromRotationTranslationScale(create(), rotation, position, scale)[0];
};`,
    controls: `export const controls = () => decompose([0, 0, 0, 1], [0, 0, 0], [0, 0, 0], create());`,
    action: "RecomposeReflection",
    expected: "-n",
    samples: [
      [1, -1],
      [2, -2],
      [3, -3],
      [4, -4],
      [5, -5],
      [6, -6],
      [7, -7],
      [8, -8],
    ],
    fix: "Compute the determinant of the three basis columns. If it is negative, negate the first scale factor before normalizing the columns. The remaining basis represents a rotation.\n\nThe example has a diagonal 3 × 3 basis and a translation. The patch assumes nonzero scales and no shear. The linked revision divides each column by its scale. In npm 3.4.4 the same divisors apply to rows. That can change the result when a rotation mixes axes with different scales.",
    patch: `diff --git a/src/mat4.js b/src/mat4.js
--- a/src/mat4.js
+++ b/src/mat4.js
@@ -1253,6 +1253,10 @@ export function decompose(out_r, out_t, out_s, mat) {
   out_s[0] = Math.sqrt(m11 * m11 + m12 * m12 + m13 * m13);
   out_s[1] = Math.sqrt(m21 * m21 + m22 * m22 + m23 * m23);
   out_s[2] = Math.sqrt(m31 * m31 + m32 * m32 + m33 * m33);
+  const orientation = m11 * (m22 * m33 - m23 * m32)
+    - m21 * (m12 * m33 - m13 * m32)
+    + m31 * (m12 * m23 - m13 * m22);
+  if (orientation < 0) out_s[0] = -out_s[0];
\x20
   let is1 = 1 / out_s[0];
   let is2 = 1 / out_s[1];
`,
  },
  {
    kind: "correctness",
    name: "gl-matrix",
    project: "glMatrix",
    slug: "gl-matrix-small-axis-angle",
    file: "src/quat.js",
    line: 74,
    title: "getAxisAngle lost small rotations when the scalar rounded to one",
    summary:
      "`getAxisAngle` reads only the scalar part of a quaternion to recover the angle. In a 32-bit float array, the vector part still records small rotations. Measured in ten-thousandths of a radian, inputs `1` through `4` returned `0` and inputs `5` through `8` returned `7`.",
    workload:
      "Rotate around the y axis by `n` ten-thousandths of a radian. Use the default quaternion array, then recover the angle in the same units.",
    calculation:
      "The vector length stores the sine of half the angle. The scalar stores its cosine. Together they distinguish every tested angle even when the cosine rounds to one.",
    unit: "ten-thousandths of a radian",
    example: `import { create, setAxisAngle, getAxisAngle } from "./package/src/quat.js";

export const run = (n: number) => {
  const rotation = setAxisAngle(create(), [0, 1, 0], n / 10000);
  return Math.round(10000 * getAxisAngle([0, 0, 0], rotation));
};`,
    controls: `export const controls = () => [[0, 0, 0, 1], [1, 0, 0, 0]].map(value => getAxisAngle([0, 0, 0], value));`,
    action: "ReadRotationAngle",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [7, 5],
      [7, 6],
      [7, 7],
      [7, 8],
    ],
    fix: "Use the vector length and the scalar component to recover the angle with `atan2`. Normalize every nonzero vector, even below the rounding threshold. A tiny rotation around the negative x axis must keep that direction. When the vector is zero, keep the default axis.",
    patch: `diff --git a/src/quat.js b/src/quat.js
--- a/src/quat.js
+++ b/src/quat.js
@@ -71,8 +71,8 @@ export function setAxisAngle(out, axis, rad) {
  * @return {Number}     Angle, in radians, of the rotation
  */
 export function getAxisAngle(out_axis, q) {
-  let rad = Math.acos(Math.min(Math.max(q[3], -1), 1)) * 2.0;
-  let s = Math.sin(rad / 2.0);
+  const s = Math.hypot(q[0], q[1], q[2]);
+  const rad = 2 * Math.atan2(s, q[3]);
-  if (s > glMatrix.EPSILON) {
+  if (s > 0) {
     out_axis[0] = q[0] / s;
     out_axis[1] = q[1] / s;
`,
  },
  {
    kind: "correctness",
    name: "immer",
    project: "Immer",
    slug: "immer-find-updated-value",
    file: "src/plugins/arrayMethods.ts",
    line: 473,
    title: "A draft search misses an edit made by its own predicate",
    summary:
      "`find` keeps a reference to the original array. When the first callback writes a later element through the draft, Immer creates a copy. The next callback still reads the old array.",
    workload:
      "Search a draft of two zeros. During the first visit set the second element to `n`. Look for the first positive number and record zero if none was found.",
    calculation:
      "Array search fixes the length before iteration but reads each value at the time of its visit. The second value has already changed to `n`.",
    unit: "found value",
    example: `import { enableArrayMethods, produce } from "./package/src/immer.ts";

enableArrayMethods();

export const run = (n: number) => {
  let found = 0;
  produce([0, 0], draft => {
    found = draft.find((value, index) => {
      if (index === 0) draft[1] = n;
      return value > 0;
    }) ?? 0;
  });
  return found;
};`,
    controls: `export const controls = () => { let result = 0; produce([1, 2, 3], draft => { result = draft.find(value => value === 2) ?? 0; }); return result; };`,
    action: "FindEditedValue",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Keep the original length but obtain the latest array at each visit. Both forward and backward searches then see changes made before they reach a position.",
    patch: `diff --git a/src/plugins/arrayMethods.ts b/src/plugins/arrayMethods.ts
--- a/src/plugins/arrayMethods.ts
+++ b/src/plugins/arrayMethods.ts
@@ -470,7 +470,8 @@ export function enableArrayMethods() {
 \t\t\tconst start = isForward ? 0 : length - 1
\x20
 \t\t\tfor (let i = start; i >= 0 && i < length; i += step) {
-				if (predicate.call(thisArg, source[i], i, source)) {
+				const current = latest(state)
+				if (predicate.call(thisArg, current[i], i, current)) {
 \t\t\t\t\treturn state.draft_[i]
 \t\t\t\t}
 \t\t\t}
`,
  },
  {
    kind: "correctness",
    name: "immer",
    project: "Immer",
    slug: "immer-fractional-slice",
    file: "src/plugins/arrayMethods.ts",
    line: 202,
    title: "A fractional slice index reads nonexistent array properties",
    summary:
      "With the array methods plugin enabled, the slice loop starts at the supplied fraction and adds one on each iteration. Indices like 1.5 and 2.5 are property names, so the returned values are undefined.",
    workload:
      "Slice a draft of the numbers zero through nine starting at `n + 0.5`. Read the first value, using minus one for a missing value.",
    calculation:
      "Native slice truncates a fractional starting position toward zero. The value at that integer position is `n`.",
    unit: "first sliced value",
    example: `import { enableArrayMethods, produce } from "./package/src/immer.ts";

enableArrayMethods();

export const run = (n: number) => {
  let first = -1;
  produce(Array.from({ length: 10 }, (_, i) => i), draft => {
    first = draft.slice(n + 0.5)[0] ?? -1;
  });
  return first;
};`,
    controls: `export const controls = () => { const out: number[][] = []; produce([1, 2, 3], draft => { out.push(draft.slice(-2), draft.slice(0, 2), draft.slice(4)); }); return out; };`,
    action: "SliceDraftArray",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Truncate indices before resolving negative offsets and map NaN to zero. Treat only an omitted or undefined end as the full length, as native slice does.",
    patch: `diff --git a/src/plugins/arrayMethods.ts b/src/plugins/arrayMethods.ts
--- a/src/plugins/arrayMethods.ts
+++ b/src/plugins/arrayMethods.ts
@@ -196,6 +196,7 @@ export function enableArrayMethods() {
 \t}
\x20
 \tfunction normalizeSliceIndex(index: number, length: number): number {
+		index = Math.trunc(index) || 0
 \t\tif (index < 0) {
 \t\t\treturn Math.max(length + index, 0)
 \t\t}
@@ -479,7 +480,7 @@ export function enableArrayMethods() {
\x20
 \t\tif (method === "slice") {
 \t\t\tconst rawStart = args[0] ?? 0
-			const rawEnd = args[1] ?? source.length
+			const rawEnd = args[1] === undefined ? source.length : args[1]
\x20
 \t\t\t// Normalize negative indices
 \t\t\tconst start = normalizeSliceIndex(rawStart, source.length)
`,
  },
  {
    kind: "correctness",
    name: "immer",
    project: "Immer",
    slug: "immer-sparse-filter",
    file: "src/plugins/arrayMethods.ts",
    line: 455,
    title: "Filtering a sparse draft invents values for empty slots",
    summary:
      "The optimized filter loop calls its predicate on every numeric position without checking that the property exists. A predicate that keeps every visited item turns each hole into an explicit undefined.",
    workload:
      "Leave `n` empty slots before a single number. Filter the draft with a predicate that always returns true, then measure the length of the output.",
    calculation:
      "Array filter skips absent positions, while a present undefined still counts as a value. Only one position in this input is present.",
    unit: "returned elements",
    example: `import { enableArrayMethods, produce } from "./package/src/immer.ts";

enableArrayMethods();

export const run = (n: number) => {
  const values = new Array<number>(n + 1);
  values[n] = 9;
  let length = 0;
  produce(values, draft => {
    length = draft.filter(() => true).length;
  });
  return length;
};`,
    controls: `export const controls = () => { let size = 0; produce([undefined, 1], draft => { size = draft.filter(() => true).length; }); return size; };`,
    action: "FilterPresentItems",
    expected: "1",
    samples: [
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
    ],
    fix: "Skip the predicate when the position is absent. A present element whose value is undefined still reaches the predicate.",
    patch: `diff --git a/src/plugins/arrayMethods.ts b/src/plugins/arrayMethods.ts
--- a/src/plugins/arrayMethods.ts
+++ b/src/plugins/arrayMethods.ts
@@ -452,7 +452,8 @@ export function enableArrayMethods() {
 \t\t\t// First pass: call predicate on base values to determine which items pass
 \t\t\tconst length = source.length
 \t\t\tfor (let i = 0; i < length; i++) {
-				if (predicate.call(thisArg, source[i], i, source)) {
+				const current = latest(state)
+				if (i in current && predicate.call(thisArg, current[i], i, current)) {
 \t\t\t\t\t// Only create draft for items that passed the predicate
 \t\t\t\t\tresult.push(state.draft_[i])
 \t\t\t\t}
`,
  },
  {
    kind: "correctness",
    name: "immer",
    project: "Immer",
    slug: "immer-unchanged-nan",
    file: "src/plugins/mapset.ts",
    line: 71,
    title: "Writing NaN back to a map breaks structural sharing",
    summary:
      "The map plugin compares the old and new values with strict inequality. NaN differs from itself under that test, so assigning the same missing measurement marks the entire map as changed.",
    workload:
      "Create a map with `n` numeric keys whose readings are NaN. Write NaN back under the last key and report one when Immer returns the original map.",
    calculation:
      "The key exists and its value remains NaN. A recipe with no effective change should preserve the original reference, as Immer does for an object field with that value.",
    unit: "original maps retained",
    example: `import { enableMapSet, produce } from "./package/src/immer.ts";

enableMapSet();

export const run = (n: number) => {
  const original = new Map(Array.from({ length: n }, (_, i) => [i, NaN] as const));
  const next = produce(original, draft => { draft.set(n - 1, NaN); });
  return Number(next === original);
};`,
    controls: `export const controls = () => [NaN, 4, 5].map(number => { const map = new Map([[1, 4]]); const next = produce(map, draft => { draft.set(1, number); }); return [next === map, next.get(1)]; });`,
    action: "KeepMapIdentity",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Treat a pair of NaN readings as equal while keeping the explicit key check. Inserting a missing key, even with an undefined value, is still a change.",
    patch: `diff --git a/src/plugins/mapset.ts b/src/plugins/mapset.ts
--- a/src/plugins/mapset.ts
+++ b/src/plugins/mapset.ts
@@ -68,7 +68,9 @@ export function enableMapSet() {
 \t\tset(key: any, value: any) {
 \t\t\tconst state: MapState = this[DRAFT_STATE]
 \t\t\tassertUnrevoked(state)
-			if (!latest(state).has(key) || latest(state).get(key) !== value) {
+			const current = latest(state)
+			const previous = current.get(key)
+			if (!current.has(key) || (previous !== value && !(Number.isNaN(previous) && Number.isNaN(value)))) {
 \t\t\t\tprepareMapCopy(state)
 \t\t\t\tmarkChanged(state)
 \t\t\t\tstate.assigned_!.set(key, true)
`,
  },
  {
    kind: "correctness",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-decimal-lookup",
    file: "src/Range.js",
    line: 86,
    title: "A decimal range cannot find one of its own entries",
    summary:
      "`indexOf` divides the distance into steps using an exact remainder test. One modulo 0.1 leaves a floating-point remainder even though the tenth step evaluates to one.",
    workload:
      "Take a range starting at zero with step 0.1. Search for the integer `n` and record the returned index.",
    calculation:
      "The value at index `10n` is `10n × 0.1`, which rounds to `n` for these inputs. No earlier index has the same value.",
    unit: "position",
    example: `import { Range } from "./package/src/Immutable.js";

export const run = (n: number) => Range(0, n + 1, 0.1).indexOf(n);`,
    controls: `export const controls = () => [Range(1, 8, 2).indexOf(3), Range(1, 8, 2).indexOf(4), Range(9, 2, 2).indexOf(5), Range(0, 8, 2).includes(8)];`,
    action: "FindDecimalStep",
    expected: "10 * n",
    samples: [
      [-1, 10],
      [-1, 20],
      [-1, 30],
      [-1, 40],
      [-1, 50],
      [-1, 60],
      [-1, 70],
      [-1, 80],
    ],
    fix: "Round the estimated index and check the actual value there. Share that test with membership lookup. This keeps nearby values that the range never yields out of the result.",
    patch: `diff --git a/src/Range.js b/src/Range.js
--- a/src/Range.js
+++ b/src/Range.js
@@ -57,12 +57,7 @@ export class Range extends IndexedSeq {
   }
\x20
   includes(searchValue) {
-    const possibleIndex = (searchValue - this._start) / this._step;
-    return (
-      possibleIndex >= 0 &&
-      possibleIndex < this.size &&
-      possibleIndex === Math.floor(possibleIndex)
-    );
+    return this.indexOf(searchValue) !== -1;
   }
\x20
   slice(begin, end) {
@@ -82,14 +77,10 @@ export class Range extends IndexedSeq {
   }
\x20
   indexOf(searchValue) {
-    const offsetValue = searchValue - this._start;
-    if (offsetValue % this._step === 0) {
-      const index = offsetValue / this._step;
-      if (index >= 0 && index < this.size) {
-        return index;
-      }
-    }
-    return -1;
+    const index = Math.round((searchValue - this._start) / this._step);
+    return index >= 0 && index < this.size && this.get(index) === searchValue
+      ? index
+      : -1;
   }
\x20
   lastIndexOf(searchValue) {
`,
  },
  {
    kind: "correctness",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-equivalent-ranges",
    file: "src/Range.js",
    line: 131,
    title: "Two ranges with identical entries compare unequal",
    summary:
      "`Range.equals` compares the exclusive endpoints even when their difference never changes a yielded value. For example, the even numbers below five are also the even numbers below six.",
    workload:
      "Compare two ranges that start at zero and advance by two. Stop the first before `2n − 1` and the second before `2n`. Record the equality result.",
    calculation:
      "Both contain `n` entries ending at `2n − 2`. Equality of indexed collections depends on the entries and their order. There is no extra entry between the two bounds.",
    unit: "equal ranges",
    example: `import { Range } from "./package/src/Immutable.js";

export const run = (n: number) => Number(Range(0, 2 * n - 1, 2).equals(Range(0, 2 * n, 2)));`,
    controls: `export const controls = () => [Range(0, 5).equals(Range(0, 6)), Range(3, 0).equals(Range(3, 0)), Range(1, 3).equals(Range(2, 4))];`,
    action: "CompareRangeEnds",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Compare sizes first. A nonempty range needs the same start. A range with two or more entries also needs the same step.",
    patch: `diff --git a/src/Range.js b/src/Range.js
--- a/src/Range.js
+++ b/src/Range.js
@@ -127,9 +127,9 @@ export class Range extends IndexedSeq {
\x20
   equals(other) {
     return other instanceof Range
-      ? this._start === other._start &&
-          this._end === other._end &&
-          this._step === other._step
+      ? this.size === other.size &&
+          (this.size === 0 || (this._start === other._start &&
+            (this.size === 1 || this._step === other._step)))
       : deepEqual(this, other);
   }
 }
`,
  },
  {
    kind: "correctness",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-reversed-pairs",
    file: "src/Operations.js",
    line: 937,
    title: "Reversing a lazy zip changes which items are paired",
    summary:
      "Zip stops at the end of the shorter input. Reversing both inputs first takes a suffix of the longer one, so entries that zip discarded appear in the result.",
    workload:
      "Zip a sequence of `n` consecutive integers starting at one with a sequence of `n + 1` of the same integers. Reverse the pairs and read the second entry of the first pair.",
    calculation:
      "The last pair before reversal is `[n, n]`. Reversal changes its position to the front. Both members must still be `n`.",
    unit: "first partner",
    example: `import { Seq } from "./package/src/Immutable.js";

export const run = (n: number) => {
  const left = Array.from({ length: n }, (_, i) => i + 1);
  const pairs = Seq(left).zip([...left, n + 1]);
  return pairs.reverse().toArray()[0][1];
};`,
    controls: `export const controls = () => [Seq([1, 2]).zip([3, 4]).reverse().toArray(), Seq([1, 2]).zip([3]).toArray()];`,
    action: "ReversePairs",
    expected: "n",
    samples: [
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
      [9, 8],
    ],
    fix: "Use the sequence's existing reverse traversal of materialized entries. Form pairs in forward order before reversing them, at the cost of storing the finite zip for reverse reads.",
    patch: `diff --git a/src/Operations.js b/src/Operations.js
--- a/src/Operations.js
+++ b/src/Operations.js
@@ -933,9 +933,8 @@ export function zipWithFactory(keyIter, zipper, iters, zipAll) {
     return iterations;
   };
   zipSequence.__iteratorUncached = function (type, reverse) {
-    const iterators = iters.map(
-      (i) => ((i = Collection(i)), getIterator(reverse ? i.reverse() : i))
-    );
+    if (reverse) return this.cacheResult().__iterator(type, true);
+    const iterators = iters.map((iter) => getIterator(Collection(iter)));
     let iterations = 0;
     let isDone = false;
     return new Iterator(() => {
`,
  },
  {
    kind: "correctness",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-step-drift",
    file: "src/Range.js",
    line: 108,
    title: "Iteration and indexed access disagree on the same range",
    summary:
      "Indexed lookup multiplies the step by the position. Iteration repeatedly adds it to the last result. After ten additions of 0.1 the running value is `0.9999999999999999`.",
    workload:
      "Read index `10n` by materializing the range and by direct lookup. Record one if the two JavaScript numbers are identical.",
    calculation:
      "The same indexed sequence must yield the same value at the same position. Changing the access method should not change a key used for exact comparison.",
    unit: "matching values",
    example: `import { Range } from "./package/src/Immutable.js";

export const run = (n: number) => {
  const values = Range(0, n + 1, 0.1);
  return Number(values.toArray()[10 * n] === values.get(10 * n));
};`,
    controls: `export const controls = () => [Range(2, 10, 2).toArray(), Array.from(Range(6, 1, 2)), Range(0, 5).reverse().toArray()];`,
    action: "WalkDecimalRange",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Compute each item from its position as `get` does. Use the same rule for both iteration methods and both traversal directions.",
    patch: `diff --git a/src/Range.js b/src/Range.js
--- a/src/Range.js
+++ b/src/Range.js
@@ -99,13 +99,10 @@ export class Range extends IndexedSeq {
   __iterate(fn, reverse) {
     const size = this.size;
     const step = this._step;
-    let value = reverse ? this._start + (size - 1) * step : this._start;
     let i = 0;
     while (i !== size) {
-      if (fn(value, reverse ? size - ++i : i++, this) === false) {
-        break;
-      }
-      value += reverse ? -step : step;
+      const index = reverse ? size - ++i : i++;
+      if (fn(this._start + index * step, index, this) === false) break;
     }
     return i;
   }
@@ -113,15 +110,11 @@ export class Range extends IndexedSeq {
   __iterator(type, reverse) {
     const size = this.size;
     const step = this._step;
-    let value = reverse ? this._start + (size - 1) * step : this._start;
     let i = 0;
     return new Iterator(() => {
-      if (i === size) {
-        return iteratorDone();
-      }
-      const v = value;
-      value += reverse ? -step : step;
-      return iteratorValue(type, reverse ? size - ++i : i++, v);
+      if (i === size) return iteratorDone();
+      const index = reverse ? size - ++i : i++;
+      return iteratorValue(type, index, this._start + index * step);
     });
   }
\x20
`,
  },
  {
    kind: "correctness",
    name: "@js-joda/core",
    project: "js-joda",
    slug: "js-joda-core-fractional-divisor",
    file: "packages/core/src/Duration.js",
    line: 910,
    title: "Dividing three seconds by 2.5 drops 200 milliseconds",
    summary:
      "The fractional-divisor path calculates a whole quotient, then uses an integer remainder helper. A remainder of half a second becomes zero before the nanosecond calculation begins.",
    workload:
      "Divide `5n − 2` seconds by 2.5. Record the result in milliseconds. Each dividend leaves a half-second remainder after whole units of the divisor.",
    calculation:
      "Dividing by 2.5 is multiplying by two fifths. In milliseconds the exact quotient is `2000n − 800`. The missing half second contributes 200 milliseconds after division.",
    unit: "milliseconds",
    example: `import { Duration } from "./package/packages/core/src/js-joda.js";

export const run = (n: number) => Duration.ofSeconds(5 * n - 2).dividedBy(2.5).toMillis();`,
    controls: `export const controls = () => [Duration.ofSeconds(5).dividedBy(2.5).toMillis(), Duration.ofSeconds(1).dividedBy(0.5).toMillis(), Duration.ofSeconds(3).dividedBy(2).toMillis()];`,
    action: "DivideSeconds",
    expected: "2000 * n - 800",
    samples: [
      [1000, 1200],
      [3000, 3200],
      [5000, 5200],
      [7000, 7200],
      [9000, 9200],
      [11000, 11200],
      [13000, 13200],
      [15000, 15200],
    ],
    fix: "Use JavaScript's remainder operator in the fractional path. It keeps the fractional second until the code converts it to nanoseconds. Leave the exact integer division algorithm unchanged.",
    patch: `diff --git a/packages/core/src/Duration.js b/packages/core/src/Duration.js
--- a/packages/core/src/Duration.js
+++ b/packages/core/src/Duration.js
@@ -907,7 +907,7 @@ export class Duration extends TemporalAmount /*implements TemporalAmount, Compar
         }
         if (!Number.isInteger(divisor) || Math.abs(divisor) > MAX_SAFE_INTEGER) {
             const secs = MathUtil.intDiv(seconds, divisor);
-            const remainder = MathUtil.intMod(seconds, divisor);
+            const remainder = seconds % divisor;
             const nos = MathUtil.intDiv(remainder * LocalTime.NANOS_PER_SECOND + nanos, divisor);
             return Duration.ofSeconds(secs, nos);
         }
`,
  },
  {
    kind: "correctness",
    name: "@js-joda/core",
    project: "js-joda",
    slug: "js-joda-core-half-day-blocks",
    file: "packages/core/src/LocalDateTime.js",
    line: 867,
    title: "Adding 256 half days advances the calendar by one day",
    summary:
      "The date-time overload splits a count of half days into groups of 256. It treats each whole group as one day, then adds twelve hours for each leftover half day. The default branch fixes this in https://github.com/js-joda/js-joda/pull/862 (merged 2026-12-13). The latest release, 6.3.2, still has it.",
    workload:
      "Start at midnight on January 1, 2024. Add `256n` half days using the calendar unit and measure the change in epoch days.",
    calculation:
      "Two half days form one calendar day. Each block of 256 contributes 128 days, so the difference must be `128n`.",
    unit: "elapsed calendar days",
    example: `import { LocalDateTime, ChronoUnit } from "./package/packages/core/src/js-joda.js";

export const run = (n: number) => {
  const start = LocalDateTime.of(2024, 1, 1, 0, 0);
  const end = start.plus(256 * n, ChronoUnit.HALF_DAYS);
  return end.toLocalDate().toEpochDay() - start.toLocalDate().toEpochDay();
};`,
    controls: `export const controls = () => [-3, 0, 1, 2, 255].map(count => LocalDateTime.of(2024, 1, 5, 8, 0).plus(count, ChronoUnit.HALF_DAYS).toString());`,
    action: "AddHalfDays",
    expected: "128 * n",
    samples: [
      [1, 128],
      [2, 256],
      [3, 384],
      [4, 512],
      [5, 640],
      [6, 768],
      [7, 896],
      [8, 1024],
    ],
    fix: "Divide by two for whole days and add the signed remainder as hours. The hour adjustment is then at most twelve hours in either direction.",
    patch: `diff --git a/packages/core/src/LocalDateTime.js b/packages/core/src/LocalDateTime.js
--- a/packages/core/src/LocalDateTime.js
+++ b/packages/core/src/LocalDateTime.js
@@ -864,7 +864,7 @@ implements Temporal, TemporalAdjuster, Serializable */ {
                 case ChronoUnit.SECONDS: return this.plusSeconds(amountToAdd);
                 case ChronoUnit.MINUTES: return this.plusMinutes(amountToAdd);
                 case ChronoUnit.HOURS: return this.plusHours(amountToAdd);
-                case ChronoUnit.HALF_DAYS: return this.plusDays(MathUtil.intDiv(amountToAdd, 256)).plusHours(MathUtil.intMod(amountToAdd, 256) * 12);  // no overflow (256 is multiple of 2)
+                case ChronoUnit.HALF_DAYS: return this.plusDays(MathUtil.intDiv(amountToAdd, 2)).plusHours(MathUtil.intMod(amountToAdd, 2) * 12);
             }
             return this._withDateTime(this._date.plus(amountToAdd, unit), this._time);
         }
`,
  },
  {
    kind: "correctness",
    name: "@js-joda/core",
    project: "js-joda",
    slug: "js-joda-core-millisecond-boundary",
    file: "packages/core/src/Instant.js",
    line: 807,
    title: "Crossing a millisecond boundary counts a whole millisecond too many",
    summary:
      "`Instant.until` converts each endpoint to milliseconds before subtracting. The discarded parts differ, so it counts boundaries crossed even when the elapsed time falls short of a full unit.",
    workload:
      "Start 900 microseconds after the epoch. Stop 100 microseconds after the boundary at `n` milliseconds. Count complete elapsed milliseconds.",
    calculation:
      "The actual difference is `n − 0.8` milliseconds. For these positive spans the number of complete units is `n − 1`.",
    unit: "complete milliseconds",
    example: `import { Instant, ChronoUnit } from "./package/packages/core/src/js-joda.js";

export const run = (n: number) => {
  const start = Instant.ofEpochSecond(0, 900000);
  const end = Instant.ofEpochSecond(0, n * 1000000 + 100000);
  return start.until(end, ChronoUnit.MILLIS);
};`,
    controls: `export const controls = () => [ChronoUnit.MILLIS, ChronoUnit.MICROS].map(unit => Instant.ofEpochSecond(1, 2000000).until(Instant.ofEpochSecond(0, 3000000), unit));`,
    action: "CountWholeMillis",
    expected: "n - 1",
    samples: [
      [1, 0],
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
    ],
    fix: "Use the microsecond path's signed difference for both precisions. Subtract the seconds and nanoseconds first, then drop the part smaller than the requested unit.",
    patch: `diff --git a/packages/core/src/Instant.js b/packages/core/src/Instant.js
--- a/packages/core/src/Instant.js
+++ b/packages/core/src/Instant.js
@@ -803,8 +803,8 @@ export class Instant extends Temporal {
         if (unit instanceof ChronoUnit) {
             switch (unit) {
                 case ChronoUnit.NANOS: return this._nanosUntil(end);
-                case ChronoUnit.MICROS: return this._microsUntil(end);
-                case ChronoUnit.MILLIS: return MathUtil.safeSubtract(end.toEpochMilli(), this.toEpochMilli());
+                case ChronoUnit.MICROS: return this._fractionUntil(end, 1000000);
+                case ChronoUnit.MILLIS: return this._fractionUntil(end, 1000);
                 case ChronoUnit.SECONDS: return this._secondsUntil(end);
                 case ChronoUnit.MINUTES: return MathUtil.intDiv(this._secondsUntil(end), LocalTime.SECONDS_PER_MINUTE);
                 case ChronoUnit.HOURS: return MathUtil.intDiv(this._secondsUntil(end), LocalTime.SECONDS_PER_HOUR);
@@ -822,7 +822,7 @@ export class Instant extends Temporal {
      * @returns {number}
      * @private
      */
-    _microsUntil(end) {
+    _fractionUntil(end, unitsPerSecond) {
         let secsDiff = MathUtil.safeSubtract(end.epochSecond(), this.epochSecond());
         let nanosDiff = end.nano() - this.nano();
         if (secsDiff > 0 && nanosDiff < 0) {
@@ -832,8 +832,8 @@ export class Instant extends Temporal {
             secsDiff++;
             nanosDiff -= LocalTime.NANOS_PER_SECOND;
         }
-        const totalMicros = MathUtil.safeMultiply(secsDiff, 1000000);
-        return MathUtil.safeAdd(totalMicros, MathUtil.intDiv(nanosDiff, 1000));
+        const units = MathUtil.safeMultiply(secsDiff, unitsPerSecond);
+        return MathUtil.safeAdd(units, MathUtil.intDiv(nanosDiff, LocalTime.NANOS_PER_SECOND / unitsPerSecond));
     }
\x20
     /**
`,
  },
  {
    kind: "correctness",
    name: "@js-joda/core",
    project: "js-joda",
    slug: "js-joda-core-nanosecond-lower-bound",
    file: "packages/core/src/Duration.js",
    line: 1109,
    title: "A safe negative nanosecond count overflows on the way back out",
    summary:
      "Near the lower safe integer limit, the whole-second part of a negative duration can be more negative than the original value. Multiplying it by a billion throws before the positive remainder can bring it back in range.",
    workload:
      "Start `n` nanoseconds above JavaScript's minimum safe integer. Construct a duration and convert back to nanoseconds. Report the distance above the minimum or minus one on arithmetic overflow.",
    calculation:
      "Every starting value is an exact safe integer. Converting between a nanosecond count and its seconds-and-remainder representation must preserve that distance.",
    unit: "nanoseconds above minimum",
    example: `import { Duration, ArithmeticException } from "./package/packages/core/src/js-joda.js";

export const run = (n: number) => {
  const nanos = Number.MIN_SAFE_INTEGER + n;
  try {
    return Duration.ofNanos(nanos).toNanos() - Number.MIN_SAFE_INTEGER;
  } catch (error) {
    if (error instanceof ArithmeticException) return -1;
    throw error;
  }
};`,
    controls: `export const controls = () => [-2000000000, -5, 0, 99, Number.MAX_SAFE_INTEGER].map(nanos => Duration.ofNanos(nanos).toNanos());`,
    action: "RecoverNanoseconds",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Shift one second out of the whole part before multiplication when the two components have opposite signs. Both intermediate magnitudes now fit whenever the total does. Keep the checked addition for real overflows.",
    patch: `diff --git a/packages/core/src/Duration.js b/packages/core/src/Duration.js
--- a/packages/core/src/Duration.js
+++ b/packages/core/src/Duration.js
@@ -1106,9 +1106,11 @@ export class Duration extends TemporalAmount /*implements TemporalAmount, Compar
      * @throws ArithmeticException if numeric overflow occurs
      */
     toNanos() {
-        let totalNanos = MathUtil.safeMultiply(this._seconds, LocalTime.NANOS_PER_SECOND);
-        totalNanos = MathUtil.safeAdd(totalNanos, this._nanos);
-        return totalNanos;
+        if (this._seconds < 0 && this._nanos > 0) {
+            const whole = MathUtil.safeMultiply(this._seconds + 1, LocalTime.NANOS_PER_SECOND);
+            return MathUtil.safeAdd(whole, this._nanos - LocalTime.NANOS_PER_SECOND);
+        }
+        return MathUtil.safeAdd(MathUtil.safeMultiply(this._seconds, LocalTime.NANOS_PER_SECOND), this._nanos);
     }
\x20
     //-----------------------------------------------------------------------
`,
  },
  {
    kind: "correctness",
    name: "@js-joda/core",
    project: "js-joda",
    slug: "js-joda-core-negative-millis",
    file: "packages/core/src/Duration.js",
    line: 1095,
    title: "An extra negative nanosecond changes the whole millisecond count",
    summary:
      "The duration stores a negative fraction as a more negative whole second and a positive remainder. Truncating only the positive remainder rounds the entire duration down.",
    workload:
      "Create a duration of `n` whole milliseconds plus one nanosecond, all negative. Ask for its total milliseconds.",
    calculation:
      "The method specifies integer division of the signed nanosecond count by one million. Dropping the last nanosecond toward zero leaves exactly `−n`.",
    unit: "whole milliseconds",
    example: `import { Duration } from "./package/packages/core/src/js-joda.js";

export const run = (n: number) => Duration.ofNanos(-n * 1000000 - 1).toMillis();`,
    controls: `export const controls = () => [-2000000, -1000000, 0, 1000001].map(nanos => Duration.ofNanos(nanos).toMillis());`,
    action: "TruncateDuration",
    expected: "0 - n",
    samples: [
      [-2, -1],
      [-3, -2],
      [-4, -3],
      [-5, -4],
      [-6, -5],
      [-7, -6],
      [-8, -7],
      [-9, -8],
    ],
    fix: "Move one second into the remainder for negative fractions. Integer division then truncates the signed remainder in the same direction as the total.",
    patch: `diff --git a/packages/core/src/Duration.js b/packages/core/src/Duration.js
--- a/packages/core/src/Duration.js
+++ b/packages/core/src/Duration.js
@@ -1091,9 +1091,10 @@ export class Duration extends TemporalAmount /*implements TemporalAmount, Compar
      * @throws ArithmeticException if numeric overflow occurs
      */
     toMillis() {
-        let millis = Math.round(MathUtil.safeMultiply(this._seconds, 1000));
-        millis = MathUtil.safeAdd(millis, MathUtil.intDiv(this._nanos, 1000000));
-        return millis;
+        const borrow = this._seconds < 0 && this._nanos > 0 ? 1 : 0;
+        const millis = MathUtil.safeMultiply(this._seconds + borrow, 1000);
+        const nanos = this._nanos - borrow * LocalTime.NANOS_PER_SECOND;
+        return MathUtil.safeAdd(millis, MathUtil.intDiv(nanos, 1000000));
     }
\x20
     /**
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-beta-density-edge",
    file: "src/distribution.js",
    line: 82,
    title: "jStat returned NaN for the beta density at zero",
    summary:
      "`jStat.beta.pdf(0, 1, 512)` returned `NaN` instead of `512`. At this shape, jStat switches to logarithms and multiplies zero by negative infinity.",
    workload:
      "Set the first shape to `1` and the second to `510 + n` to test the switch at `512`. Round the density at zero to an integer and record `−1` for `NaN`.",
    calculation:
      "The density reduces to `b(1 − x)^(b − 1)` when the first shape is one. At zero the power equals one, so the result must be `b`.",
    unit: "rounded density, with −1 for NaN",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const density = jStat.beta.pdf(0, 1, 510 + n);
  return Number.isNaN(density) ? -1 : Math.round(density);
};`,
    controls: `export const controls = () => [jStat.beta.pdf(0.5, 3, 2), jStat.beta.pdf(0, 2, 5), jStat.beta.pdf(-1, 1, 2)];`,
    action: "MeasureBetaEdge",
    expected: "510 + n",
    samples: [
      [511, 511],
      [-1, 512],
      [-1, 513],
      [-1, 514],
      [-1, 515],
      [-1, 516],
      [-1, 517],
      [-1, 518],
    ],
    fix: "Handle the endpoints before taking logarithms. At zero, return the second shape if the first is one. At one, return the first shape if the second is one. These shortcuts apply only when both shapes are positive, finite numbers.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -75,6 +75,8 @@ jStat.extend(jStat.beta, {
     if (alpha == 1 && beta == 1)
       return 1;
\x20
+    if (x === 0 && alpha === 1 && beta > 0 && Number.isFinite(beta)) return beta;
+    if (x === 1 && beta === 1 && alpha > 0 && Number.isFinite(alpha)) return alpha;
     if (alpha < 512 && beta < 512) {
       return (Math.pow(x, alpha - 1) * Math.pow(1 - x, beta - 1)) /
           jStat.betafn(alpha, beta);
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-beta-peak",
    file: "src/distribution.js",
    line: 105,
    title: "jStat places a beta mode outside the distribution",
    summary:
      "With shapes 0.5 and 2, the density falls from infinity at zero. The formula for an interior peak gives −1, outside the interval of possible values.",
    workload:
      "Fix the first shape at one half. Set the second to `n + 1`. Record the mode in thousandths of the unit interval.",
    calculation:
      "Both factors `x^(−1/2)` and `(1 − x)^n` decrease on the open interval. The only peak is at zero.",
    unit: "mode in thousandths",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => Math.round(1000 * jStat.beta.mode(0.5, n + 1));`,
    controls: `export const controls = () => [jStat.beta.mode(3, 5), jStat.beta.mode(1, 4)];`,
    action: "FindBetaPeak",
    expected: "0",
    samples: [
      [-1000, 0],
      [-333, 0],
      [-200, 0],
      [-143, 0],
      [-111, 0],
      [-91, 0],
      [-77, 0],
      [-67, 0],
    ],
    fix: "Select the boundary when only one exponent is negative and the other is nonnegative. Keep the existing result for an interior peak or for two competing endpoints.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -102,6 +102,8 @@ jStat.extend(jStat.beta, {
   },
\x20
   mode: function mode(alpha, beta) {
+    if (alpha < 1 && beta >= 1) return 0;
+    if (beta < 1 && alpha >= 1) return 1;
     return (alpha - 1 ) / ( alpha + beta - 2);
   },
\x20
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-density-support",
    file: "src/distribution.js",
    line: 380,
    title: "The Kumaraswamy density returned NaN outside the unit interval",
    summary:
      "With both shapes set to two, `jStat.kumaraswamy.pdf` took the logarithm of a negative number outside `[0, 1]`. Two test groups shared the name `kumaraswamy pdf`, so the second replaced the one checking these inputs.",
    workload:
      "Set both shapes to two. Evaluate the density at `−n` and `1 + n`. Count how many of the two calls return exactly zero. The original returns `NaN` for both.",
    calculation:
      "The cumulative probability is constant on each side of `[0, 1]`. It equals zero below the interval and one above it. Its derivative, the density, is zero on both sides.",
    unit: "zero densities",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const density = jStat.kumaraswamy.pdf;
  return Number(density(-n, 2, 2) === 0) + Number(density(1 + n, 2, 2) === 0);
};`,
    controls: `export const controls = () => [
  jStat.kumaraswamy.pdf(0, 1, 2),
  jStat.kumaraswamy.pdf(1, 2, 1),
  jStat.kumaraswamy.pdf(0.5, 2, 2),
  jStat.kumaraswamy.pdf(0.25, 3, 4),
];`,
    action: "CheckDensitySupport",
    expected: "2",
    samples: [
      [0, 2],
      [0, 2],
      [0, 2],
      [0, 2],
      [0, 2],
      [0, 2],
      [0, 2],
      [0, 2],
    ],
    fix: "Return zero outside the unit interval before evaluating the logarithms. Keep the existing formulas at the endpoints. Give the first test group its own name so the test runner checks both groups.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -373,6 +373,8 @@ jStat.extend(jStat.invgamma, {
 // extend kumaraswamy function with static methods
 jStat.extend(jStat.kumaraswamy, {
   pdf: function pdf(x, alpha, beta) {
+    if (x < 0 || x > 1)
+      return 0;
     if (x === 0 && alpha === 1)
       return beta;
     else if (x === 1 && beta === 1)
diff --git a/test/distribution/kumaraswamy-test.js b/test/distribution/kumaraswamy-test.js
--- a/test/distribution/kumaraswamy-test.js
+++ b/test/distribution/kumaraswamy-test.js
@@ -5,7 +5,7 @@ var suite = vows.describe('jStat.distribution');
 require('../env.js');
\x20
 suite.addBatch({
-  'kumaraswamy pdf': {
+  'kumaraswamy pdf outside support': {
     'topic': function() {
       return jStat;
     },
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-empty-slice",
    file: "src/core.js",
    line: 452,
    title: "jStat reads a full matrix row when the end offset is zero",
    summary:
      "The exclusive endpoint zero requests an empty prefix. The slice helper replaces it with the length of the row.",
    workload:
      "Ask for the prefix ending at zero in a row of `n` values. Count the entries in the returned array.",
    calculation:
      "The requested indices satisfy `0 ≤ index < 0`. This range contains no indices, regardless of the row width.",
    unit: "returned entries",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => jStat.slice([Array(n).fill(3)], { row: 0, col: { end: 0 } }).length;`,
    controls: `export const controls = () => jStat.slice([[1, 2]], { row: 0, col: { start: 1 } });`,
    action: "SliceBeforeZero",
    expected: "0",
    samples: [
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
    ],
    fix: "Use the dimension only for an omitted endpoint. Apply the same rule to slice assignment so reading and writing the same prefix agree.",
    patch: `diff --git a/src/core.js b/src/core.js
--- a/src/core.js
+++ b/src/core.js
@@ -449,7 +449,7 @@ jStat.slice = (function(){
     }
\x20
     start = start || 0;
-    end = end || list.length;
+    if (end === undefined) end = list.length;
     start = start >= 0 ? start : length + start;
     end = end >= 0 ? end : length + end;
     step = step || 1;
@@ -513,7 +513,7 @@ jStat.sliceAssign = function sliceAssign(A, rcSlice, B) {
       return A[rcSlice.row][rcSlice.col] = B;
     rcSlice.col = rcSlice.col || {};
     rcSlice.col.start = rcSlice.col.start || 0;
-    rcSlice.col.end = rcSlice.col.end || A[0].length;
+    if (rcSlice.col.end === undefined) rcSlice.col.end = A[0].length;
     rcSlice.col.step = rcSlice.col.step || 1;
     nl = jStat.arange(rcSlice.col.start,
                           Math.min(A.length, rcSlice.col.end),
@@ -528,7 +528,7 @@ jStat.sliceAssign = function sliceAssign(A, rcSlice, B) {
   if (isNumber(rcSlice.col)) {
     rcSlice.row = rcSlice.row || {};
     rcSlice.row.start = rcSlice.row.start || 0;
-    rcSlice.row.end = rcSlice.row.end || A.length;
+    if (rcSlice.row.end === undefined) rcSlice.row.end = A.length;
     rcSlice.row.step = rcSlice.row.step || 1;
     ml = jStat.arange(rcSlice.row.start,
                           Math.min(A[0].length, rcSlice.row.end),
@@ -544,10 +544,10 @@ jStat.sliceAssign = function sliceAssign(A, rcSlice, B) {
     B = [B];
   }
   rcSlice.row.start = rcSlice.row.start || 0;
-  rcSlice.row.end = rcSlice.row.end || A.length;
+  if (rcSlice.row.end === undefined) rcSlice.row.end = A.length;
   rcSlice.row.step = rcSlice.row.step || 1;
   rcSlice.col.start = rcSlice.col.start || 0;
-  rcSlice.col.end = rcSlice.col.end || A[0].length;
+  if (rcSlice.col.end === undefined) rcSlice.col.end = A[0].length;
   rcSlice.col.step = rcSlice.col.step || 1;
   ml = jStat.arange(rcSlice.row.start,
                         Math.min(A.length, rcSlice.row.end),
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-hypergeometric-cdf",
    file: "src/distribution.js",
    line: 965,
    title: "A fractional threshold includes the next hypergeometric outcome",
    summary:
      "The cumulative probability at 0.5 includes one success. A draw has an integer count, so the first jump after zero must occur at one.",
    workload:
      "Draw one item from a population of ten with `n` marked items. Ask for the probability of at most half a success. Express the answer in tenths.",
    calculation:
      "Only an unmarked draw qualifies. There are `10 − n` unmarked items. Complementing the draw before rounding can also move the threshold in the wrong direction.",
    unit: "cumulative probability in tenths",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => Math.round(10 * jStat.hypgeom.cdf(0.5, 10, n, 1));`,
    controls: `export const controls = () => [0, 1, 2].map(k => jStat.hypgeom.cdf(k, 10, 4, 2));`,
    action: "StopAtLastDraw",
    expected: "10 - n",
    samples: [
      [10, 9],
      [10, 8],
      [10, 7],
      [10, 6],
      [10, 5],
      [10, 4],
      [10, 3],
      [10, 2],
    ],
    fix: "Round the threshold down before testing the bounds or applying the symmetry rules. The loop then adds mass only through the last included integer.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -914,6 +914,7 @@ jStat.extend(jStat.hypgeom, {
     // m = number of successes in population
     // n = number of items drawn from population
\x20
+    x = Math.floor(x);
     if(x < 0 || x < m - (N - n)) {
       // It's impossible to have this few successes drawn or fewer.
       return 0;
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-hypergeometric-integers",
    file: "src/distribution.js",
    line: 830,
    title: "jStat accepts half a success in a draw",
    summary:
      "The guard for a hypergeometric probability evaluates `k !== k` before the bitwise OR. A count of 0.5 slips through and gets the probability of one success.",
    workload:
      "Draw two items from a population with four marked items and `n + 5` unmarked ones. Request the mass at half a success. Record one when the function returns its invalid-count marker.",
    calculation:
      "The count is the size of a subset of the two items. It can only be zero, one or two. The guard must return `false` before the recurrence begins.",
    unit: "rejected fractional counts",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => Number(jStat.hypgeom.pdf(0.5, n + 9, 4, 2) === false);`,
    controls: `export const controls = () => [0, 1, 2, 3].map(k => jStat.hypgeom.pdf(k, 10, 4, 2));`,
    action: "CountWholeDraws",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Use an integer check that preserves the existing invalid-count result and leaves the bounds test to handle whole numbers.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -827,7 +827,7 @@ jStat.extend(jStat.hypgeom, {
     // m = number of successes in population
     // n = number of items drawn from population
\x20
-    if(k !== k | 0) {
+    if (!Number.isInteger(k)) {
       return false;
     } else if(k < 0 || k < m - (N - n)) {
       // It's impossible to have this few successes drawn.
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-laplace-center",
    file: "src/distribution.js",
    line: 1235,
    title: "jStat turns the midpoint of a Laplace sample into NaN",
    summary:
      "A random source that returns exactly 0.5 should pick the center. The signed offset is zero, so the sign helper divides zero by zero.",
    workload:
      "Use jStat's public random source setter to supply the midpoint. Draw a sample centered at `n` with scale two and record −1 for `NaN`. Restore the original source afterward.",
    calculation:
      "The distribution is symmetric and its cumulative probability at the center is one half. The inverse transform at one half must return the center.",
    unit: "sample, with −1 for NaN",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const previous = jStat._random_fn;
  jStat.setRandom(() => 0.5);
  try {
    const sample = jStat.laplace.sample(n, 2);
    return Number.isNaN(sample) ? -1 : sample;
  } finally {
    jStat.setRandom(previous);
  }
};`,
    controls: `export const controls = () => { const previous = jStat._random_fn; try { return [0.25, 0.75].map(value => { jStat.setRandom(() => value); return jStat.laplace.sample(0, 1); }); } finally { jStat.setRandom(previous); } };`,
    action: "DrawLaplaceCenter",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Return the center for a zero offset before calling the sign helper. The two nonzero branches keep their original arithmetic.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -1232,6 +1232,7 @@ jStat.extend(jStat.laplace, {
   sample: function sample(mu, b) {
     var u = jStat._random_fn() - 0.5;
\x20
+    if (u === 0) return mu;
     return mu - (b * laplaceSign(u) * Math.log(1 - (2 * Math.abs(u))));
   }
 });
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-negative-pivot",
    file: "src/linearalgebra.js",
    line: 226,
    title: "jStat replaced a negative pivot with zero",
    summary:
      "For `−2x = −6` and `y = 1`, `gauss_elimination` returned `[NaN, NaN]` instead of `[3, 1]`. It compared `−2` with the absolute value of zero and swapped the rows.",
    workload:
      "Solve `−2x = −2n` and `y = 1` for each `n`. Record zero if the first coordinate isn't finite.",
    calculation:
      "The equations are independent. Dividing `−2n` by `−2` gives `x = n` for every system.",
    unit: "first coordinate, with zero for a nonfinite result",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const values = jStat.gauss_elimination([[-2, 0], [0, 1]], [[-2 * n], [1]]);
  return Number.isFinite(values[0]) ? values[0] : 0;
};`,
    controls: `export const controls = () => jStat.gauss_elimination([[2, 0], [1, 1]], [[4], [3]]);`,
    action: "ChooseEliminationPivot",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Compare the absolute values of both pivot candidates. A row swap can select another negative pivot, so use its absolute value in every subsequent comparison.",
    patch: `diff --git a/src/linearalgebra.js b/src/linearalgebra.js
--- a/src/linearalgebra.js
+++ b/src/linearalgebra.js
@@ -223,7 +223,7 @@ jStat.extend({
       pivot = a[i][i];
       j = i;
       for (k = i + 1; k < m; k++) {
-        if (pivot < Math.abs(a[k][i])) {
+        if (Math.abs(pivot) < Math.abs(a[k][i])) {
           pivot = a[k][i];
           j = k;
         }
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-pareto-median",
    file: "src/distribution.js",
    line: 585,
    title: "jStat placed the Pareto median above the 87th percentile for shape two",
    summary:
      "With scale one and shape two, `pareto.median` returned twice the value of `pareto.inv(0.5, 1, 2)`. The cumulative probability at the reported median was `0.875`.",
    workload:
      "Compute the median for shape two and scale `n`. Evaluate the distribution's cumulative probability at that median, multiply by `1000` and round to the nearest integer.",
    calculation:
      "The cumulative distribution function is continuous and strictly increasing above the scale. Its value at the median is `0.5`, so the rounded result must be `500`.",
    unit: "cumulative probability in thousandths",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => Math.round(1000 * jStat.pareto.cdf(jStat.pareto.median(n, 2), n, 2));`,
    controls: `export const controls = () => [jStat.pareto.inv(0.25, 3, 2), jStat.pareto.cdf(3, 2, 3)];`,
    action: "FindParetoMedian",
    expected: "500",
    samples: [
      [875, 500],
      [875, 500],
      [875, 500],
      [875, 500],
      [875, 500],
      [875, 500],
      [875, 500],
      [875, 500],
    ],
    fix: "The original formula multiplied the scale by `shape × √2`. Use `pareto.inv` at probability `0.5` to multiply the scale by `2^(1 / shape)`.\n\nThis uses the same arithmetic as the inverse function. For very small shapes its denominator can still round to zero even when the median is finite.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -582,7 +582,7 @@ jStat.extend(jStat.pareto, {
   },
\x20
   median: function median(scale, shape) {
-    return scale * (shape * Math.SQRT2);
+    return jStat.pareto.inv(0.5, scale, shape);
   },
\x20
   mode: function mode(scale/*, shape*/) {
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-pareto-scale",
    file: "src/distribution.js",
    line: 581,
    title: "jStat squared the scale in the Pareto mean for shape two",
    summary:
      "For shape two, the Pareto mean is twice the scale. `pareto.mean(3, 2)` returned `18` instead of `6`.",
    workload:
      "Set the shape to two and pass each scale `n` to `pareto.mean`. At scale one the two formulas agree, which hides the extra exponent.",
    calculation:
      "For shape two, the survival probability is one from zero to `n` and `(n / x)²` above `n`. Integrating over each region gives `n`, so the mean is `2n`.",
    unit: "mean",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => jStat.pareto.mean(n, 2);`,
    controls: `export const controls = () => [jStat.pareto.mean(1, 3), jStat.pareto.mean(2, 1)];`,
    action: "ScaleParetoMean",
    expected: "2 * n",
    samples: [
      [2, 2],
      [8, 4],
      [18, 6],
      [32, 8],
      [50, 10],
      [72, 12],
      [98, 14],
      [128, 16],
    ],
    fix: "Replace `scale^shape` with `scale` in the numerator. Keep returning `undefined` for shapes at or below one.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -578,7 +578,7 @@ jStat.extend(jStat.pareto, {
   mean: function mean(scale, shape) {
     if (shape <= 1)
       return undefined;
-    return (shape * Math.pow(scale, shape)) / (shape - 1);
+    return (shape / (shape - 1)) * scale;
   },
\x20
   median: function median(scale, shape) {
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-poisson-mass",
    file: "src/distribution.js",
    line: 1009,
    title: "jStat returned NaN for the Poisson probability at the mean",
    summary:
      "`jStat.poisson.pdf(200, 200)` returned `NaN` instead of about `0.028`. Both the power and the factorial overflowed.",
    workload:
      "Set the mean and the event count to `100 + 20n`. Record one if the result agrees with the recurrence within a relative error of `1e-8`.",
    calculation:
      "The probability of zero events is `exp(−λ)`. Each successive probability multiplies the last by `λ / k`. This gives an independent comparison without forming a large power or factorial.",
    unit: "matching probabilities",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const rate = 100 + 20 * n;
  const mass = jStat.poisson.pdf(rate, rate);
  let probability = Math.exp(-rate);
  for (let k = 1; k <= rate; k++) probability *= rate / k;
  return Number(Math.abs(mass / probability - 1) < 1e-8);
};`,
    controls: `export const controls = () => [jStat.poisson.pdf(0, 0), jStat.poisson.pdf(1, 3), jStat.poisson.pdf(2, 0)];`,
    action: "ComputePoissonMass",
    expected: "1",
    samples: [
      [1, 1],
      [1, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "When the power or factorial overflows, compute `k log(λ) − λ − log(k!)` before exponentiating. Keep the direct calculation for small inputs, including a rate of zero.\n\nThe check covers means from 120 to 260 with the event count equal to the mean. Subtracting two large logarithms can still lose precision at much larger counts. The direct calculation can also round a small probability to zero when the mean is large.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -1006,7 +1006,11 @@ jStat.extend(jStat.poisson, {
       return 0;
     }
\x20
-    return Math.pow(l, k) * Math.exp(-l) / jStat.factorial(k);
+    var power = Math.pow(l, k);
+    if (k > 170 || !isFinite(power)) {
+      return Math.exp(k * Math.log(l) - l - jStat.gammaln(k + 1));
+    }
+    return power * Math.exp(-l) / jStat.factorial(k);
   },
\x20
   cdf: function cdf(x, l) {
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-rectangular-assignment",
    file: "src/core.js",
    line: 519,
    title: "jStat swapped the row and column limits in sliceAssign",
    summary:
      "Writing three entries into a matrix with one row changed only the first cell. `sliceAssign` limited a row assignment to the matrix height and a column assignment to its width.",
    workload:
      "Fill an entire row of width `n` and an entire column of height `n`. Add the number of updated cells in the two matrices.",
    calculation:
      "Each assignment addresses `n` cells. The matrices share no storage, so exactly `2n` cells should change.",
    unit: "written cells",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const row = [Array(n).fill(0)];
  const column = Array.from({ length: n }, () => [0]);
  const entries = Array(n).fill(1);
  jStat.sliceAssign(row, { row: 0 }, entries);
  jStat.sliceAssign(column, { col: 0 }, entries);
  return row[0].filter(Boolean).length + column.filter(cell => cell[0]).length;
};`,
    controls: `export const controls = () => jStat.sliceAssign([[0, 0], [0, 0]], { row: 1 }, [1, 2]);`,
    action: "WriteRectangularSlice",
    expected: "2 * n",
    samples: [
      [2, 2],
      [2, 4],
      [2, 6],
      [2, 8],
      [2, 10],
      [2, 12],
      [2, 14],
      [2, 16],
    ],
    fix: "Use the row width for column indices and the matrix height for row indices. Count negative bounds from the end of that axis before clipping them. Keep an explicit stop of zero. For reverse slices, use a stop before index zero when the caller omits it. An explicit `-1` refers to the last element.\n\nThis change covers a single row or column with a separate array of values. It leaves assignments between two ranges unchanged. Reversing a row in place can still overwrite values before the code reads them.",
    patch: `diff --git a/src/core.js b/src/core.js
index fa08d7c..7a00d1d 100644
--- a/src/core.js
+++ b/src/core.js
@@ -508,16 +508,31 @@ jStat.slice = (function(){
 // A=[[1,2,3],[4,0,0],[7,0,0]]
 jStat.sliceAssign = function sliceAssign(A, rcSlice, B) {
   var nl, ml;
+
+  function indices(range, length) {
+    var step = range.step || 1;
+    var reverse = step < 0;
+    var first = reverse ? -1 : 0;
+    var last = reverse ? length - 1 : length;
+
+    function bound(value, fallback) {
+      // A missing reverse stop lies before index 0. An explicit -1
+      // refers to the last element.
+      if (value == null)
+        return fallback;
+      if (value < 0)
+        value += length;
+      return Math.max(first, Math.min(last, value));
+    }
+
+    return jStat.arange(bound(range.start, reverse ? last : first),
+                        bound(range.end, reverse ? first : last), step);
+  }
+
   if (isNumber(rcSlice.row)) {
     if (isNumber(rcSlice.col))
       return A[rcSlice.row][rcSlice.col] = B;
-    rcSlice.col = rcSlice.col || {};
-    rcSlice.col.start = rcSlice.col.start || 0;
-    rcSlice.col.end = rcSlice.col.end || A[0].length;
-    rcSlice.col.step = rcSlice.col.step || 1;
-    nl = jStat.arange(rcSlice.col.start,
-                          Math.min(A.length, rcSlice.col.end),
-                          rcSlice.col.step);
+    nl = indices(rcSlice.col || {}, A[0].length);
     var m = rcSlice.row;
     nl.forEach(function(n, i) {
       A[m][n] = B[i];
@@ -526,13 +541,7 @@ jStat.sliceAssign = function sliceAssign(A, rcSlice, B) {
   }
\x20
   if (isNumber(rcSlice.col)) {
-    rcSlice.row = rcSlice.row || {};
-    rcSlice.row.start = rcSlice.row.start || 0;
-    rcSlice.row.end = rcSlice.row.end || A.length;
-    rcSlice.row.step = rcSlice.row.step || 1;
-    ml = jStat.arange(rcSlice.row.start,
-                          Math.min(A[0].length, rcSlice.row.end),
-                          rcSlice.row.step);
+    ml = indices(rcSlice.row || {}, A.length);
     var n = rcSlice.col;
     ml.forEach(function(m, j) {
       A[m][n] = B[j];
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-single-determinant",
    file: "src/linearalgebra.js",
    line: 184,
    title: "jStat returned zero for the determinant of a 1 × 1 matrix",
    summary:
      "`jStat.det([[3]])` returned `0` instead of `3`. Expanding the only entry left an empty minor. The recursive call started at zero and had no columns to visit.",
    workload: "Call `jStat.det` on `[[n]]`. This skips the special case for a `2 × 2` matrix.",
    calculation: "The determinant of a `1 × 1` matrix equals its only entry, `n`.",
    unit: "determinant",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => jStat.det([[n]]);`,
    controls: `export const controls = () => jStat.det([[2, 1], [3, 5]]);`,
    action: "ExpandDeterminant",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Return the only entry directly for a `1 × 1` matrix. Keep the existing shortcut for a `2 × 2` matrix.",
    patch: `diff --git a/src/linearalgebra.js b/src/linearalgebra.js
--- a/src/linearalgebra.js
+++ b/src/linearalgebra.js
@@ -181,6 +181,7 @@ jStat.extend({
\x20
   // calculate the determinant of a matrix
   det: function det(a) {
+    if (a.length === 1) return a[0][0];
     if (a.length === 2) {
       return a[0][0] * a[1][1] - a[0][1] * a[1][0];
     }
`,
  },
  {
    kind: "correctness",
    name: "jstat",
    project: "jStat",
    slug: "jstat-uniform-midpoint",
    file: "src/distribution.js",
    line: 710,
    title: "jStat returned NaN for the median of a uniform distribution",
    summary:
      "`uniform.median(2, 6)` returned `NaN` instead of `4`. It passed the two endpoints to `jStat.mean`, which expects an array.",
    workload:
      "Compute the median for the interval from `n` to `n + 4`. Record `−1` when the calculation returns `NaN`.",
    calculation:
      "Each interval has constant density and width four. Its left and right halves meet at `n + 2`.",
    unit: "median, with −1 for NaN",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const median = jStat.uniform.median(n, n + 4);
  return Number.isNaN(median) ? -1 : median;
};`,
    controls: `export const controls = () => [jStat.uniform.mean(-1, 5), jStat.uniform.inv(0.5, -1, 5)];`,
    action: "ReadUniformMedian",
    expected: "n + 2",
    samples: [
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
      [-1, 9],
      [-1, 10],
    ],
    fix: "Add the endpoints and divide by two. If the sum overflows, halve each endpoint before adding. For example, the midpoint of `1e308` and `1.2e308` is `1.1e308` even though their sum exceeds the largest finite number.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -707,7 +707,8 @@ jStat.extend(jStat.uniform, {
   },
\x20
   median: function median(a, b) {
-    return jStat.mean(a, b);
+    var sum = a + b;
+    return isFinite(sum) ? sum / 2 : a / 2 + b / 2;
   },
\x20
   mode: function mode(/*a, b*/) {
`,
  },
  {
    kind: "correctness",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-bigint-copy",
    file: "lodash.js",
    line: 329,
    title: "Lodash returned an empty object when cloning a BigInt64Array",
    summary:
      "`cloneDeep(new BigInt64Array([1n]))` returned `{}`. Lodash can copy a buffer and reconstruct its typed array view, but its list of supported types omits `BigInt64Array` and `BigUint64Array`. A top-level clone of either type falls back to an empty object.",
    workload:
      "Fill a `BigInt64Array` of length `n` with `1n`. Clone it, change the first element of the source and count the ones in the clone.",
    calculation:
      "A deep copy must remain a separate typed array with the original `n` entries, even after the source changes.",
    unit: "retained integers",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => {
  const source = new BigInt64Array(n).fill(1n);
  const copy = lodash.cloneDeep(source);
  source[0] = 0n;
  return copy instanceof BigInt64Array ? copy.filter(value => value === 1n).length : 0;
};`,
    controls: `export const controls = () => [lodash.cloneDeep(new Uint8Array([1, 2])), lodash.cloneDeep([3n]), lodash.cloneDeep(new Int32Array([4]))];`,
    action: "CloneIntegerView",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Register `BigInt64Array` and `BigUint64Array` in the type and clone tables. Use `cloneTypedArray` to preserve each view's offset and length.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -118,6 +118,8 @@
       dataViewTag = '[object DataView]',
       float32Tag = '[object Float32Array]',
       float64Tag = '[object Float64Array]',
+      bigInt64Tag = '[object BigInt64Array]',
+      bigUint64Tag = '[object BigUint64Array]',
       int8Tag = '[object Int8Array]',
       int16Tag = '[object Int16Array]',
       int32Tag = '[object Int32Array]',
@@ -308,6 +310,7 @@
   /** Used to identify \`toStringTag\` values of typed arrays. */
   var typedArrayTags = {};
   typedArrayTags[float32Tag] = typedArrayTags[float64Tag] =
+  typedArrayTags[bigInt64Tag] = typedArrayTags[bigUint64Tag] =
   typedArrayTags[int8Tag] = typedArrayTags[int16Tag] =
   typedArrayTags[int32Tag] = typedArrayTags[uint8Tag] =
   typedArrayTags[uint8ClampedTag] = typedArrayTags[uint16Tag] =
@@ -327,6 +330,7 @@
   cloneableTags[arrayBufferTag] = cloneableTags[dataViewTag] =
   cloneableTags[boolTag] = cloneableTags[dateTag] =
   cloneableTags[float32Tag] = cloneableTags[float64Tag] =
+  cloneableTags[bigInt64Tag] = cloneableTags[bigUint64Tag] =
   cloneableTags[int8Tag] = cloneableTags[int16Tag] =
   cloneableTags[int32Tag] = cloneableTags[mapTag] =
   cloneableTags[numberTag] = cloneableTags[objectTag] =
@@ -6291,6 +6295,7 @@
           return cloneDataView(object, isDeep);
\x20
         case float32Tag: case float64Tag:
+        case bigInt64Tag: case bigUint64Tag:
         case int8Tag: case int16Tag: case int32Tag:
         case uint8Tag: case uint8ClampedTag: case uint16Tag: case uint32Tag:
           return cloneTypedArray(object, isDeep);
`,
  },
  {
    kind: "correctness",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-last-undefined",
    file: "lodash.js",
    line: 7735,
    title: "lastIndexOf found undefined past the end of the array",
    summary:
      "`lastIndexOf([1, 2], undefined)` returned `2` instead of `-1`. By default, the search starts at the array length. Reading that index returns `undefined` before the search checks any elements.",
    workload:
      "Search a dense list of `n` consecutive numbers for `undefined`. Omit the starting position.",
    calculation: "Every element is a number, so the search should return `-1`.",
    unit: "reported index",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => lodash.lastIndexOf(Array.from({ length: n }, (_, index) => index), undefined);`,
    controls: `export const controls = () => [lodash.lastIndexOf([], undefined), lodash.lastIndexOf([1, undefined], undefined, 1), lodash.lastIndexOf([1, 2, 1], 1), lodash.lastIndexOf([NaN, 2], NaN)];`,
    action: "SearchLastItem",
    expected: "-1",
    samples: [
      [1, -1],
      [2, -1],
      [3, -1],
      [4, -1],
      [5, -1],
      [6, -1],
      [7, -1],
      [8, -1],
    ],
    fix: "Start the inclusive reverse search at `length - 1`. Preserve the return value for empty arrays and the handling of explicit starting indices.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -7732,7 +7732,7 @@
       if (!length) {
         return -1;
       }
-      var index = length;
+      var index = length - 1;
       if (fromIndex !== undefined) {
         index = toInteger(fromIndex);
         index = index < 0 ? nativeMax(length + index, 0) : nativeMin(index, length - 1);
`,
  },
  {
    kind: "correctness",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-view-boundary",
    file: "lodash.js",
    line: 5792,
    title: "A byte outside a DataView changes its equality result",
    summary:
      "The comparison checks that two views have the same length and offset. It then discards both boundaries and compares the complete backing buffers, including bytes that neither view exposes.",
    workload:
      "Use two one-byte views at offset `n` with identical contents. Change a byte before the views begin and record whether the views compare equal.",
    calculation:
      "Both visible byte sequences contain a single zero. The different prefix is outside the compared range and should leave the views equal.",
    unit: "equal views",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => {
  const left = new Uint8Array(n + 1);
  const right = new Uint8Array(n + 1);
  right[n - 1] = 1;
  return Number(lodash.isEqual(new DataView(left.buffer, n, 1), new DataView(right.buffer, n, 1)));
};`,
    controls: `export const controls = () => [lodash.isEqual(new DataView(Uint8Array.of(1).buffer), new DataView(Uint8Array.of(2).buffer)), lodash.isEqual(new ArrayBuffer(2), new ArrayBuffer(2))];`,
    action: "CompareViewRange",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Compare byte arrays over the two visible ranges. Keep the length and offset check for views and the full-buffer comparison for whole ArrayBuffers.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -5789,8 +5789,10 @@
               (object.byteOffset != other.byteOffset)) {
             return false;
           }
-          object = object.buffer;
-          other = other.buffer;
+          return equalFunc(
+            new Uint8Array(object.buffer, object.byteOffset, object.byteLength),
+            new Uint8Array(other.buffer, other.byteOffset, other.byteLength)
+          );
\x20
         case arrayBufferTag:
           if ((object.byteLength != other.byteLength) ||
`,
  },
  {
    kind: "correctness",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-xor-single",
    file: "lodash.js",
    line: 4478,
    title: "xorBy ignored its grouping key for a single array",
    summary:
      "`xorBy([1.2, 1.3], Math.floor)` returned both values. Adding an empty second array returned `[1.2]`. With one array, Lodash calls `baseUniq` without the grouping function.",
    workload:
      "Create one array of `n` pairs of distinct integers. Choose the pairs so `Math.floor(x / 2)` gives one key per pair and `n` distinct keys in all. Pass the array and that grouping function to `xorBy` and count the results.",
    calculation:
      "The array has `n` distinct keys. With no second array to exclude any keys, `xorBy` should return the first element for each key.",
    unit: "representatives",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => lodash.xorBy(Array.from({ length: 2 * n }, (_, index) => index), (value: number) => Math.floor(value / 2)).length;`,
    controls: `export const controls = () => [lodash.xor([1, 1, 2]), lodash.xorBy([1.5, 2.1], [1.1], Math.floor), lodash.xorWith([1, 1], Object.is), lodash.xor()];`,
    action: "SelectExclusiveGroup",
    expected: "n",
    samples: [
      [2, 1],
      [4, 2],
      [6, 3],
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
    ],
    fix: "Pass the iteratee and comparator to `baseUniq` in the single array case, as Lodash does for multiple arrays.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -4475,7 +4475,7 @@
     function baseXor(arrays, iteratee, comparator) {
       var length = arrays.length;
       if (length < 2) {
-        return length ? baseUniq(arrays[0]) : [];
+        return length ? baseUniq(arrays[0], iteratee, comparator) : [];
       }
       var index = -1,
           result = Array(length);
`,
  },
  {
    kind: "correctness",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-conversion-accuracy",
    file: "src/duration.js",
    line: 124,
    title: "Luxon kept a 365-day year after switching to long-term conversion",
    summary:
      'Switching `conversionAccuracy` to `"longterm"` changed the setting but kept the original conversion matrix. The constructor gives that matrix priority over the new setting, so a year still converts to 365 days instead of 365.2425.',
    workload:
      "Create a duration of `n` years in the default mode. Switch to [long-term conversion](https://github.com/moment/luxon/blob/4262a38ded7762e22608a9feb9f117b40d338ced/docs/math.md#L232-L257) with `reconfigure`. Convert to days, multiply by 400 and round to the nearest integer.",
    calculation:
      "The long-term matrix spreads 146,097 days over a Gregorian cycle of 400 years. Multiplying the day count by 400 should give `146097 * n`.",
    unit: "the results in units of 1/400 of a day",
    example: `import { Duration } from "./package/src/luxon.js";

export const run = (n: number) => {
  const years = Duration.fromObject({ years: n });
  const accurate = years.reconfigure({ conversionAccuracy: "longterm" });
  return Math.round(accurate.as("days") * 400);
};`,
    controls: `export const controls = () => [Duration.fromObject({years: 1}).reconfigure({locale: 'fr'}).as('days'), Duration.fromObject({years: 1}, {conversionAccuracy: 'longterm'}).plus({days: 3}).as('days')];`,
    action: "ChangeConversion",
    expected: "146097 * n",
    samples: [
      [146000, 146097],
      [292000, 292194],
      [438000, 438291],
      [584000, 584388],
      [730000, 730485],
      [876000, 876582],
      [1022000, 1022679],
      [1168000, 1168776],
    ],
    fix: "Let the constructor pick a new built-in matrix when the accuracy changes. Keep custom matrices and preserve the existing one when changing only display options.",
    patch: `diff --git a/src/duration.js b/src/duration.js
--- a/src/duration.js
+++ b/src/duration.js
@@ -121,7 +121,9 @@ function clone(dur, alts, clear = false) {
     values: clear ? alts.values : { ...dur.values, ...(alts.values || {}) },
     loc: dur.loc.clone(alts.loc),
     conversionAccuracy: alts.conversionAccuracy || dur.conversionAccuracy,
-    matrix: alts.matrix || dur.matrix,
+    matrix: alts.matrix || (alts.conversionAccuracy &&
+      alts.conversionAccuracy !== dur.conversionAccuracy &&
+      (dur.matrix === casualMatrix || dur.matrix === accurateMatrix) ? undefined : dur.matrix),
   };
   return new Duration(conf);
 }
`,
  },
  {
    kind: "correctness",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-empty-day-count",
    file: "src/interval.js",
    line: 260,
    title: "A zero-length interval at noon counts as a whole calendar date",
    summary:
      "Counting days floors both endpoints to midnight and adds one when the end falls later in the day. That adjustment also runs when the start and end are the same instant.",
    workload:
      "Create an interval with both endpoints at noon on January `n` in UTC. Ask how many calendar days the interval includes, even in part.",
    calculation:
      "An interval includes its start and excludes its end. When they coincide there are no included instants and therefore no calendar dates.",
    unit: "calendar days",
    example: `import { DateTime, Interval } from "./package/src/luxon.js";

export const run = (n: number) => {
  const time = DateTime.utc(2024, 1, n, 12);
  return Interval.fromDateTimes(time, time).count("days");
};`,
    controls: `export const controls = () => [Interval.after(DateTime.utc(2024, 1, 1), {days: 1}).count('days'), Interval.after(DateTime.utc(2024, 1, 1, 12), {hours: 14}).count('days'), Interval.invalid('missing').count('days'), Interval.prototype.lastDateTime];`,
    action: "CountIncludedDates",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Return zero before rounding an empty interval's endpoints. The same interval has no last included instant, so the last-date accessor should return null.",
    patch: `diff --git a/src/interval.js b/src/interval.js
--- a/src/interval.js
+++ b/src/interval.js
@@ -202,7 +202,7 @@ export default class Interval {
    * @type {DateTime}
    */
   get lastDateTime() {
-    return this.isValid ? (this.e ? this.e.minus(1) : null) : null;
+    return this.isValid && this.e && !this.isEmpty() ? this.e.minus(1) : null;
   }
\x20
   /**
@@ -249,6 +249,7 @@ export default class Interval {
    */
   count(unit = "milliseconds", opts) {
     if (!this.isValid) return NaN;
+    if (this.isEmpty()) return 0;
     const start = this.start.startOf(unit, opts);
     let end;
     if (opts?.useLocaleWeeks) {
`,
  },
  {
    kind: "correctness",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-invalid-locale",
    file: "src/duration.js",
    line: 731,
    title: "Changing the locale turned an invalid duration into a valid zero",
    summary:
      "After a failed parse, switching to French produced a valid duration with no units. The clone copied the values and display options but omitted the reason the parse failed.",
    workload:
      "Parse a duration of `n` hours without the required `T` before the hours field. Set the display locale to French and record `1` if Luxon considers the result valid.",
    calculation:
      "All eight inputs lack the required `T`. Changing the locale should leave all eight invalid.",
    unit: "valid durations",
    example: `import { Duration } from "./package/src/luxon.js";

export const run = (n: number) => {
  const parsed = Duration.fromISO("P" + n + "H");
  return Number(parsed.reconfigure({ locale: "fr" }).isValid);
};`,
    controls: `export const controls = () => [Duration.fromISO('PT3H').reconfigure({locale:'fr'}).locale, Duration.fromISO('P2D').reconfigure().as('days')];`,
    action: "ChangeDurationLocale",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Use the same invalid-duration rule as the unit setters. Return the failed parse unchanged, including the original explanation.",
    patch: `diff --git a/src/duration.js b/src/duration.js
--- a/src/duration.js
+++ b/src/duration.js
@@ -726,6 +726,7 @@ export default class Duration {
    * @return {Duration}
    */
   reconfigure({ locale, numberingSystem, conversionAccuracy, matrix } = {}) {
+    if (!this.isValid) return this;
     const loc = this.loc.clone({ locale, numberingSystem });
     const opts = { loc, matrix, conversionAccuracy };
     return clone(this, opts);
`,
  },
  {
    kind: "correctness",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-named-zone-interval",
    file: "src/interval.js",
    line: 137,
    title: "Luxon failed to parse its own ISO interval with Europe/Paris zone names",
    summary:
      "`Interval.fromISO` parsed the default `toISO()` output. With zone names enabled, it mistook the slash in `[Europe/Paris]` for the separator between endpoints.",
    workload:
      "Start at midnight in Paris on January 1 and add `n` days. Serialize with extended zone names, then parse with zone preservation. Read the length in hours, or zero for an invalid interval.",
    calculation:
      "Paris stays at the same offset throughout these January dates. Both endpoints identify valid instants exactly `24n` hours apart.",
    unit: "hours",
    example: `import { DateTime, Interval } from "./package/src/luxon.js";

export const run = (n: number) => {
  const start = DateTime.fromISO("2024-01-01", { zone: "Europe/Paris" });
  const text = Interval.after(start, { days: n }).toISO({ extendedZone: true });
  const interval = Interval.fromISO(text, { setZone: true });
  return interval.isValid ? interval.length("hours") : 0;
};`,
    controls: `export const controls = () => ['2024-01-01/2024-01-02', '2024-01-01/P3D', 'P1D/2024-01-02', '2024-01-01'].map(text => Interval.fromISO(text).length('hours'));`,
    action: "SplitZoneInterval",
    expected: "24 * n",
    samples: [
      [0, 24],
      [0, 48],
      [0, 72],
      [0, 96],
      [0, 120],
      [0, 144],
      [0, 168],
      [0, 192],
    ],
    fix: "Split at the first slash outside square brackets. Pass both complete parts to the existing date and duration parsers, preserving slashes in either zone name.\n\nThe patch below targets `Interval.fromISO` at `4262a38`. In the [interval parser at f427515](https://github.com/moment/luxon/blob/f427515a38f6a671f8de663e6bcc040ed81f114e/src/interval.js#L136-L163), change only how the parser splits the input. Keep the handling of partial dates.",
    patch: `diff --git a/src/interval.js b/src/interval.js
--- a/src/interval.js
+++ b/src/interval.js
@@ -134,7 +134,15 @@ export default class Interval {
    * @return {Interval}
    */
   static fromISO(text, opts) {
-    const [s, e] = (text || "").split("/", 2);
+    const value = text || "";
+    let inZone = false, separator = 0;
+    for (; separator < value.length; separator++) {
+      const char = value[separator];
+      if (char === "[") inZone = true;
+      if (char === "]") inZone = false;
+      if (char === "/" && !inZone) break;
+    }
+    const s = value.slice(0, separator), e = value.slice(separator + 1);
     if (s && e) {
       let start, startIsValid;
       try {
`,
  },
  {
    kind: "correctness",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-seventh-endpoint",
    file: "src/interval.js",
    line: 384,
    title: "Dividing 61 milliseconds into seven parts loses the last millisecond",
    summary:
      "Multiplying a rounded seventh by seven leaves the final boundary short of the endpoint. The split creates one more part and then discards it. A JavaScript Date truncates the seventh endpoint to 60 milliseconds.",
    workload:
      "Start at the Unix epoch and divide an interval into seven equal parts. Begin with 61 milliseconds and double the length at each input. Record the final endpoint as a native Date.",
    calculation:
      "Adjacent parts must cover the source interval. For each length, the difference between the original end and the final converted endpoint must be zero.",
    unit: "missing milliseconds",
    example: `import { DateTime, Interval } from "./package/src/luxon.js";

export const run = (n: number) => {
  const length = 61 * 2 ** (n - 1);
  const parts = Interval.after(DateTime.fromMillis(0), length).divideEqually(7);
  return length - parts.at(-1).end.toJSDate().getTime();
};`,
    controls: `export const controls = () => [0, 1, 60, 90].map(length => Interval.after(DateTime.utc(2024, 1, 1), length).divideEqually(3).map(part => part.length()));`,
    action: "PartitionInterval",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Use the exact end of the input for the last requested part if multiplication has rounded it down. Leave interior divisions and exact splits unchanged.",
    patch: `diff --git a/src/interval.js b/src/interval.js
--- a/src/interval.js
+++ b/src/interval.js
@@ -381,7 +381,11 @@ export default class Interval {
    */
   divideEqually(numberOfParts) {
     if (!this.isValid) return [];
-    return this.splitBy(this.length() / numberOfParts).slice(0, numberOfParts);
+    const parts = this.splitBy(this.length() / numberOfParts).slice(0, numberOfParts);
+    if (parts.length && parts.length === numberOfParts && +parts[parts.length - 1].end !== +this.e) {
+      parts[parts.length - 1] = parts[parts.length - 1].set({ end: this.e });
+    }
+    return parts;
   }
\x20
   /**
`,
  },
  {
    kind: "correctness",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-translated-correlation",
    file: "src/function/statistics/corr.js",
    line: 72,
    title: "Adding a constant to one series erased a perfect correlation",
    summary:
      "`corr` computes a variance term by subtracting two large, nearly equal products. A large offset can make those products round to the same number, leaving a denominator of zero.",
    workload:
      "Correlate `[10¹⁰ − n, 10¹⁰, 10¹⁰ + n]` with `[−n, 0, n]`. Record `1` when the result is within `10⁻¹²` of 1. A `0` means the check failed. The original function returned `Infinity` for all eight inputs.",
    calculation:
      "The series differ only by an additive constant. Both have nonzero variance and their centered samples are identical, so their correlation is exactly one.",
    unit: "unit correlations",
    example: `import math from "./package/src/defaultInstance.js";

export const run = (n: number) => {
  const offset = 1e10;
  const result = math.corr([offset - n, offset, offset + n], [-n, 0, n]);
  return Number(Math.abs(result - 1) < 1e-12);
};`,
    controls: `export const controls = () => [math.corr([1, 2, 3], [3, 2, 1]), math.corr([1, 1], [1, 2]), math.corr([1, 2.2, 3, 4.8, 5], [4, 5.3, 6.6, 7, 8])];`,
    action: "CorrelateOffsetSeries",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "For finite numbers, use centered products when either series has a range smaller than both `|min|` and `|max|`. Scale each such series to `[0, 1]` by subtracting its minimum and dividing by its range. Divide any other series by its largest absolute value. Return `NaN` for zero variance.\n\nUse compensated summation for the means and centered products. Limit the coefficient to `[−1, 1]` to account for rounding. Keep the existing calculation for generic numeric types.",
    patch: `diff --git a/src/function/statistics/corr.js b/src/function/statistics/corr.js
--- a/src/function/statistics/corr.js
+++ b/src/function/statistics/corr.js
@@ -63,6 +63,19 @@
   }
   function correlation (A, B) {
     const n = A.length
+    const x = normalization(A)
+    const y = normalization(B)
+    if (x && y && (x.offset !== 0 || y.offset !== 0)) {
+      if (x.scale === 0 || y.scale === 0) return NaN
+
+      // Avoid subtracting nearly equal products when a series has a large offset.
+      const a = center(A, x)
+      const b = center(B, y)
+      const numerator = dot(a, b)
+      const denominator = Math.sqrt(dot(a, a) * dot(b, b))
+      return Math.max(-1, Math.min(1, numerator / denominator))
+    }
+
     const sumX = sum(A)
     const sumY = sum(B)
     const sumXY = A.reduce((acc, x, index) => add(acc, multiply(x, B[index])), 0)
@@ -72,4 +85,45 @@
     const denominator = sqrt(multiply(subtract(multiply(n, sumXSquare), pow(sumX, 2)), subtract(multiply(n, sumYSquare), pow(sumY, 2))))
     return divide(numerator, denominator)
   }
+
+  function normalization (values) {
+    if (!Array.isArray(values) || !values.length) return null
+    let min = Infinity
+    let max = -Infinity
+    for (const value of values) {
+      if (!Number.isFinite(value)) return null
+      min = Math.min(min, value)
+      max = Math.max(max, value)
+    }
+
+    // When the range is smaller than both magnitudes, subtracting min is exact.
+    // Otherwise scale around zero to avoid overflow for opposite extremes.
+    const range = max - min
+    return range < Math.min(Math.abs(min), Math.abs(max))
+      ? { offset: min, scale: range }
+      : { offset: 0, scale: Math.max(Math.abs(min), Math.abs(max)) }
+  }
+
+  function center (values, { offset, scale }) {
+    const scaleValue = value => (value - offset) / scale
+    const mean = compensatedSum(values, scaleValue) / values.length
+    return values.map(value => scaleValue(value) - mean)
+  }
+
+  function dot (a, b) {
+    return compensatedSum(a, (value, i) => value * b[i])
+  }
+
+  // Kahan summation for the mean and the centered products.
+  function compensatedSum (values, term) {
+    let total = 0
+    let correction = 0
+    for (let i = 0; i < values.length; i++) {
+      const adjusted = term(values[i], i) - correction
+      const next = total + adjusted
+      correction = (next - total) - adjusted
+      total = next
+    }
+    return total
+  }
 })
`,
  },
  {
    kind: "correctness",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-typed-frequencies",
    file: "src/function/statistics/mode.js",
    line: 64,
    title: "Mode combines numbers with their text labels",
    summary:
      '`mode` counts values using object keys. A number and its decimal spelling address the same entry, so a list with both `1` and `"1"` can appear to have only one mode.',
    workload:
      "Use the integers one through `n` and one string spelling of each. Count the values returned as modes.",
    calculation:
      "Each number and each string appears exactly once. All `2n` distinct values tie for the greatest frequency.",
    unit: "modes",
    example: `import math from "./package/src/defaultInstance.js";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index + 1);
  return math.mode([...values, ...values.map(String)]).length;
};`,
    controls: `export const controls = () => [math.mode([1, 2, 1, 2]), math.mode(['a', 'b', 'a']), math.mode([true, false, false]), math.mode([math.bignumber(2), math.bignumber(2)]).map(String)];`,
    action: "CountDistinctValues",
    expected: "2 * n",
    samples: [
      [1, 2],
      [2, 4],
      [3, 6],
      [4, 8],
      [5, 10],
      [6, 12],
      [7, 14],
      [8, 16],
    ],
    fix: "Include each value's type in its frequency key. Repeated numeric values still share one entry and their text labels have a separate count.",
    patch: `diff --git a/src/function/statistics/mode.js b/src/function/statistics/mode.js
--- a/src/function/statistics/mode.js
+++ b/src/function/statistics/mode.js
@@ -51,7 +51,7 @@ export const createMode = /* #__PURE__ */ factory(name, dependencies, ({ typed,
       throw new Error('Cannot calculate mode of an empty array')
     }
\x20
-    const count = {}
+    const count = new Map()
     let mode = []
     let max = 0
     for (let i = 0; i < values.length; i++) {
@@ -61,16 +61,14 @@ export const createMode = /* #__PURE__ */ factory(name, dependencies, ({ typed,
         throw new Error('Cannot calculate mode of an array containing NaN values')
       }
\x20
-      if (!(value in count)) {
-        count[value] = 0
-      }
-
-      count[value]++
+      const key = typeof value + ':' + String(value)
+      const frequency = (count.get(key) || 0) + 1
+      count.set(key, frequency)
\x20
-      if (count[value] === max) {
+      if (frequency === max) {
         mode.push(value)
-      } else if (count[value] > max) {
-        max = count[value]
+      } else if (frequency > max) {
+        max = frequency
         mode = [value]
       }
     }
`,
  },
  {
    kind: "correctness",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-free-column",
    file: "src/matrix.js",
    line: 322,
    title: "A free variable makes a reduced matrix fail validation",
    summary:
      "The reduced echelon check tests entries to the right of a pivot up to the row count. It rejects valid coefficients in free columns and can miss entries above a later pivot.",
    workload:
      "Use rows `[1, n, 0]` and `[0, 0, 1]`. Check whether the validator accepts the matrix.",
    calculation:
      "The first and third columns are unit columns with increasing pivot positions. The middle column has no pivot. Its coefficient may take any of the tested values.",
    unit: "accepted matrices",
    example: `import Matrix from "./package/src/matrix.js";

export const run = (n: number) => Number(new Matrix([[1, n, 0], [0, 0, 1]]).isReducedEchelonForm());`,
    controls: `export const controls = () => [Matrix.eye(2).isReducedEchelonForm(), new Matrix([[1, 1], [0, 1]]).isReducedEchelonForm()];`,
    action: "CheckPivotColumn",
    expected: "1",
    samples: [
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Check the entries above the pivot in its own column. The increasing pivot positions already force zeros below it. Skip the column check for a zero row.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -319,9 +319,9 @@ export class AbstractMatrix {
           checked = true;
         }
       }
-      for (let k = j + 1; k < this.rows; k++) {
-        if (this.get(i, k) !== 0) {
-          isReducedEchelonForm = false;
+      if (j < this.columns) {
+        for (let k = 0; k < i; k++) {
+          if (this.get(k, j) !== 0) return false;
         }
       }
       i++;
`,
  },
  {
    kind: "correctness",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-mirrored-scalar",
    file: "src/symmetricMatrix.js",
    line: 100,
    title: "Scalar multiplication scaled off-diagonal entries twice",
    summary:
      "Setting an entry of a symmetric matrix also writes its mirror. The inherited multiplier reaches that mirror later and scales the updated value a second time.",
    workload:
      "Put `n` in both off-diagonal positions of a two-by-two matrix. Multiply by three and read the upper-right value.",
    calculation:
      "Each original entry should be multiplied by three once, giving `3n` in both positions. Visiting both positions and mirroring each write gives `9n`.",
    unit: "upper-right entry",
    example: `import { SymmetricMatrix } from "./package/src/symmetricMatrix.js";

export const run = (n: number) => new SymmetricMatrix([[1, n], [n, 1]]).mul(3).get(0, 1);`,
    controls: `export const controls = () => [SymmetricMatrix.ones(1).mul(4).toCompact(), SymmetricMatrix.zeros(3).mul(2).toCompact()];`,
    action: "ScaleSymmetricPair",
    expected: "3 * n",
    samples: [
      [9, 3],
      [18, 6],
      [27, 9],
      [36, 12],
      [45, 15],
      [54, 18],
      [63, 21],
      [72, 24],
    ],
    fix: "Override scalar multiplication on symmetric matrices. Visit the diagonal and one side of each pair. Let the setter update the mirror.",
    patch: `diff --git a/src/symmetricMatrix.js b/src/symmetricMatrix.js
--- a/src/symmetricMatrix.js
+++ b/src/symmetricMatrix.js
@@ -94,6 +94,15 @@ export class SymmetricMatrix extends AbstractMatrix {
   get(rowIndex, columnIndex) {
     return this.#matrix.get(rowIndex, columnIndex);
   }
+  mulS(value) {
+    for (let row = 0; row < this.rows; row++) {
+      for (let col = row; col < this.columns; col++) {
+        this.set(row, col, this.get(row, col) * value);
+      }
+    }
+    return this;
+  }
+
   set(rowIndex, columnIndex, value) {
     // symmetric set
     this.#matrix.set(rowIndex, columnIndex, value);
`,
  },
  {
    kind: "correctness",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-overlapping-view",
    file: "src/matrix.js",
    line: 1441,
    title: "Copying a matrix view one column right repeats the first entry",
    summary:
      "A submatrix view reads from its parent. A left-to-right copy writes each destination before the next iteration reads that same cell as a source.",
    workload:
      "Create a row with entries one through `n + 1`. Copy its first `n` columns into the last `n` positions through a view. Read the final cell.",
    calculation:
      "The final source cell contains `n` when the call starts. A copy of the selected block should carry that value to the right edge.",
    unit: "last cell",
    example: `import { Matrix, MatrixSubView } from "./package/src/index.js";

export const run = (n: number) => {
  const row = Matrix.rowVector(Array.from({ length: n + 1 }, (_, i) => i + 1));
  const block = new MatrixSubView(row, 0, 0, 0, n - 1);
  return row.setSubMatrix(block, 0, 1).get(0, n);
};`,
    controls: `export const controls = () => Matrix.zeros(1, 3).setSubMatrix(Matrix.rowVector([3, 4]), 0, 1).to2DArray();`,
    action: "CopySharedCells",
    expected: "n",
    samples: [
      [1, 1],
      [1, 2],
      [1, 3],
      [1, 4],
      [1, 5],
      [1, 6],
      [1, 7],
      [1, 8],
    ],
    fix: "Follow nested views to their backing matrices. If both views share a parent, snapshot the source block before writing. Separate matrices still use the existing loop.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -1436,6 +1436,11 @@ export class AbstractMatrix {
     let endRow = startRow + matrix.rows - 1;
     let endColumn = startColumn + matrix.columns - 1;
     checkRange(this, startRow, endRow, startColumn, endColumn);
+    let source = matrix;
+    let target = this;
+    while (source.matrix) source = source.matrix;
+    while (target.matrix) target = target.matrix;
+    if (source === target) matrix = new Matrix(matrix);
     for (let i = 0; i < matrix.rows; i++) {
       for (let j = 0; j < matrix.columns; j++) {
         this.set(startRow + i, startColumn + j, matrix.get(i, j));
`,
  },
  {
    kind: "correctness",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-wide-reduction",
    file: "src/matrix.js",
    line: 376,
    title: "Row reduction missed pivots beyond the first two columns of a two-row matrix",
    summary:
      "For this two-row matrix, the backward pass checks only column indices 0 and 1 for the second row's pivot. It uses the zero at index 2 in the first row as the elimination factor, leaving `n` above the pivot at index 3.",
    workload:
      "Reduce the matrix `[[1, 0, 0, n], [0, 0, 0, 1]]`. Read the last entry of the first row.",
    calculation:
      "Subtracting `n` times the second row clears the value above its pivot. The reduced entry must be zero for every input.",
    unit: "entry above the pivot",
    example: `import Matrix from "./package/src/matrix.js";

export const run = (n: number) => new Matrix([[1, 0, 0, n], [0, 0, 0, 1]]).reducedEchelonForm().get(0, 3);`,
    controls: `export const controls = () => [Matrix.eye(3).reducedEchelonForm().to2DArray(), new Matrix([[1, 2], [0, 1]]).reducedEchelonForm().to2DArray()];`,
    action: "ClearLatePivot",
    expected: "0",
    samples: [
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
    ],
    fix: "Use the column count `m` as the limit when searching for the leading one. Use the row count `n` only for traversing rows.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -373,7 +373,7 @@ export class AbstractMatrix {
       } else {
         let p = 0;
         let pivot = false;
-        while (p < n && pivot === false) {
+        while (p < m && pivot === false) {
           if (result.get(h, p) === 1) {
             pivot = true;
           } else {
`,
  },
  {
    kind: "correctness",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-zero-row-order",
    file: "src/matrix.js",
    line: 297,
    title: "isEchelonForm accepted a zero row before a pivot",
    summary:
      "`isEchelonForm` remembers the previous pivot column. It skips a row of zeros without updating that column, so the next row can still pass the pivot check.",
    workload:
      "Put `n` rows of zeros before a row that begins with one. Record one if the method accepts the matrix.",
    calculation:
      "In row echelon form, all zero rows must follow every nonzero row. None of these matrices meets that condition.",
    unit: "accepted matrices",
    example: `import Matrix from "./package/src/matrix.js";

export const run = (n: number) => {
  const rows = Array.from({ length: n }, () => [0, 0]);
  return Number(new Matrix([...rows, [1, 0]]).isEchelonForm());
};`,
    controls: `export const controls = () => [Matrix.eye(2).isEchelonForm(), new Matrix([[1], [0]]).isEchelonForm(), Matrix.zeros(2, 2).isEchelonForm()];`,
    action: "CheckRowOrder",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "When a row has no pivot, set the previous pivot index beyond the last column. This permits further zero rows and rejects any later pivot.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -294,6 +294,7 @@ export class AbstractMatrix {
           checked = true;
         }
       }
+      if (j === this.columns) previousColumn = j;
       i++;
     }
     return isEchelonForm;
`,
  },
  {
    kind: "correctness",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-empty-word-offset",
    file: "bit-vector.js",
    line: 375,
    title: "Bit selection drops the width of every empty word",
    summary:
      "The selector skips a zero word without advancing its position counter. A single set bit at position 35 then appears to be at position three.",
    workload:
      "Leave `n` complete 32-bit words empty and set the fourth bit of the next word. Ask for the position of the first one.",
    calculation:
      "The word index contributes `32n` positions. Adding the zero-based bit offset of three gives the position in the full vector.",
    unit: "bit position",
    example: `import BitVector from "./package/bit-vector.js";

export const run = (n: number) => {
  const bits = new BitVector(32 * n + 4);
  bits.set(32 * n + 3);
  return bits.select(1);
};`,
    controls: `export const controls = () => new BitVector(64).set(1).set(33).select(2);`,
    action: "SelectSparseBit",
    expected: "32 * n + 3",
    samples: [
      [3, 35],
      [3, 67],
      [3, 99],
      [3, 131],
      [3, 163],
      [3, 195],
      [3, 227],
      [3, 259],
    ],
    fix: "Advance the position by one word before continuing. Keep the count of ones unchanged. The same selector in the fixed-size bit set needs this correction.",
    patch: `diff --git a/bit-vector.js b/bit-vector.js
--- a/bit-vector.js
+++ b/bit-vector.js
@@ -372,8 +372,10 @@ BitVector.prototype.select = function(r) {
     byte = this.array[i];
\x20
     // The byte is empty, let's continue
-    if (byte === 0)
+    if (byte === 0) {
+      p += 32;
       continue;
+    }
\x20
     // TODO: This branching might not be useful here
     if (i === l - 1)
diff --git a/bit-set.js b/bit-set.js
--- a/bit-set.js
+++ b/bit-set.js
@@ -201,8 +201,10 @@ BitSet.prototype.select = function(r) {
     byte = this.array[i];
\x20
     // The byte is empty, let's continue
-    if (byte === 0)
+    if (byte === 0) {
+      p += 32;
       continue;
+    }
\x20
     // TODO: This branching might not be useful here
     if (i === l - 1)
`,
  },
  {
    kind: "correctness",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-merged-keys",
    file: "multi-set.js",
    line: 209,
    title: "A multiset reports two keys after combining them",
    summary:
      "`edit` adds the source count to the destination and deletes the source. If the destination already exists, the number of distinct keys falls while the stored dimension stays the same.",
    workload:
      "Start with one copy of each integer from zero through `n`. Move all occurrences of zero to one. Read the resulting dimension.",
    calculation:
      "The total number of items stays at `n + 1`. The key zero disappears and no new key appears, so exactly `n` distinct keys remain.",
    unit: "distinct keys",
    example: `import MultiSet from "./package/multi-set.js";

export const run = (n: number) => {
  const set = new MultiSet();
  for (let i = 0; i <= n; i++) set.add(i);
  set.edit(0, 1);
  return set.dimension;
};`,
    controls: `export const controls = () => (() => { const m = new MultiSet(); m.add(3); m.edit(3, 4); return [m.size, m.dimension, m.get(4)]; })();`,
    action: "MergeMultiplicities",
    expected: "n",
    samples: [
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
      [9, 8],
    ],
    fix: "Read the distinct count from the underlying map after changing the keys. Renaming to a new key retains the same dimension.",
    patch: `diff --git a/multi-set.js b/multi-set.js
--- a/multi-set.js
+++ b/multi-set.js
@@ -207,6 +207,7 @@ MultiSet.prototype.edit = function(a, b) {
\x20
   this.items.set(b, am + bm);
   this.items.delete(a);
+  this.dimension = this.items.size;
\x20
   return this;
 };
`,
  },
  {
    kind: "correctness",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-popped-bit",
    file: "bit-vector.js",
    line: 288,
    title: "BitVector returned a removed one after appending a zero",
    summary:
      "`pop` shortens the vector but leaves the last bit set. Appending zero only advances the length, so the old value becomes visible again.",
    workload:
      "Start with `n` zero bits, append a one and remove it. Append a zero at the same position and read it back.",
    calculation: "The last append should set the bit to zero regardless of its previous value.",
    unit: "last bit",
    example: `import BitVector from "./package/bit-vector.js";

export const run = (n: number) => {
  const bits = new BitVector(n);
  bits.push(1);
  bits.pop();
  bits.push(0);
  return bits.get(n);
};`,
    controls: `export const controls = () => (() => { const v = new BitVector(1); v.push(1); return [v.pop(), v.pop(), v.pop(), v.length]; })();`,
    action: "ReplaceLastBit",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Read the last bit and reset it before reducing the length. The existing `reset` operation also decrements the count if that bit was set.",
    patch: `diff --git a/bit-vector.js b/bit-vector.js
--- a/bit-vector.js
+++ b/bit-vector.js
@@ -280,12 +280,11 @@ BitVector.prototype.pop = function() {
   if (this.length === 0)
     return;
\x20
-  var index = --this.length;
-
-  var byteIndex = index >> 5,
-      pos = index & 0x0000001f;
-
-  return (this.array[byteIndex] >> pos) & 1;
+  var index = this.length - 1;
+  var value = this.get(index);
+  this.reset(index);
+  this.length--;
+  return value;
 };
\x20
 /**
`,
  },
  {
    kind: "correctness",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-serialized-capacity",
    file: "bit-vector.js",
    line: 547,
    title: "Reserving capacity changes a bit vector's JSON",
    summary:
      "At a multiple of 32 bits the serializer asks for one extra word. A tightly allocated vector has no such word. A vector with spare storage emits a trailing zero.",
    workload:
      "Create a vector of `32n` bits, reserve another word without extending the logical length, then count the words in its JSON representation.",
    calculation:
      "Each word stores exactly 32 bits. The `32n` logical positions fit in `n` words and leave no partial word to serialize.",
    unit: "serialized words",
    example: `import BitVector from "./package/bit-vector.js";

export const run = (n: number) => {
  const bits = new BitVector(32 * n);
  bits.set(32 * n - 1);
  bits.grow(32 * n + 32);
  return bits.toJSON().length;
};`,
    controls: `export const controls = () => [1, 31, 32, 33].map(size => new BitVector(size).set(0).toJSON());`,
    action: "SerializeWords",
    expected: "n",
    samples: [
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
      [9, 8],
    ],
    fix: "Round the logical length up to a whole number of words. Only a partial last word needs an extra slot.",
    patch: `diff --git a/bit-vector.js b/bit-vector.js
--- a/bit-vector.js
+++ b/bit-vector.js
@@ -544,7 +544,7 @@ if (typeof Symbol !== 'undefined')
   BitVector.prototype[Symbol.for('nodejs.util.inspect.custom')] = BitVector.prototype.inspect;
\x20
 BitVector.prototype.toJSON = function() {
-  return Array.from(this.array.slice(0, (this.length >> 5) + 1));
+  return Array.from(this.array.slice(0, Math.ceil(this.length / 32)));
 };
\x20
 /**
`,
  },
  {
    kind: "correctness",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-single-extreme",
    file: "heap.js",
    line: 223,
    title: "Requesting one minimum from an empty array returned Infinity",
    summary:
      "When asked for one result, the heap helper always writes its initial value to the output. For an empty array, it returns `[Infinity]`. Larger result limits correctly return no elements.",
    workload:
      "Ask for the `n` smallest values of an empty array. Count the values that the heap helper returns.",
    calculation:
      "The result can't contain more elements than the input. An empty array should give zero results for every positive `n`.",
    unit: "selected values",
    example: `import Heap from "./package/heap.js";

export const run = (n: number) => Heap.nsmallest(n, []).length;`,
    controls: `export const controls = () => [Heap.nsmallest(1, [3, 1]), Heap.nlargest(1, new Set([3, 4])), Heap.nsmallest(1, new Uint8Array([3, 2]))];`,
    action: "SelectFromEmptyHeap",
    expected: "0",
    samples: [
      [1, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
    ],
    fix: "For a one-item selection, start with the first value the input provides. Empty arrays and sets return an empty array. Empty typed arrays keep their type. The same rule applies to the largest value. An empty string still throws in both versions.",
    patch: `diff --git a/heap.js b/heap.js
--- a/heap.js
+++ b/heap.js
@@ -205,32 +205,33 @@ function nsmallest(compare, n, iterable) {
\x20
   var i, l, v;
\x20
-  var min = Infinity;
+  var min;
\x20
   var result;
\x20
   // If n is equal to 1, it's just a matter of finding the minimum
   if (n === 1) {
     if (iterables.isArrayLike(iterable)) {
-      for (i = 0, l = iterable.length; i < l; i++) {
+      if (!iterable.length) return iterable.slice(0, 0);
+      min = iterable[0];
+      for (i = 1, l = iterable.length; i < l; i++) {
         v = iterable[i];
-
-        if (min === Infinity || compare(v, min) < 0)
+        if (compare(v, min) < 0)
           min = v;
       }
\x20
       result = new iterable.constructor(1);
       result[0] = min;
-
       return result;
     }
\x20
+    var found = false;
     forEach(iterable, function(value) {
-      if (min === Infinity || compare(value, min) < 0)
+      if (!found || compare(value, min) < 0)
         min = value;
+      found = true;
     });
-
-    return [min];
+    return found ? [min] : [];
   }
\x20
   if (iterables.isArrayLike(iterable)) {
@@ -300,32 +301,33 @@ function nlargest(compare, n, iterable) {
\x20
   var i, l, v;
\x20
-  var max = -Infinity;
+  var max;
\x20
   var result;
\x20
   // If n is equal to 1, it's just a matter of finding the maximum
   if (n === 1) {
     if (iterables.isArrayLike(iterable)) {
-      for (i = 0, l = iterable.length; i < l; i++) {
+      if (!iterable.length) return iterable.slice(0, 0);
+      max = iterable[0];
+      for (i = 1, l = iterable.length; i < l; i++) {
         v = iterable[i];
-
-        if (max === -Infinity || compare(v, max) > 0)
+        if (compare(v, max) > 0)
           max = v;
       }
\x20
       result = new iterable.constructor(1);
       result[0] = max;
-
       return result;
     }
\x20
+    var found = false;
     forEach(iterable, function(value) {
-      if (max === -Infinity || compare(value, max) > 0)
+      if (!found || compare(value, max) > 0)
         max = value;
+      found = true;
     });
-
-    return [max];
+    return found ? [max] : [];
   }
\x20
   if (iterables.isArrayLike(iterable)) {
`,
  },
  {
    kind: "correctness",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-undefined-default",
    file: "default-map.js",
    line: 46,
    title: "An undefined default inflates map size on every read",
    summary:
      "A map factory can return `undefined`. The next lookup treats that stored value as a missing key, runs the factory again and increments the size.",
    workload:
      "Read the same key `n` times using a factory that always returns `undefined`. Compare the reported size with the single distinct key.",
    calculation:
      "Only the first read inserts a key. The key remains present even when the value is undefined.",
    unit: "stored keys",
    example: `import DefaultMap from "./package/default-map.js";

export const run = (n: number) => {
  const map = new DefaultMap(() => undefined);
  for (let i = 0; i < n; i++) map.get("selection");
  return map.size;
};`,
    controls: `export const controls = () => (() => { const map = new DefaultMap(() => 0); return [map.get(1), map.get(1), map.size]; })();`,
    action: "ReadDefaultEntry",
    expected: "1",
    samples: [
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
    ],
    fix: "Check membership when the returned value is undefined. Populate a default only for an absent key. Apply the same rule to the weak map variant.",
    patch: `diff --git a/default-map.js b/default-map.js
--- a/default-map.js
+++ b/default-map.js
@@ -43,7 +43,7 @@ DefaultMap.prototype.clear = function() {
 DefaultMap.prototype.get = function(key) {
   var value = this.items.get(key);
\x20
-  if (typeof value === 'undefined') {
+  if (typeof value === 'undefined' && !this.items.has(key)) {
     value = this.factory(key, this.size);
     this.items.set(key, value);
     this.size++;
diff --git a/default-weak-map.js b/default-weak-map.js
--- a/default-weak-map.js
+++ b/default-weak-map.js
@@ -41,7 +41,7 @@ DefaultWeakMap.prototype.clear = function() {
 DefaultWeakMap.prototype.get = function(key) {
   var value = this.items.get(key);
\x20
-  if (typeof value === 'undefined') {
+  if (typeof value === 'undefined' && !this.items.has(key)) {
     value = this.factory(key);
     this.items.set(key, value);
   }
`,
  },
  {
    kind: "correctness",
    name: "radash",
    project: "Radash",
    slug: "radash-end-zero",
    file: "src/array.ts",
    line: 328,
    title: "A range ending at zero drops its negative values",
    summary:
      "The start of `range(-3, 0)` becomes zero because the generator tests whether the end is truthy. It yields only the final zero.",
    workload:
      "Generate the inclusive range from `−n` through zero with the default step. Count the emitted numbers.",
    calculation:
      "There are `n` negative integers from the lower bound through minus one, then one final zero.",
    unit: "values",
    example: `import { range } from "./package/src/array.ts";

export const run = (n: number) => Array.from(range(-n, 0)).length;`,
    controls: `export const controls = () => [Array.from(range(3)), Array.from(range(1, 5, i => i, 2)), Array.from(range(0, 0))];`,
    action: "IncludeRangeStart",
    expected: "n + 1",
    samples: [
      [1, 2],
      [1, 3],
      [1, 4],
      [1, 5],
      [1, 6],
      [1, 7],
      [1, 8],
      [1, 9],
    ],
    fix: "Use the one-argument convention only when the end is absent. Keep the explicit start when the end is zero.",
    patch: `diff --git a/src/array.ts b/src/array.ts
--- a/src/array.ts
+++ b/src/array.ts
@@ -325,7 +325,7 @@ export function* range<T = number>(
   step: number = 1
 ): Generator<T> {
   const mapper = isFunction(valueOrMapper) ? valueOrMapper : () => valueOrMapper
-  const start = end ? startOrLength : 0
+  const start = end === undefined ? 0 : startOrLength
   const final = end ?? startOrLength
   for (let i = start; i <= final; i += step) {
     yield mapper(i)
`,
  },
  {
    kind: "correctness",
    name: "radash",
    project: "Radash",
    slug: "radash-literal-price",
    file: "src/string.ts",
    line: 124,
    title: "Radash reinserted a placeholder when a template value contained $&",
    summary:
      "`template` passes the value directly to `String.replace`, which expands `$&` to the matched placeholder. Substituting `$&` for `{{label}}` therefore returns `{{label}}`.",
    workload:
      "Use `{{label}}` as the entire template. Substitute a value containing `n` copies of `$&` and measure the output length.",
    calculation:
      "Each `$&` expands to the nine characters in `{{label}}`, giving `9n` characters. Literal substitution should give `2n` characters.",
    unit: "output characters",
    example: `import { template } from "./package/src/string.ts";

export const run = (n: number) => template("{{label}}", { label: "$&".repeat(n) }).length;`,
    controls: `export const controls = () => [template('Hi {{name}}', {name:'Ray'}), template('a <x> b', {x: 3}, /<(.+?)>/g)];`,
    action: "SubstituteLiteral",
    expected: "2 * n",
    samples: [
      [9, 2],
      [18, 4],
      [27, 6],
      [36, 8],
      [45, 10],
      [54, 12],
      [63, 14],
      [72, 16],
    ],
    fix: "Use a replacement callback for literal values so `String.replace` inserts the returned text unchanged. Preserve explicit function replacements.",
    patch: `diff --git a/src/string.ts b/src/string.ts
--- a/src/string.ts
+++ b/src/string.ts
@@ -121,7 +121,8 @@ export const template = (
   regex = /\\{\\{(.+?)\\}\\}/g
 ) => {
   return Array.from(str.matchAll(regex)).reduce((acc, match) => {
-    return acc.replace(match[0], data[match[1]])
+    const value = data[match[1]]
+    return acc.replace(match[0], typeof value === 'function' ? value : () => value)
   }, str)
 }
\x20
`,
  },
  {
    kind: "correctness",
    name: "radash",
    project: "Radash",
    slug: "radash-number-boundaries",
    file: "src/string.ts",
    line: 58,
    title: "Radash split only the first numeric suffix in a multiword name",
    summary:
      "With `splitOnNumber` enabled, `snake` converts `part1 part2` to `part_1_part2` instead of `part_1_part_2`. It checks for a number only once and skips single words entirely.",
    workload:
      "The [Radash documentation](https://github.com/rayepps/radash/blob/4cab1900d08e0997abc4f17aec3cbfe18958d766/docs/string/snake.mdx?plain=1#L17-L24) says `snake` converts `hello5` to `hello_5` by default. Join `n` copies of `part2` with spaces. Set `splitOnNumber` to `true` and count the resulting `_2` suffixes.",
    calculation:
      "In each `part2`, the ASCII letter `t` immediately precedes the digit `2`. Splitting each `t2` into `t_2` should produce `n` occurrences of `_2`. The function produces none when `n` is 1 and only one when `n` is larger.",
    unit: "separated numbers",
    example: `import { snake } from "./package/src/string.ts";

export const run = (n: number) => snake(Array(n).fill("part2").join(" "), { splitOnNumber: true }).split("_2").length - 1;`,
    controls: `export const controls = () => [snake('hello world'), snake('hello-world12_19-bye'), snake('file2', { splitOnNumber: false })];`,
    action: "SplitNumberBoundary",
    expected: "n",
    samples: [
      [0, 1],
      [1, 2],
      [1, 3],
      [1, 4],
      [1, 5],
      [1, 6],
      [1, 7],
      [1, 8],
    ],
    fix: "Join the normalized words even when there is only one. Unless `splitOnNumber` is `false`, insert an underscore wherever an ASCII letter immediately precedes an ASCII digit. Keep consecutive digits together.\n\nThe patch leaves `café2` unchanged. It also leaves digits attached to the letters that follow them. Both versions convert `5green fish 2blue fish` to `5green_fish_2blue_fish`. The documentation shows `5_green_fish_2_blue_fish`.",
    patch: `diff --git a/src/string.ts b/src/string.ts
--- a/src/string.ts
+++ b/src/string.ts
@@ -49,13 +49,10 @@ export const snake = (
       .split(/(?=[A-Z])|[\\.\\-\\s_]/)
       .map(x => x.toLowerCase()) ?? []
   if (parts.length === 0) return ''
-  if (parts.length === 1) return parts[0]
-  const result = parts.reduce((acc, part) => {
-    return \`\${acc}_\${part.toLowerCase()}\`
-  })
+  const result = parts.join('_')
   return options?.splitOnNumber === false
     ? result
-    : result.replace(/([A-Za-z]{1}[0-9]{1})/, val => \`\${val[0]!}_\${val[1]!}\`)
+    : result.replace(/([A-Za-z])([0-9])/g, '$1_$2')
 }
\x20
 /**
`,
  },
  {
    kind: "correctness",
    name: "radash",
    project: "Radash",
    slug: "radash-toggle-zero",
    file: "src/array.ts",
    line: 477,
    title: "Radash left zero in the list after a toggle",
    summary:
      "`toggle` treats `0` as missing and returns a copy of the original list. Even without that check, testing the truthiness of the value returned by `find` would miss a matching `0`.",
    workload:
      "Start with zero followed by `n` positive integers. Toggle zero and report the length.",
    calculation:
      "The returned list still has `n + 1` items. Removing the single zero should leave the `n` positive integers in order.",
    unit: "remaining items",
    example: `import { toggle } from "./package/src/array.ts";

export const run = (n: number) => toggle(Array.from({ length: n + 1 }, (_, index) => index), 0).length;`,
    controls: `export const controls = () => [toggle([1, 2], 2), toggle(['x'], 'y'), toggle([1, 2], 3, null, { strategy: 'prepend' })];`,
    action: "ToggleNumericItem",
    expected: "n",
    samples: [
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
      [9, 8],
    ],
    fix: "Treat only `null` and `undefined` as missing. Use `some` to check whether the list contains a match. This lets `toggle` remove a matching zero. The default comparison uses `===`, so `NaN` never matches itself. With the patch, `toggle([NaN], NaN)` appends a second `NaN`.",
    patch: `diff --git a/src/array.ts b/src/array.ts
--- a/src/array.ts
+++ b/src/array.ts
@@ -472,14 +472,13 @@ export const toggle = <T>(
     strategy?: 'prepend' | 'append'
   }
 ) => {
-  if (!list && !item) return []
+  if (!list && item == null) return []
   if (!list) return [item]
-  if (!item) return [...list]
+  if (item == null) return [...list]
   const matcher = toKey
     ? (x: T, idx: number) => toKey(x, idx) === toKey(item, idx)
     : (x: T) => x === item
-  const existing = list.find(matcher)
-  if (existing) return list.filter((x, idx) => !matcher(x, idx))
+  if (list.some(matcher)) return list.filter((x, idx) => !matcher(x, idx))
   const strategy = options?.strategy ?? 'append'
   if (strategy === 'append') return [...list, item]
   return [item, ...list]
`,
  },
  {
    kind: "correctness",
    name: "radash",
    project: "Radash",
    slug: "radash-unique-symbols",
    file: "src/array.ts",
    line: 304,
    title: "Unique items disappear when the key is a symbol",
    summary:
      "`unique` accepts a symbol as an identity key and stores the item under that symbol. The last step uses `Object.values`, which skips every symbol property.",
    workload:
      "Create `n` different symbols, repeat the list and deduplicate by symbol identity. Count the representatives.",
    calculation:
      "Each symbol occurs twice. Each pair should contribute one item even though the symbols share a description.",
    unit: "unique items",
    example: `import { unique } from "./package/src/array.ts";

export const run = (n: number) => {
  const values = Array.from({ length: n }, () => Symbol("item"));
  return unique([...values, ...values], value => value).length;
};`,
    controls: `export const controls = () => [unique([3, 1, 3, 2]), unique(['a', 'b', 'a']), unique([], String)];`,
    action: "CollectSymbolKeys",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Read both string and symbol keys from the private record. Preserve the existing enumeration order of its string keys.",
    patch: `diff --git a/src/array.ts b/src/array.ts
--- a/src/array.ts
+++ b/src/array.ts
@@ -301,7 +301,7 @@ export const unique = <T, K extends string | number | symbol>(
     acc[key] = item
     return acc
   }, {} as Record<string | number | symbol, T>)
-  return Object.values(valueMap)
+  return Reflect.ownKeys(valueMap).map(key => valueMap[key])
 }
\x20
 /**
`,
  },
  {
    kind: "correctness",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-buffer-bytes",
    file: "source/internal/_equals.js",
    line: 129,
    title: "Two different ArrayBuffers compare equal",
    summary:
      "An ArrayBuffer exposes its bytes through a view. Ramda compares enumerable properties on the buffer itself, so a changed byte leaves the comparison unchanged.",
    workload:
      "Allocate two buffers of length `n` and set the last byte in the second one to one. Count a true equality result as one.",
    calculation:
      "A byte comparison must reach the last position and distinguish one from zero. Both buffers have the same length and no extra properties.",
    unit: "equal pairs",
    example: `import equals from "./package/source/equals.js";

export const run = (n: number) => {
  const left = new ArrayBuffer(n);
  const right = new ArrayBuffer(n);
  new Uint8Array(right)[n - 1] = 1;
  return Number(equals(left, right));
};`,
    controls: `export const controls = () => [equals(new ArrayBuffer(2), new ArrayBuffer(2)), equals(new Uint8Array([1]), new Uint8Array([2])), equals(Object.assign(new ArrayBuffer(2), { id: 1 }), new ArrayBuffer(2))];`,
    action: "CompareStoredBytes",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Compare the byte lengths, then walk both buffers through unsigned byte views. Fall through to the existing property checks for any fields the caller added.",
    patch: `diff --git a/source/internal/_equals.js b/source/internal/_equals.js
--- a/source/internal/_equals.js
+++ b/source/internal/_equals.js
@@ -126,7 +126,14 @@ export default function _equals(a, b, stackA, stackB) {
     case 'Uint32Array':
     case 'Float32Array':
     case 'Float64Array':
+      break;
     case 'ArrayBuffer':
+      if (a.byteLength !== b.byteLength) { return false; }
+      var left = new Uint8Array(a);
+      var right = new Uint8Array(b);
+      for (var offset = 0; offset < left.length; offset++) {
+        if (left[offset] !== right[offset]) { return false; }
+      }
       break;
     default:
       // Values of other types are only equal if identical.
`,
  },
  {
    kind: "correctness",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-dotall-equality",
    file: "source/internal/_equals.js",
    line: 84,
    title: "Two patterns compare equal even though only one matches a newline",
    summary:
      "The equality check lists five regular expression flags. It omits the dotAll flag, which changes whether a dot matches line breaks.",
    workload:
      "Construct two patterns with `n` dots. Enable dotAll on one and return one if Ramda treats the pair as equal.",
    calculation:
      "On a string of `n` newlines only the dotAll pattern matches. The two patterns differ in behavior at every tested length.",
    unit: "equal patterns",
    example: `import equals from "./package/source/equals.js";

export const run = (n: number) => Number(equals(new RegExp(".".repeat(n)), new RegExp(".".repeat(n), "s")));`,
    controls: `export const controls = () => [equals(/a/, /a/), equals(/a/i, /a/), equals(/a/s, /a/s)];`,
    action: "DistinguishLineMode",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Also compare the complete flags strings. Keep the individual checks for runtimes without a flags getter.",
    patch: `diff --git a/source/internal/_equals.js b/source/internal/_equals.js
--- a/source/internal/_equals.js
+++ b/source/internal/_equals.js
@@ -81,7 +81,8 @@ export default function _equals(a, b, stackA, stackB) {
           a.ignoreCase === b.ignoreCase &&
           a.multiline === b.multiline &&
           a.sticky === b.sticky &&
-          a.unicode === b.unicode)) {
+          a.unicode === b.unicode &&
+          a.flags === b.flags)) {
         return false;
       }
       break;
`,
  },
  {
    kind: "correctness",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-shared-date",
    file: "source/internal/_clone.js",
    line: 43,
    title: "Cloning a shared date splits it into two objects",
    summary:
      "Ramda preserves shared references when it clones a graph. The date branch constructs a fresh date on every visit, so updating one reference in the copy leaves the other unchanged.",
    workload:
      "Clone a record whose two fields refer to one date at time zero. Set the first cloned date to millisecond `n` and read the other field.",
    calculation:
      "Both fields should point to the same copied date. Changing one must make the other read `n` while the source date stays at zero.",
    unit: "milliseconds",
    example: `import clone from "./package/source/clone.js";

export const run = (n: number) => {
  const date = new Date(0);
  const copy = clone({ start: date, end: date });
  copy.start.setTime(n);
  return copy.end.getTime() - date.getTime();
};`,
    controls: `export const controls = () => { const date = new Date(42); const other = new Date(42); const result = clone([date, other]); return [result[0] === date, result[0] === result[1], result[1].getTime()]; };`,
    action: "CloneSharedDate",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Send the new date through the same identity map as records and arrays. On a second visit, return the first copy.",
    patch: `diff --git a/source/internal/_clone.js b/source/internal/_clone.js
--- a/source/internal/_clone.js
+++ b/source/internal/_clone.js
@@ -40,7 +40,7 @@ export default function _clone(value, deep, map) {
   switch (type(value)) {
     case 'Object':  return copy(Object.create(Object.getPrototypeOf(value)));
     case 'Array':   return copy(Array(value.length));
-    case 'Date':    return new Date(value.valueOf());
+    case 'Date':    return copy(new Date(value.valueOf()));
     case 'RegExp':  return _cloneRegExp(value);
     case 'Int8Array':
     case 'Uint8Array':
`,
  },
  {
    kind: "correctness",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-swap-bound",
    file: "source/swap.js",
    line: 30,
    title: "Swapping with the index after the last item grows a list",
    summary:
      "The bounds check accepts an index equal to the list length. Swapping it with index zero moves the first value into a new slot and leaves undefined at the front.",
    workload: "Swap positions zero and `n` in a list of length `n`. Read the output length.",
    calculation:
      "The last valid index is `n − 1`. Ramda leaves a list unchanged when either index falls outside it, so its length must stay `n`.",
    unit: "output length",
    example: `import swap from "./package/source/swap.js";

export const run = (n: number) => swap(0, n, Array.from({ length: n }, (_, index) => index)).length;`,
    controls: `export const controls = () => [swap(-1, 0, [1, 2]), swap(5, 1, [1, 2]), swap(1, 2, 'abcd')];`,
    action: "CheckSwapBounds",
    expected: "n",
    samples: [
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
      [9, 8],
    ],
    fix: "Exclude the upper bound for both normalized indices. The last valid positive index and negative offsets keep working.",
    patch: `diff --git a/source/swap.js b/source/swap.js
--- a/source/swap.js
+++ b/source/swap.js
@@ -27,8 +27,8 @@ var swapList = function(indexA, indexB, list) {
   var positiveMin = Math.min(positiveIndexA, positiveIndexB);
   var positiveMax = Math.max(positiveIndexA, positiveIndexB);
\x20
-  if (positiveIndexA < 0 || positiveIndexA > length) {return result;}
-  if (positiveIndexB < 0 || positiveIndexB > length) {return result;}
+  if (positiveIndexA < 0 || positiveIndexA >= length) {return result;}
+  if (positiveIndexB < 0 || positiveIndexB >= length) {return result;}
   if (positiveIndexA === positiveIndexB) {return result;}
\x20
   result = []
`,
  },
  {
    kind: "correctness",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-trailing-holes",
    file: "source/internal/_equals.js",
    line: 57,
    title: "An array with trailing holes equals a shorter list",
    summary:
      "The equality routine counts enumerable keys after checking types. Appending empty slots changes the length without adding keys, so arrays of different lengths can pass.",
    workload:
      "Compare `[1]` with a list that starts at one and has `n` trailing holes. Return one for an equal pair.",
    calculation:
      "The left side has one position. The right has `n + 1`. A length check distinguishes the lists even when every populated index matches.",
    unit: "equal lists",
    example: `import equals from "./package/source/equals.js";

export const run = (n: number) => {
  const values = [1];
  values.length += n;
  return Number(equals([1], values));
};`,
    controls: `export const controls = () => [equals([1], [1]), equals([, 1], [, 1]), equals([undefined], Array(1)), equals({ length: 2 }, { length: 2 })];`,
    action: "CompareArrayLength",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Check array lengths before enumerating properties. Keep dispatch to user-defined equality methods ahead of the array check.",
    patch: `diff --git a/source/internal/_equals.js b/source/internal/_equals.js
--- a/source/internal/_equals.js
+++ b/source/internal/_equals.js
@@ -52,6 +52,8 @@ export default function _equals(a, b, stackA, stackB) {
       typeof b.equals === 'function' && b.equals(a);
   }
\x20
+  if (typeA === 'Array' && a.length !== b.length) { return false; }
+
   switch (typeA) {
     case 'Arguments':
     case 'Array':
`,
  },
  {
    kind: "correctness",
    name: "rxjs",
    project: "RxJS",
    slug: "rxjs-closing-after-cancel",
    file: "src/internal/operators/bufferWhen.ts",
    line: 69,
    title: "The buffer asks for another closing signal after cancellation",
    summary:
      "`bufferWhen` sends a finished batch to its observer and then invokes the closing selector. If the observer cancels while handling the batch, that last selector invocation starts work for a buffer nobody can receive.",
    workload:
      "Take exactly `n` batches from a source. Close each with one signal and count calls to the closing selector, including the call for the first buffer.",
    calculation:
      "One selector call is necessary for every observed batch. The last delivery cancels the subscription synchronously, so a further closing signal has no job.",
    unit: "selector calls",
    example: `import { Subject } from "./package/src/internal/Subject.ts";
import { bufferWhen } from "./package/src/internal/operators/bufferWhen.ts";
import { take } from "./package/src/internal/operators/take.ts";

export const run = (n: number) => {
  const source = new Subject<number>();
  const close = new Subject<void>();
  let calls = 0;
  source.pipe(bufferWhen(() => {
    calls++;
    return close;
  }), take(n)).subscribe();
  for (let i = 0; i < n; i++) {
    source.next(i);
    close.next();
  }
  return calls;
};`,
    controls: `export const controls = () => { const source = new Subject<number>(); const close = new Subject<void>(); const groups: number[][] = []; source.pipe(bufferWhen(() => close)).subscribe(x => groups.push(x)); source.next(1); close.next(); source.next(2); source.complete(); return groups; };`,
    action: "DeliverLastBatch",
    expected: "n",
    samples: [
      [2, 1],
      [3, 2],
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
      [9, 8],
    ],
    fix: "Check the subscription after delivering the previous buffer and before asking for a new notifier. Leave the first selector call and active subscriptions unchanged.",
    patch: `diff --git a/src/internal/operators/bufferWhen.ts b/src/internal/operators/bufferWhen.ts
--- a/src/internal/operators/bufferWhen.ts
+++ b/src/internal/operators/bufferWhen.ts
@@ -64,6 +64,7 @@ export function bufferWhen<T>(closingSelector: () => ObservableInput<any>): Oper
       const b = buffer;
       buffer = [];
       b && subscriber.next(b);
+      if (subscriber.closed) return;
\x20
       // Get a new closing notifier and subscribe to it.
       innerFrom(closingSelector()).subscribe((closingSubscriber = createOperatorSubscriber(subscriber, openBuffer, noop)));
`,
  },
  {
    kind: "correctness",
    name: "rxjs",
    project: "RxJS",
    slug: "rxjs-signal-teardown",
    file: "src/internal/operators/skipUntil.ts",
    line: 59,
    title: "Values sent during notifier teardown get skipped",
    summary:
      "After the notifier emits, `skipUntil` unsubscribes before it starts forwarding source values. A synchronous teardown callback can send values into the gap.",
    workload:
      "Attach a notifier that emits `n` source values during its own teardown. Trigger the notifier once, then count delivered source values.",
    calculation:
      "All these values arrive after the first signal. The source subscription is already active and should forward every one.",
    unit: "forwarded values",
    example: `import { Subject } from "./package/src/internal/Subject.ts";
import { skipUntil } from "./package/src/internal/operators/skipUntil.ts";
import { Observable } from "./package/src/internal/Observable.ts";

export const run = (n: number) => {
  const source = new Subject<number>();
  const signal = new Subject<void>();
  const notifier = new Observable<void>(observer => {
    const link = signal.subscribe(observer);
    return () => {
      link.unsubscribe();
      for (let index = 0; index < n; index++) source.next(index);
    };
  });
  let values = 0;
  source.pipe(skipUntil(notifier)).subscribe(() => values++);
  signal.next();
  source.complete();
  return values;
};`,
    controls: `export const controls = () => { const source = new Subject<number>(); const signal = new Subject<void>(); const values: number[] = []; source.pipe(skipUntil(signal)).subscribe(x => values.push(x)); source.next(1); signal.next(); source.next(2); source.complete(); return values; };`,
    action: "OpenStreamGate",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Record the signal before unsubscribing. Teardown callbacks then observe the same forwarding state as later source emissions.",
    patch: `diff --git a/src/internal/operators/skipUntil.ts b/src/internal/operators/skipUntil.ts
--- a/src/internal/operators/skipUntil.ts
+++ b/src/internal/operators/skipUntil.ts
@@ -56,8 +56,8 @@ export function skipUntil<T>(notifier: ObservableInput<any>): MonoTypeOperatorFu
     const skipSubscriber = createOperatorSubscriber(
       subscriber,
       () => {
-        skipSubscriber?.unsubscribe();
         taking = true;
+        skipSubscriber?.unsubscribe();
       },
       noop
     );
`,
  },
  {
    kind: "correctness",
    name: "rxjs",
    project: "RxJS",
    slug: "rxjs-switch-project",
    file: "src/internal/operators/switchMap.ts",
    line: 108,
    title: "A nested switch leaves an older stream connected",
    summary:
      "The projection can synchronously emit a second outer value before returning the first inner stream. The older call then installs a subscription on its way back and both streams can deliver values.",
    workload:
      "Start a switch whose projection sends another outer value. Push `n` values through each of the two inner subjects and count deliveries.",
    calculation:
      "The second outer value supersedes the first. Only its inner subject should remain active, so the observer should receive `n` values.",
    unit: "deliveries",
    example: `import { Subject } from "./package/src/internal/Subject.ts";
import { switchMap } from "./package/src/internal/operators/switchMap.ts";

export const run = (n: number) => {
  const outer = new Subject<number>();
  const first = new Subject<number>();
  const second = new Subject<number>();
  let deliveries = 0;
  const subscription = outer.pipe(switchMap(value => {
    if (value === 1) outer.next(2);
    return value === 1 ? first : second;
  })).subscribe(() => deliveries++);
  outer.next(1);
  for (let i = 0; i < n; i++) {
    first.next(i);
    second.next(i);
  }
  subscription.unsubscribe();
  return deliveries;
};`,
    controls: `export const controls = () => { const source = new Subject<number>(); const values: number[] = []; source.pipe(switchMap(x => [x, 2 * x])).subscribe(x => values.push(x)); source.next(1); source.next(2); source.complete(); return values; };`,
    action: "SwitchInnerStream",
    expected: "n",
    samples: [
      [2, 1],
      [4, 2],
      [6, 3],
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
    ],
    fix: "Reserve the outer index before canceling the previous subscription. After teardown and projection, let only the latest call install a new inner subscriber.",
    patch: `diff --git a/src/internal/operators/switchMap.ts b/src/internal/operators/switchMap.ts
--- a/src/internal/operators/switchMap.ts
+++ b/src/internal/operators/switchMap.ts
@@ -101,11 +101,13 @@ export function switchMap<T, R, O extends ObservableInput<any>>(
         subscriber,
         (value) => {
           // Cancel the previous inner subscription if there was one
+          const outerIndex = index++;
           innerSubscriber?.unsubscribe();
+          if (outerIndex + 1 !== index) return;
           let innerIndex = 0;
-          const outerIndex = index++;
-          // Start the next inner subscription
-          innerFrom(project(value, outerIndex)).subscribe(
+          const projected = project(value, outerIndex);
+          if (outerIndex + 1 !== index || subscriber.closed) return;
+          innerFrom(projected).subscribe(
             (innerSubscriber = createOperatorSubscriber(
               subscriber,
               // When we get a new inner value, next it through. Note that this is
`,
  },
  {
    kind: "correctness",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-geometric-zero",
    file: "src/geometric_mean.js",
    line: 52,
    title: "A zero factor gives a NaN geometric mean",
    summary:
      "The product of two finite factors of `1e200` overflows before the loop reaches zero. Multiplying the resulting infinity by zero produces `NaN`.",
    workload:
      "Append a zero to `n` identical finite factors. Record one if the mean equals zero. A single factor before zero serves as the control.",
    calculation:
      "A product with a zero factor is zero. Taking any positive integer root leaves zero. The model checks this identity for each length.",
    unit: "zero means",
    example: `import geometricMean from "./package/src/geometric_mean.js";

export const run = (n: number) => Number(geometricMean([...Array(n).fill(1e200), 0]) === 0);`,
    controls: `export const controls = () => [geometricMean([2, 8]), geometricMean([0, 4, 3])];`,
    action: "MultiplyGrowthFactors",
    expected: "1",
    samples: [
      [1, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
      [0, 1],
    ],
    fix: "Use the existing logarithmic mean when multiplication gives zero or a nonfinite product. The logarithm of a zero factor contributes negative infinity, which exponentiates to zero. Keep the original input checks.",
    patch: `diff --git a/src/geometric_mean.js b/src/geometric_mean.js
--- a/src/geometric_mean.js
+++ b/src/geometric_mean.js
@@ -1,3 +1,5 @@
+import logAverage from "./log_average.js";
+
 /**
  * The [Geometric Mean](https://en.wikipedia.org/wiki/Geometric_mean) is
  * a mean function that is more useful for numbers in different
@@ -52,6 +54,7 @@ function geometricMean(x) {
         value *= x[i];
     }
\x20
+    if (!Number.isFinite(value) || value === 0) return logAverage(x);
     return Math.pow(value, 1 / x.length);
 }
\x20
`,
  },
  {
    kind: "correctness",
    name: "@tanstack/table-core",
    project: "TanStack Table",
    slug: "tanstack-table-core-missing-number-order",
    file: "packages/table-core/src/features/row-sorting/sortFns.ts",
    line: 144,
    title: "Sorting puts NaN before a number and the number before NaN",
    summary:
      "The basic comparator checks equality and greater-than, then defaults to minus one. Both tests fail for a NaN in either position, so reversing the arguments preserves a negative result.",
    workload:
      "Compare each positive number `n` with a missing numeric reading represented by NaN, then reverse the order. Add the signs of the two comparison results.",
    calculation:
      "A consistent comparison must reverse its sign when the inputs swap, or return zero in both directions. The two signs must always sum to zero.",
    unit: "sum of comparison signs",
    example: `import { constructTable, coreFeatures, sortFn_basic } from "./package/packages/table-core/src/index.ts";
import { storeReactivityBindings } from "./package/packages/table-core/src/store-reactivity-bindings.ts";

const compare = (left: string | number, right: string | number) => {
  const table = constructTable({
    features: { ...coreFeatures, coreReactivityFeature: storeReactivityBindings() },
    data: [{ value: left }, { value: right }],
    columns: [{ id: "value", accessorKey: "value" }]
  });
  const [first, second] = table.getCoreRowModel().rows;
  return sortFn_basic(first, second, "value");
};

export const run = (n: number) => {
  return Math.sign(compare(n, NaN)) + Math.sign(compare(NaN, n));
};`,
    controls: `export const controls = () => [compare(2, 4), compare(4, 2), compare(3, 3), compare('a', 'c')];`,
    action: "CompareMissingNumbers",
    expected: "0",
    samples: [
      [-2, 0],
      [-2, 0],
      [-2, 0],
      [-2, 0],
      [-2, 0],
      [-2, 0],
      [-2, 0],
      [-2, 0],
    ],
    fix: "Place NaN after ordinary numeric values in ascending order and treat two missing readings as tied. This chooses an explicit ordering for the case the original comparator left inconsistent.",
    patch: `diff --git a/packages/table-core/src/features/row-sorting/sortFns.ts b/packages/table-core/src/features/row-sorting/sortFns.ts
--- a/packages/table-core/src/features/row-sorting/sortFns.ts
+++ b/packages/table-core/src/features/row-sorting/sortFns.ts
@@ -141,6 +141,8 @@ export const sortFn_basic = /* @__PURE__ */ constructSortFn({
 // Utils
\x20
 function compareBasic(a: any, b: any) {
+  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : 1
+  if (Number.isNaN(b)) return -1
   return a === b ? 0 : a > b ? 1 : -1
 }
\x20
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-bezier-optimization",
    file: "src/animation/KeyframeTrack.js",
    line: 518,
    title: "Animation optimization removes a key that bends a Bézier segment",
    summary:
      "The optimizer treats three equal values as a flat run. A Bézier track can leave and return to the same value between keys because its handles also determine the shape.",
    workload:
      "Give three zero keys a handle of height `n` at each end of the first segment. Optimize the track and sample halfway through that segment. Multiply by 4000 and round.",
    calculation:
      "The two middle Bernstein weights at the midpoint are each `3/8`. Two handles at height `n` give `3n/4`. Deleting the middle key changes the duration of the segment.",
    unit: "scaled midpoint",
    example: `import { NumberKeyframeTrack } from "./package/src/animation/tracks/NumberKeyframeTrack.js";
import { InterpolateBezier } from "./package/src/constants.js";

export const run = (n: number) => {
  const track = new NumberKeyframeTrack(".x", [0, 1, 2], [0, 0, 0], InterpolateBezier);
  track.settings = {
    inTangents: new Float32Array([0, 0, 0.75, n, 1.75, 0]),
    outTangents: new Float32Array([0.25, n, 1.25, 0, 2, 0])
  };
  return Math.round(4000 * track.optimize().createInterpolant().evaluate(0.5)[0]);
};`,
    controls: `export const controls = () => Array.from(new NumberKeyframeTrack(".x", [0, 1, 2], [4, 4, 4]).optimize().times);`,
    action: "PreserveCurveShape",
    expected: "3000 * n",
    samples: [
      [2940, 3000],
      [5881, 6000],
      [8821, 9000],
      [11761, 12000],
      [14701, 15000],
      [17642, 18000],
      [20582, 21000],
      [23522, 24000],
    ],
    fix: "Keep the keys of a Bézier track with explicit handles. Removing a key safely would require comparing the shapes on both sides of it. Continue simplifying linear runs.",
    patch: `diff --git a/src/animation/KeyframeTrack.js b/src/animation/KeyframeTrack.js
--- a/src/animation/KeyframeTrack.js
+++ b/src/animation/KeyframeTrack.js
@@ -491,6 +491,8 @@ class KeyframeTrack {
 \t */
 \toptimize() {
\x20
+		if ( this.getInterpolation() === InterpolateBezier && AnimationUtils.hasTangents( this.settings ) ) return this;
+
 \t\t// (0,0,0,0,1,1,1,0,0,0,0,0,0,0) --> (0,0,1,1,0,0)
\x20
 \t\t// times or values may be shared with other tracks, so overwriting is unsafe
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-distance-zero",
    file: "src/extras/core/Curve.js",
    line: 217,
    title: "An explicit distance of zero selects a point inside a curve",
    summary:
      "`getUtoTmapping` accepts an absolute distance. Its truth test treats zero as missing, so a positive fallback fraction moves the point away from the start.",
    workload:
      "Supply fractions `n/10` and an absolute distance of zero on a straight line. Read the returned parameter in tenths.",
    calculation:
      "A distance measured from the start is zero only at the start of this line. The fractional parameter should have no effect when the caller supplies a distance.",
    unit: "parameter in tenths",
    example: `import { LineCurve } from "./package/src/extras/curves/LineCurve.js";
import { Vector2 } from "./package/src/math/Vector2.js";

export const run = (n: number) => {
  const line = new LineCurve(new Vector2(0, 0), new Vector2(10, 0));
  return Math.round(line.getUtoTmapping(n / 10, 0) * 10);
};`,
    controls: `export const controls = () => [null, 3, 10].map(d => new LineCurve(new Vector2(), new Vector2(10, 0)).getUtoTmapping(0.5, d));`,
    action: "MapArcDistance",
    expected: "0",
    samples: [
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
    ],
    fix: "Test for the default `null` value explicitly. That keeps fractional mapping for omitted distances and honors zero as an absolute distance.",
    patch: `diff --git a/src/extras/core/Curve.js b/src/extras/core/Curve.js
--- a/src/extras/core/Curve.js
+++ b/src/extras/core/Curve.js
@@ -214,7 +214,7 @@ class Curve {
\x20
 \t\tlet targetArcLength; // The targeted u distance value to get
\x20
-		if ( distance ) {
+		if ( distance !== null ) {
\x20
 \t\t\ttargetArcLength = distance;
\x20
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-distant-sphere",
    file: "src/math/Ray.js",
    line: 313,
    title: "A ray hits a distant sphere it passes beside",
    summary:
      "The ray travels along the x axis. The sphere sits two units above it with radius one. Subtracting two squared distances near `10^18` erases the four square units of separation.",
    workload:
      "Move a unit sphere along the line `y = 2` to x coordinates `10^(n + 2)`. Record one if the ray reports an intersection.",
    calculation:
      "The closest point on the ray is directly below the center. Their distance is two at every position, which exceeds the radius.",
    unit: "reported hits",
    example: `import { Ray } from "./package/src/math/Ray.js";
import { Vector3 } from "./package/src/math/Vector3.js";
import { Sphere } from "./package/src/math/Sphere.js";

export const run = (n: number) => {
  const ray = new Ray(new Vector3(), new Vector3(1, 0, 0));
  const sphere = new Sphere(new Vector3(10 ** (n + 2), 2, 0), 1);
  return Number(ray.intersectSphere(sphere, new Vector3()) !== null);
};`,
    controls: `export const controls = () => [-3, 0, 2, 4].map(x => new Ray(new Vector3(), new Vector3(1, 0, 0)).intersectSphere(new Sphere(new Vector3(x, 0, 0), 1), new Vector3())?.toArray());`,
    action: "TestRayHit",
    expected: "0",
    samples: [
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [0, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Subtract the projected vector from the center offset before squaring. Reuse the temporary vector to measure the perpendicular distance directly.",
    patch: `diff --git a/src/math/Ray.js b/src/math/Ray.js
--- a/src/math/Ray.js
+++ b/src/math/Ray.js
@@ -310,7 +310,7 @@ class Ray {
\x20
 \t\t_vector.subVectors( sphere.center, this.origin );
 \t\tconst tca = _vector.dot( this.direction );
-		const d2 = _vector.dot( _vector ) - tca * tca;
+		const d2 = _vector.addScaledVector( this.direction, - tca ).lengthSq();
 \t\tconst radius2 = sphere.radius * sphere.radius;
\x20
 \t\tif ( d2 > radius2 ) return null;
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-empty-path-length",
    file: "src/extras/core/CurvePath.js",
    line: 138,
    title: "An empty curve path has undefined length",
    summary:
      "The path stores a running total at the end of each segment. With no segments, reading the last total accesses position minus one and returns `undefined`.",
    workload:
      "Combine `n` empty paths with one line of length `n`. Add the lengths and return minus one when the total is nonfinite.",
    calculation:
      "An empty path contributes zero to the length sum. The single nonempty line determines the total.",
    unit: "total length",
    example: `import { CurvePath } from "./package/src/extras/core/CurvePath.js";
import { LineCurve } from "./package/src/extras/curves/LineCurve.js";
import { Vector2 } from "./package/src/math/Vector2.js";

export const run = (n: number) => {
  const paths = Array.from({ length: n }, () => new CurvePath());
  const line = new LineCurve(new Vector2(), new Vector2(n, 0));
  const length = paths.reduce((sum, path) => sum + path.getLength(), line.getLength());
  return Number.isFinite(length) ? Math.round(length) : -1;
};`,
    controls: `export const controls = () => (() => { const path = new CurvePath(); path.add(new LineCurve(new Vector2(), new Vector2(3, 4))); return path.getLength(); })();`,
    action: "SumSegments",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Return zero if there are no segment totals. For a nonempty path, keep the last cumulative length.",
    patch: `diff --git a/src/extras/core/CurvePath.js b/src/extras/core/CurvePath.js
--- a/src/extras/core/CurvePath.js
+++ b/src/extras/core/CurvePath.js
@@ -135,7 +135,7 @@ class CurvePath extends Curve {
 \t\t// getPoint() depends on getLength
\x20
 \t\tconst lens = this.getCurveLengths();
-		return lens[ lens.length - 1 ];
+		return lens.length === 0 ? 0 : lens[ lens.length - 1 ];
\x20
 \t}
\x20
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-empty-transform",
    file: "src/math/Sphere.js",
    line: 271,
    title: "Scaling an empty sphere to zero gives it a point",
    summary:
      "An empty sphere has negative radius. Multiplication by zero produces negative zero, which passes the radius check for a nonempty sphere.",
    workload:
      "Create an empty sphere and transform it with a zero scale followed by a translation of `n` units. Count whether the transformed sphere contains the translated origin.",
    calculation:
      "An empty set contains no input point that could map to the translated origin. Its image must remain empty even under a singular transformation.",
    unit: "contained points",
    example: `import { Sphere } from "./package/src/math/Sphere.js";
import { Vector3 } from "./package/src/math/Vector3.js";
import { Matrix4 } from "./package/src/math/Matrix4.js";

export const run = (n: number) => {
  const transform = new Matrix4().makeScale(0, 0, 0).setPosition(n, 0, 0);
  return Number(new Sphere().applyMatrix4(transform).containsPoint(new Vector3(n, 0, 0)));
};`,
    controls: `export const controls = () => [0, 2].map(radius => new Sphere(new Vector3(), radius).applyMatrix4(new Matrix4().makeScale(0, 0, 0)).radius);`,
    action: "CollapseBounds",
    expected: "0",
    samples: [
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
      [1, 0],
    ],
    fix: "Preserve the empty sphere before transforming its center and radius. A sphere that already contains a point can still collapse to radius zero.",
    patch: `diff --git a/src/math/Sphere.js b/src/math/Sphere.js
--- a/src/math/Sphere.js
+++ b/src/math/Sphere.js
@@ -267,6 +267,8 @@ class Sphere {
 \t */
 \tapplyMatrix4( matrix ) {
\x20
+		if ( this.isEmpty() ) return this;
+
 \t\tthis.center.applyMatrix4( matrix );
 \t\tthis.radius = this.radius * matrix.getMaxScaleOnAxis();
\x20
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-expanded-draw-range",
    file: "src/core/BufferGeometry.js",
    line: 1181,
    title: "Expanding an index buffer makes hidden triangles drawable",
    summary:
      "`toNonIndexed` copies the material groups and expands the indices in order. The new geometry starts with the default draw range, so it includes triangles outside the selected interval.",
    workload:
      "Give an indexed geometry `n + 1` triangles and request only the final one. Convert to a non-indexed geometry and count the vertex slots in its draw range.",
    calculation:
      "Each index becomes one vertex in the same order. The start and count still refer to the same triangle. Its three slots should be the only ones in range.",
    unit: "drawable slots",
    example: `import { BufferGeometry } from "./package/src/core/BufferGeometry.js";
import { BufferAttribute } from "./package/src/core/BufferAttribute.js";

export const run = (n: number) => {
  const mesh = new BufferGeometry();
  mesh.setAttribute("position", new BufferAttribute(new Float32Array(9), 3));
  mesh.setIndex(Array.from({ length: n + 1 }, () => [0, 1, 2]).flat());
  mesh.setDrawRange(3 * n, 3);
  const result = mesh.toNonIndexed();
  const remaining = result.getAttribute("position").count - result.drawRange.start;
  return Math.min(remaining, result.drawRange.count);
};`,
    controls: `export const controls = () => new BufferGeometry().setIndex([0, 1, 2]).toNonIndexed().drawRange;`,
    action: "ExpandDrawRange",
    expected: "3",
    samples: [
      [6, 3],
      [9, 3],
      [12, 3],
      [15, 3],
      [18, 3],
      [21, 3],
      [24, 3],
      [27, 3],
    ],
    fix: "Transfer the requested range to the new geometry. Use the setter to keep the two range objects independent.",
    patch: `diff --git a/src/core/BufferGeometry.js b/src/core/BufferGeometry.js
--- a/src/core/BufferGeometry.js
+++ b/src/core/BufferGeometry.js
@@ -1179,6 +1179,7 @@ class BufferGeometry extends EventDispatcher {
 \t\t}
\x20
 \t\tconst geometry2 = new BufferGeometry();
+		geometry2.setDrawRange( this.drawRange.start, this.drawRange.count );
\x20
 \t\tconst indices = this.index.array;
 \t\tconst attributes = this.attributes;
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-inverted-box-union",
    file: "src/math/Box3.js",
    line: 662,
    title: "An empty box enlarges its neighbor",
    summary:
      "Shrinking a small box can move its minimum past its maximum. `isEmpty` recognizes that state, but `union` still uses both corners to expand a separate box.",
    workload:
      "Shrink a distant unit box by one on each side. Unite it with a unit box at the origin and measure the resulting width.",
    calculation:
      "The second box has negative extent in every dimension. It contains no points. The union must preserve the width of the first box.",
    unit: "width",
    example: `import { Box3 } from "./package/src/math/Box3.js";
import { Vector3 } from "./package/src/math/Vector3.js";

export const run = (n: number) => {
  const box = new Box3(new Vector3(), new Vector3(1, 1, 1));
  const far = new Box3(new Vector3(n + 2, 0, 0), new Vector3(n + 3, 1, 1));
  return box.union(far.expandByScalar(-1)).getSize(new Vector3()).x;
};`,
    controls: `export const controls = () => new Box3().union(new Box3(new Vector3(), new Vector3(4, 3, 2))).getSize(new Vector3()).toArray();`,
    action: "UniteBounds",
    expected: "1",
    samples: [
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
    ],
    fix: "Skip an empty argument and copy a nonempty argument into an empty receiver. Compare corners only when both boxes contribute points.",
    patch: `diff --git a/src/math/Box3.js b/src/math/Box3.js
--- a/src/math/Box3.js
+++ b/src/math/Box3.js
@@ -659,6 +659,9 @@ class Box3 {
 \t */
 \tunion( box ) {
\x20
+		if ( box.isEmpty() ) return this;
+		if ( this.isEmpty() ) return this.copy( box );
+
 \t\tthis.min.min( box.min );
 \t\tthis.max.max( box.max );
\x20
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-power-boundary",
    file: "src/math/MathUtils.js",
    line: 303,
    title: "Rounding up to a power of two can shrink the input",
    summary:
      "For an input one unit above a large power of two, the logarithm can round down to an integer. Taking its ceiling then returns the smaller power, violating the upper bound.",
    workload:
      "Add one to `2^(44 + n)`. Record how many times the original power fits into the rounded result. All eight inputs are exact integers.",
    calculation:
      "The input lies strictly between successive powers of two. The least power above it is twice the lower one. The floor helper has the corresponding risk below a boundary.",
    unit: "factor over the lower power",
    example: `import { ceilPowerOfTwo, floorPowerOfTwo } from "./package/src/math/MathUtils.js";

export const run = (n: number) => {
  const lower = 2 ** (44 + n);
  return ceilPowerOfTwo(lower + 1) / lower;
};`,
    controls: `export const controls = () => [1, 2, 3, 7, 128, 1000].map(n => [ceilPowerOfTwo(n), floorPowerOfTwo(n)]);`,
    action: "RoundTextureSize",
    expected: "2",
    samples: [
      [2, 2],
      [2, 2],
      [2, 2],
      [2, 2],
      [1, 2],
      [1, 2],
      [1, 2],
      [1, 2],
    ],
    fix: "Compare each candidate power with the original input. Move one power farther only when the logarithm rounded across the requested boundary.",
    patch: `diff --git a/src/math/MathUtils.js b/src/math/MathUtils.js
--- a/src/math/MathUtils.js
+++ b/src/math/MathUtils.js
@@ -300,7 +300,8 @@ function isPowerOfTwo( value ) {
  */
 function ceilPowerOfTwo( value ) {
\x20
-	return Math.pow( 2, Math.ceil( Math.log2( value ) ) );
+	const upper = Math.pow( 2, Math.ceil( Math.log2( value ) ) );
+	return upper < value ? upper * 2 : upper;
\x20
 }
\x20
@@ -312,7 +313,8 @@ function ceilPowerOfTwo( value ) {
  */
 function floorPowerOfTwo( value ) {
\x20
-	return Math.pow( 2, Math.floor( Math.log2( value ) ) );
+	const lower = Math.pow( 2, Math.floor( Math.log2( value ) ) );
+	return lower > value ? lower / 2 : lower;
\x20
 }
\x20
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-small-remainder",
    file: "src/math/MathUtils.js",
    line: 61,
    title: "Wrapping a positive offset can erase it",
    summary:
      "`euclideanModulo` adds the modulus even when the first remainder is already positive. Adding one to `2^57` rounds back to the modulus, so the next remainder becomes zero.",
    workload: "Wrap the integer `n` into the interval `[0, 2^57)`. Read the returned offset.",
    calculation:
      "Every tested number already lies in the requested interval. Reducing it modulo a larger positive number must leave it unchanged.",
    unit: "offset",
    example: `import { euclideanModulo } from "./package/src/math/MathUtils.js";

export const run = (n: number) => euclideanModulo(n, 2 ** 57);`,
    controls: `export const controls = () => [[-3, 5], [3, 5], [-5, 5], [2, -3], [6, -3], [-6, -3]].map(([n, m]) => euclideanModulo(n, m));`,
    action: "WrapOffset",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Return a nonzero remainder directly when its sign already matches the modulus. Keep the correction for opposite signs and preserve the sign of exact multiples.",
    patch: `diff --git a/src/math/MathUtils.js b/src/math/MathUtils.js
--- a/src/math/MathUtils.js
+++ b/src/math/MathUtils.js
@@ -58,7 +58,9 @@ function euclideanModulo( n, m ) {
\x20
 \t// https://en.wikipedia.org/wiki/Modulo_operation
\x20
-	return ( ( n % m ) + m ) % m;
+	const remainder = n % m;
+	if ( remainder !== 0 && ( remainder < 0 ) === ( m < 0 ) ) return remainder;
+	return ( remainder + m ) % m;
\x20
 }
\x20
`,
  },
  {
    kind: "correctness",
    name: "three",
    project: "Three.js",
    slug: "three-trimmed-handles",
    file: "src/animation/KeyframeTrack.js",
    line: 396,
    title: "Trimming a Bézier track leaves its handles on the old keyframes",
    summary:
      "`trim` slices the times and values but leaves the control points in place. Keeping only the last interval then picks handles from the discarded first interval.",
    workload:
      "Build a Bézier track with a curved interval followed by a straight one. Remove the first key and sample the remaining interval halfway through.",
    calculation:
      "The retained control points lie on the line between the last two keys. At time 1.5, halfway between `2n` and `4n`, the value must equal `3n`.",
    unit: "midpoint value",
    example: `import { NumberKeyframeTrack } from "./package/src/animation/tracks/NumberKeyframeTrack.js";
import { InterpolateBezier } from "./package/src/constants.js";

export const run = (n: number) => {
  const track = new NumberKeyframeTrack(".x", [0, 1, 2], [0, 2 * n, 4 * n], InterpolateBezier);
  track.settings = {
    inTangents: new Float32Array([0, 0, 0.75, -2 * n, 1.75, 3.5 * n]),
    outTangents: new Float32Array([0.25, -n, 1.25, 2.5 * n, 2, 4 * n])
  };
  track.trim(1, 2);
  return Math.round(track.createInterpolant().evaluate(1.5)[0]);
};`,
    controls: `export const controls = () => Array.from(new NumberKeyframeTrack(".x", [0, 1, 2], [1, 2, 4]).trim(0, 1).values);`,
    action: "TrimBezierKeys",
    expected: "3 * n",
    samples: [
      [2, 3],
      [4, 6],
      [5, 9],
      [7, 12],
      [9, 15],
      [11, 18],
      [13, 21],
      [14, 24],
    ],
    fix: "Slice both handle buffers using two numbers per component for each retained key. Replace the settings on this track so other tracks can keep sharing the original arrays.",
    patch: `diff --git a/src/animation/KeyframeTrack.js b/src/animation/KeyframeTrack.js
--- a/src/animation/KeyframeTrack.js
+++ b/src/animation/KeyframeTrack.js
@@ -395,6 +395,18 @@ class KeyframeTrack {
 \t\t\tthis.times = times.slice( from, to );
 \t\t\tthis.values = this.values.slice( from * stride, to * stride );
\x20
+			if ( AnimationUtils.hasTangents( this.settings ) ) {
+
+				const start = 2 * stride * from;
+				const end = 2 * stride * to;
+				this.settings = {
+					...this.settings,
+					inTangents: this.settings.inTangents.slice( start, end ),
+					outTangents: this.settings.outTangents.slice( start, end )
+				};
+
+			}
+
 \t\t}
\x20
 \t\treturn this;
`,
  },
  {
    kind: "correctness",
    name: "tinycolor2",
    project: "TinyColor",
    slug: "tinycolor2-palette-opacity",
    file: "mod.js",
    line: 769,
    title: "A monochromatic palette drops the input opacity",
    summary:
      "The palette generator converts the input to HSV and steps through brightness values. It rebuilds colors from three components, leaving out the original alpha even on the starting shade.",
    workload:
      "Request `n` shades of a color with alpha 0.4. Count the swatches with that same opacity.",
    calculation:
      "Only the brightness component varies along the monochromatic sequence. All `n` swatches should retain alpha 0.4.",
    unit: "swatches retaining opacity",
    example: `import tinycolor from "./package/mod.js";

export const run = (n: number) => tinycolor("rgba(50, 100, 150, 0.4)").monochromatic(n)
  .filter((item: { getAlpha(): number }) => item.getAlpha() === 0.4).length;`,
    controls: `export const controls = () => tinycolor('red').monochromatic(4).map((item: { toRgb(): unknown }) => item.toRgb());`,
    action: "GenerateShades",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Carry alpha from the HSV representation into each generated color, including the first one.",
    patch: `diff --git a/mod.js b/mod.js
--- a/mod.js
+++ b/mod.js
@@ -766,7 +766,7 @@ function monochromatic(color, results) {
   var modification = 1 / results;
\x20
   while (results--) {
-    ret.push(tinycolor({ h: h, s: s, v: v }));
+    ret.push(tinycolor({ h: h, s: s, v: v, a: hsv.a }));
     v = (v + modification) % 1;
   }
\x20
`,
  },
  {
    kind: "correctness",
    name: "@tweenjs/tween.js",
    project: "Tween.js",
    slug: "tweenjs-tween-js-absolute-return",
    file: "src/Tween.ts",
    line: 614,
    title: "A return trip adds an absolute target to its starting value",
    summary:
      "The first pass treats a numeric string without a sign as an absolute position. When reversing the tween, the repeat code treats every string as an offset, even when it has no sign.",
    workload:
      "Move from `2n` to the string target `4n`, reverse once and stop halfway through the return leg. Read the current position.",
    calculation:
      "A linear return from `4n` to `2n` has midpoint `3n`. The spelling of the target as an unsigned string should make no difference.",
    unit: "return midpoint",
    example: `import Tween from "./package/src/Tween.ts";

export const run = (n: number) => {
  const point = { x: 2 * n };
  const tween = new Tween(point).to({ x: String(4 * n) }, 100).repeat(1).yoyo(true).start(0);
  tween.update(100);
  tween.update(150);
  return point.x;
};`,
    controls: `export const controls = () => [8, '+3', '-3'].map(x => { const p = { x: 4 }; const tween = new Tween(p).to({x}, 100).repeat(1).yoyo(true).start(0); tween.update(100); tween.update(160); return p.x; });`,
    action: "ReverseStringTarget",
    expected: "3 * n",
    samples: [
      [4, 3],
      [8, 6],
      [12, 9],
      [16, 12],
      [20, 15],
      [24, 18],
      [28, 21],
      [32, 24],
    ],
    fix: "Reuse the initial relative-value calculation when reversing. For a forward repeat, accumulate only strings that begin with a plus or minus sign.",
    patch: `diff --git a/src/Tween.ts b/src/Tween.ts
--- a/src/Tween.ts
+++ b/src/Tween.ts
@@ -509,11 +509,9 @@ export class Tween<T extends UnknownProps = any> {
\x20
 \t\t\t\t// Reassign starting values, restart by making startTime = now
 \t\t\t\tfor (property in this._valuesStartRepeat) {
-					if (!this._yoyo && typeof this._valuesEnd[property] === 'string') {
-						this._valuesStartRepeat[property] =
-							// eslint-disable-next-line
-							// @ts-ignore FIXME?
-							this._valuesStartRepeat[property] + parseFloat(this._valuesEnd[property])
+					const end = this._valuesEnd[property]
+					if (!this._yoyo && typeof end === 'string' && (end[0] === '+' || end[0] === '-')) {
+						this._valuesStartRepeat[property] += parseFloat(end)
 \t\t\t\t\t}
\x20
 \t\t\t\t\tif (this._yoyo) {
@@ -611,7 +609,7 @@ export class Tween<T extends UnknownProps = any> {
 \t\tconst endValue = this._valuesEnd[property]
\x20
 \t\tif (typeof endValue === 'string') {
-			this._valuesStartRepeat[property] = this._valuesStartRepeat[property] + parseFloat(endValue)
+			this._valuesStartRepeat[property] = this._handleRelativeValue(tmp, endValue)
 \t\t} else {
 \t\t\tthis._valuesStartRepeat[property] = this._valuesEnd[property]
 \t\t}
`,
  },
  {
    kind: "correctness",
    name: "@tweenjs/tween.js",
    project: "Tween.js",
    slug: "tweenjs-tween-js-bezier-factorials",
    file: "src/Interpolation.ts",
    line: 34,
    title: "A constant Bézier curve becomes NaN at degree 171",
    summary:
      "The formula computes binomial coefficients from factorials. The factorial of 171 overflows a JavaScript number, so even a curve with identical control values can produce a non-finite midpoint.",
    workload:
      "Build a degree-171 curve with all 172 values equal to `n`. Read its midpoint, returning minus one for a non-finite result.",
    calculation:
      "Every linear interpolation between equal values returns that same value. Repeating those interpolations to evaluate the curve must produce `n`.",
    unit: "midpoint value",
    example: `import Interpolation from "./package/src/Interpolation.ts";

export const run = (n: number) => {
  const value = Interpolation.Bezier(Array(172).fill(n), 0.5);
  return Number.isFinite(value) ? value : -1;
};`,
    controls: `export const controls = () => [0, 0.5, 1].map(t => Interpolation.Bezier([2, 3, 8], t));`,
    action: "EvaluateBezier",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Fall back to de Casteljau's algorithm when the factorial would overflow. This path takes quadratic work and a temporary array but avoids unrepresentable coefficients. Shorter curves retain the original calculation.",
    patch: `diff --git a/src/Interpolation.ts b/src/Interpolation.ts
--- a/src/Interpolation.ts
+++ b/src/Interpolation.ts
@@ -27,6 +27,13 @@ const Interpolation = {
 \tBezier: function (v: number[], k: number): number {
 \t\tlet b = 0
 \t\tconst n = v.length - 1
+		if (n > 170) {
+			const points = v.slice()
+			for (let width = n; width > 0; width--) {
+				for (let i = 0; i < width; i++) points[i] = (1 - k) * points[i] + k * points[i + 1]
+			}
+			return points[0]
+		}
 \t\tconst pw = Math.pow
 \t\tconst bn = Interpolation.Utils.Bernstein
\x20
`,
  },
  {
    kind: "correctness",
    name: "@tweenjs/tween.js",
    project: "Tween.js",
    slug: "tweenjs-tween-js-closed-overshoot",
    file: "src/Interpolation.ts",
    line: 51,
    title: "A closed spline returned NaN one segment past the end",
    summary:
      "For a closed Catmull-Rom spline, the interpolator wraps three neighboring indices but reads the center point directly. An easing value past the final segment can put the center index beyond the control points.",
    workload:
      "Use four segments that start and end at zero. Set the first point after zero to `n` and sample the spline at `1.25` turns. Record `-1` for a nonfinite result.",
    calculation:
      "The control points repeat every full turn. A quarter turn spans one of the four segments, so the value at `1.25` turns should be `n`.",
    unit: "interpolated position",
    example: `import Interpolation from "./package/src/Interpolation.ts";

export const run = (n: number) => {
  const value = Interpolation.CatmullRom([0, n, 9, 3, 0], 1.25);
  return Number.isFinite(value) ? value : -1;
};`,
    controls: `export const controls = () => [0, 0.25, 0.5, 1].map(t => Interpolation.CatmullRom([0, 2, 5, 3, 0], t));`,
    action: "WrapSplineIndex",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "For a closed spline, reduce a parameter outside the interval `[0, 1]` to its fractional turn before selecting control points. Treat a single point as a constant curve. Keep the existing extrapolation for open curves.",
    patch: `diff --git a/src/Interpolation.ts b/src/Interpolation.ts
--- a/src/Interpolation.ts
+++ b/src/Interpolation.ts
@@ -44,8 +44,9 @@ const Interpolation = {
 \t\tconst fn = Interpolation.Utils.CatmullRom
\x20
 \t\tif (v[0] === v[m]) {
-			if (k < 0) {
-				i = Math.floor((f = m * (1 + k)))
+			if (m === 0) return v[0]
+			if (k < 0 || k > 1) {
+				i = Math.floor((f = m * (k - Math.floor(k))))
 \t\t\t}
\x20
 \t\t\treturn fn(v[(i - 1 + m) % m], v[i], v[(i + 1) % m], v[(i + 2) % m], f - i)
`,
  },
  {
    kind: "correctness",
    name: "@tweenjs/tween.js",
    project: "Tween.js",
    slug: "tweenjs-tween-js-foreign-group",
    file: "src/Group.ts",
    line: 43,
    title: "Removing a tween from the wrong group breaks removal from its owner",
    summary:
      "Each tween keeps a pointer to its group. A removal request clears that pointer before checking membership. An unrelated group can leave a tween registered with its real owner but unable to remove itself.",
    workload:
      "Add `n` tweens to one group. Ask a different group to remove them, then call `remove` on each tween. Count the tweens left in the first group.",
    calculation:
      "Removing a nonmember should have no effect. The subsequent self-removal should still reach the original group for each tween, leaving it empty.",
    unit: "members left",
    example: `import Tween from "./package/src/Tween.ts";
import Group from "./package/src/Group.ts";

export const run = (n: number) => {
  const entries = Array.from({ length: n }, () => new Tween({ x: 0 }));
  const owner = new Group(...entries);
  new Group().remove(...entries);
  for (const tween of entries) tween.remove();
  return owner.getAll().length;
};`,
    controls: `export const controls = () => { const tween = new Tween({ x: 1 }); const group = new Group(tween); tween.remove(); return group.getAll().length; };`,
    action: "RemoveFromGroup",
    expected: "0",
    samples: [
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
    ],
    fix: "Check the entry in this group before clearing the owner pointer. A normal removal still deletes the entry from both group tables.",
    patch: `diff --git a/src/Group.ts b/src/Group.ts
--- a/src/Group.ts
+++ b/src/Group.ts
@@ -39,6 +39,7 @@ export default class Group {
\x20
 \tremove(...tweens: Tween[]): void {
 \t\tfor (const tween of tweens) {
+			if (this._tweens[tween.getId()] !== tween) continue
 \t\t\t// @ts-expect-error library internal access
 \t\t\ttween._group = undefined
\x20
`,
  },
  {
    kind: "correctness",
    name: "@tweenjs/tween.js",
    project: "Tween.js",
    slug: "tweenjs-tween-js-paused-end",
    file: "src/Tween.ts",
    line: 296,
    title: "Calling end on a paused tween leaves it playing",
    summary:
      "`end` asks the update loop to advance directly to the final time. The paused check returns immediately, leaving the position, playing flag and completion callback untouched.",
    workload:
      "Start a tween at time zero, pause it at time ten and call `end`. Read the final value of a property whose target is `n`.",
    calculation:
      "An explicit end advances the property to its target. Pausing ordinary clock updates should not prevent that explicit transition.",
    unit: "final position",
    example: `import Tween from "./package/src/Tween.ts";

export const run = (n: number) => {
  const point = { x: 0 };
  new Tween(point).to({ x: n }, 100).start(0).pause(10).end();
  return point.x;
};`,
    controls: `export const controls = () => { const point = {x: 2}; const tween = new Tween(point).to({x: 5}, 100).start(0); tween.pause(10).update(40); const paused = point.x; tween.resume(50).end(); return [paused, point.x, tween.isPlaying()]; };`,
    action: "FinishPausedTween",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Clear the paused state when the caller explicitly ends a tween. The normal update path can then reach the endpoint and run the completion callback.",
    patch: `diff --git a/src/Tween.ts b/src/Tween.ts
--- a/src/Tween.ts
+++ b/src/Tween.ts
@@ -293,6 +293,7 @@ export class Tween<T extends UnknownProps = any> {
 \t}
\x20
 \tend(): this {
+		this._isPaused = false
 \t\tthis._goToEnd = true
 \t\tthis.update(this._startTime + this._duration)
 \t\treturn this
`,
  },
  {
    kind: "correctness",
    name: "valtio",
    project: "Valtio",
    slug: "valtio-callback-receiver",
    file: "src/vanilla/utils/proxyMap.ts",
    line: 148,
    title: "Valtio's reactive map ignored the receiver passed to forEach",
    summary:
      "`proxyMap` promises the same API as a native `Map`. Its `forEach` method calls the callback directly, so the supplied `thisArg` never becomes the callback's `this` value.",
    workload:
      "Pass an object with a total of `0` as the receiver. Visit `n` entries worth `1` each. Have the callback add each value to the receiver's total if the receiver is present. Read the final total.",
    calculation:
      "Native `Map.prototype.forEach` calls the callback once per entry with the supplied receiver. The total should be `n`.",
    unit: "accumulated total",
    example: `import { proxyMap } from "./package/src/vanilla/utils/proxyMap.ts";

export const run = (n: number) => {
  const rows = proxyMap(Array.from({ length: n }, (_, i) => [i, 1] as const));
  const sum = { value: 0 };
  rows.forEach(function (this: typeof sum, value) {
    if (this) this.value += value;
  }, sum);
  return sum.value;
};`,
    controls: `export const controls = () => { const seen: number[] = []; proxyMap([[0, 3], [1, 4]]).forEach(value => seen.push(value)); return seen; };`,
    action: "CallMapVisitor",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Both `proxyMap` and `proxySet` use `Reflect.apply` to invoke the callback with the optional receiver. This works even when the callback has its own `call` property. The callback still receives the value, key and original collection. For a set, the key equals the value.",
    patch: `diff --git a/src/vanilla/utils/proxyMap.ts b/src/vanilla/utils/proxyMap.ts
index 12219f0..2dfa131 100644
--- a/src/vanilla/utils/proxyMap.ts
+++ b/src/vanilla/utils/proxyMap.ts
@@ -141,11 +141,14 @@ export function proxyMap<K, V>(entries?: Iterable<[K, V]> | undefined | null) {
       this.epoch++
       indexMap.clear()
     },
-    forEach(cb: (value: V, key: K, map: Map<K, V>) => void) {
+    forEach(
+      cb: (value: V, key: K, map: Map<K, V>) => void,
+      thisArg: unknown = undefined,
+    ) {
       this.epoch // touch property for tracking
       const map = getMapForThis(this)
       map.forEach((index, key) => {
-        cb(this.data[index]!, key, this)
+        Reflect.apply(cb, thisArg, [this.data[index]!, key, this])
       })
     },
     *entries(): MapIterator<[K, V]> {
diff --git a/src/vanilla/utils/proxySet.ts b/src/vanilla/utils/proxySet.ts
index 6f3ccb7..73545a1 100644
--- a/src/vanilla/utils/proxySet.ts
+++ b/src/vanilla/utils/proxySet.ts
@@ -226,11 +226,15 @@ export function proxySet<T>(initialValues?: Iterable<T> | null) {
       this.epoch++
       indexMap.clear()
     },
-    forEach(cb: (value: T, valueAgain: T, set: Set<T>) => void) {
+    forEach(
+      cb: (value: T, valueAgain: T, set: Set<T>) => void,
+      thisArg: unknown = undefined,
+    ) {
       this.epoch // touch property for tracking
       const map = getMapForThis(this)
       map.forEach((index) => {
-        cb(this.data[index]!, this.data[index]!, this)
+        const value = this.data[index]!
+        Reflect.apply(cb, thisArg, [value, value, this])
       })
     },
     *values(): SetIterator<T> {
`,
  },
  {
    kind: "correctness",
    name: "valtio",
    project: "Valtio",
    slug: "valtio-date-clone",
    file: "src/vanilla/utils/deepClone.ts",
    line: 27,
    title: "Cloning a date leaves an object that cannot return its timestamp",
    summary:
      "The state cloning helper creates a new object with the original prototype, then copies its properties. A Date stores its timestamp internally, so copying properties creates an object with date methods but no timestamp.",
    workload:
      "Clone a state object holding a Date set `n` milliseconds after the epoch. Read the timestamp, using minus one for the TypeError thrown by a date without internal state.",
    calculation:
      "The copied date should represent the original instant. Its timestamp must equal the input millisecond count.",
    unit: "milliseconds since epoch",
    example: `import { deepClone } from "./package/src/vanilla/utils/deepClone.ts";

export const run = (n: number) => {
  const state = deepClone({ date: new Date(n) });
  try {
    return state.date.getTime();
  } catch (error) {
    if (error instanceof TypeError) return -1;
    throw error;
  }
};`,
    controls: `export const controls = () => [deepClone({dates: [1, 2]}), deepClone(null), deepClone(5)];`,
    action: "CloneDateState",
    expected: "n",
    samples: [
      [-1, 1],
      [-1, 2],
      [-1, 3],
      [-1, 4],
      [-1, 5],
      [-1, 6],
      [-1, 7],
      [-1, 8],
    ],
    fix: "Construct a real Date from the original timestamp before copying any extra properties. Explicit reference objects still return unchanged.",
    patch: `diff --git a/src/vanilla/utils/deepClone.ts b/src/vanilla/utils/deepClone.ts
--- a/src/vanilla/utils/deepClone.ts
+++ b/src/vanilla/utils/deepClone.ts
@@ -22,9 +22,11 @@ export function deepClone<T>(
     return obj
   }
\x20
-  const baseObject: T = Array.isArray(obj)
-    ? []
-    : Object.create(Object.getPrototypeOf(obj))
+  const baseObject: T = obj instanceof Date
+    ? new Date(obj.getTime())
+    : Array.isArray(obj)
+      ? []
+      : Object.create(Object.getPrototypeOf(obj))
   Reflect.ownKeys(obj).forEach((key) => {
     baseObject[key as keyof T] = deepClone(obj[key as keyof T], getRefSet)
   })
`,
  },
  {
    kind: "correctness",
    name: "valtio",
    project: "Valtio",
    slug: "valtio-intersection-order",
    file: "src/vanilla/utils/proxySet.ts",
    line: 116,
    title: "A set intersection returns common values in the wrong order",
    summary:
      "Valtio always walks the receiver when it builds an intersection. If the argument is smaller, a native Set walks that argument in its own insertion order.",
    workload:
      "Intersect the values zero through `n + 1` with a two-element set containing `n` followed by zero. Read the first value of the intersection.",
    calculation:
      "The argument contains two values, fewer than the receiver. The native intersection visits `n` first, even though zero was inserted first in the larger set.",
    unit: "first value",
    example: `import { proxySet } from "./package/src/vanilla/utils/proxySet.ts";

export const run = (n: number) => {
  const data = Array.from({ length: n + 2 }, (_, index) => index);
  const shared = proxySet(data).intersection(new Set([n, 0]));
  return Array.from(shared)[0];
};`,
    controls: `export const controls = () => [[...proxySet([2, 1]).intersection(new Set([1, 2]))], [...proxySet([1]).intersection(new Set([2, 1]))]];`,
    action: "OrderCommonValues",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Iterate the smaller set and test membership in the larger one. Prefer the receiver on equal sizes, which preserves its order in a tie.",
    patch: `diff --git a/src/vanilla/utils/proxySet.ts b/src/vanilla/utils/proxySet.ts
--- a/src/vanilla/utils/proxySet.ts
+++ b/src/vanilla/utils/proxySet.ts
@@ -113,10 +113,10 @@ export function proxySet<T>(initialValues?: Iterable<T> | null) {
     this.epoch // touch property for tracking
     const otherSet = proxySet(asIterable(other))
     const result = proxySet<T>()
-    for (const value of this.values()) {
-      if (otherSet.has(value)) {
-        result.add(value)
-      }
+    if (this.size <= otherSet.size) {
+      for (const value of this.values()) if (otherSet.has(value)) result.add(value)
+    } else {
+      for (const value of otherSet.values()) if (this.has(value as T)) result.add(value as T)
     }
     return proxySet(result)
   }
`,
  },
  {
    kind: "correctness",
    name: "valtio",
    project: "Valtio",
    slug: "valtio-map-operand",
    file: "src/vanilla/utils/proxySet.ts",
    line: 95,
    title: "A set union with a map adds an extra entry for every key",
    summary:
      "The implementation reads the default iterator of a Map operand. That iterator yields key-value pairs. Set operations on a map use its keys, so the union gains a new pair for every key it already contains.",
    workload:
      "Start with a reactive set of `n` numbers. Take its union with a map containing exactly those keys and a label for each. Count the distinct members.",
    calculation:
      "Every key already belongs to the set. The union should have `n` members, as a native Set union with the same map does.",
    unit: "members",
    example: `import { proxySet } from "./package/src/vanilla/utils/proxySet.ts";

export const run = (n: number) => {
  const keys = Array.from({ length: n }, (_, index) => index);
  const labels = new Map(keys.map(key => [key, "row"] as const));
  return proxySet(keys).union(labels).size;
};`,
    controls: `export const controls = () => [...proxySet([1, 2]).union(new Set([2, 3]))];`,
    action: "UnionMapKeys",
    expected: "n",
    samples: [
      [2, 1],
      [4, 2],
      [6, 3],
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
    ],
    fix: "Read a native map through its key iterator before the general iterable branch. Other sets and the existing iterable fallback retain their normal iteration.",
    patch: `diff --git a/src/vanilla/utils/proxySet.ts b/src/vanilla/utils/proxySet.ts
--- a/src/vanilla/utils/proxySet.ts
+++ b/src/vanilla/utils/proxySet.ts
@@ -92,6 +92,7 @@ export function proxySet<T>(initialValues?: Iterable<T> | null) {
     typeof (o as { forEach?: unknown }).forEach === 'function'
\x20
   const asIterable = <U>(other: RSetLike<U> | Set<U>): Iterable<U> => {
+    if (other instanceof Map) return other.keys()
     if (isIterable(other)) return other as Iterable<U>
     if (hasForEach(other)) {
       const acc: U[] = []
`,
  },
  {
    kind: "correctness",
    name: "valtio",
    project: "Valtio",
    slug: "valtio-replaced-entry",
    file: "src/vanilla/utils/proxyMap.ts",
    line: 79,
    title: "Valtio notified map subscribers about changes to a replaced value",
    summary:
      "`proxyMap` allocates one array slot per input pair. A repeated key points to the last value, but the earlier object stays in the reactive array. Editing that object still triggers notifications.",
    workload:
      "Build a map from two entries for the same key. Subscribe synchronously, edit the discarded object `n` times and count the notifications seen by the map subscriber.",
    calculation:
      "The map contains only the second object. Editing the discarded object should trigger `0` notifications.",
    unit: "subscriber calls",
    example: `import { proxy, subscribe } from "./package/src/vanilla.ts";
import { proxyMap } from "./package/src/vanilla/utils/proxyMap.ts";

export const run = (n: number) => {
  const earlier = proxy({ count: 0 });
  const rows = proxyMap([["key", earlier], ["key", { count: 1 }]]);
  let notifications = 0;
  const stop = subscribe(rows, () => { notifications++; }, true);
  for (let i = 0; i < n; i++) earlier.count++;
  stop();
  return notifications;
};`,
    controls: `export const controls = () => [...proxyMap([['k', 0], ['j', 1], ['k', 2]]).entries()];`,
    action: "ObserveInitialMap",
    expected: "0",
    samples: [
      [1, 0],
      [2, 0],
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
    ],
    fix: "Reuse the original position when a key repeats. Only the last value enters the reactive array, and the first insertion still determines the key’s position. With `unstable_enableOp` enabled, the storage index in a notification can change. For keys `a`, `b`, `a`, the last value for `a` moves from index 2 to index 0.",
    patch: `diff --git a/src/vanilla/utils/proxyMap.ts b/src/vanilla/utils/proxyMap.ts
--- a/src/vanilla/utils/proxyMap.ts
+++ b/src/vanilla/utils/proxyMap.ts
@@ -75,8 +75,13 @@ export function proxyMap<K, V>(entries?: Iterable<[K, V]> | undefined | null) {
       )
     }
     for (const [key, value] of entries) {
-      indexMap.set(key, initialIndex)
-      initialData[initialIndex++] = value
+      const index = indexMap.get(key)
+      if (index === undefined) {
+        indexMap.set(key, initialIndex)
+        initialData[initialIndex++] = value
+      } else {
+        initialData[index] = value
+      }
     }
   }
\x20
`,
  },
  {
    kind: "correctness",
    name: "valtio",
    project: "Valtio",
    slug: "valtio-shared-map",
    file: "src/vanilla/utils/deepProxy.ts",
    line: 48,
    title: "Deep proxying splits one shared map into two independent maps",
    summary:
      "The deep proxy helper remembers objects it has already visited, but handles maps and sets before that lookup. Two references to the same map therefore get separate reactive containers.",
    workload:
      "Put one map in two fields, deep-proxy the containing object and write `n` through the first field. Read the same key through the second field.",
    calculation:
      "The two fields name the same collection. A write through either reference should appear through both, without changing the source map.",
    unit: "value through second field",
    example: `import { unstable_deepProxy } from "./package/src/vanilla/utils/deepProxy.ts";

export const run = (n: number) => {
  const shared = new Map([["count", 0]]);
  const value = unstable_deepProxy({ left: shared, right: shared });
  value.left.set("count", n);
  return value.right.get("count");
};`,
    controls: `export const controls = () => {
  const value = unstable_deepProxy({ left: new Map([["x", 1]]), right: new Map([["x", 1]]) });
  value.left.set("x", 2);
  return [value.left.get("x"), value.right.get("x")];
};`,
    action: "PreserveSharedMap",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Look up shared references before dispatching on collection type. Register each new reactive map or set in the existing visited table before filling its entries.",
    patch: `diff --git a/src/vanilla/utils/deepProxy.ts b/src/vanilla/utils/deepProxy.ts
--- a/src/vanilla/utils/deepProxy.ts
+++ b/src/vanilla/utils/deepProxy.ts
@@ -34,30 +34,25 @@ export function unstable_deepProxy<T>(
   const visit = (value: unknown) => {
     if (!isObject(value) || getRefSet().has(value)) return value
\x20
-    // Normalize Sets: deep-visit each element before wrapping
-    if (value instanceof Set || isProxySet(value as object)) {
-      const input = value as Iterable<unknown>
-      const items: unknown[] = []
-      for (const el of input) {
-        items.push(visit(el))
-      }
-      return proxySet(items)
+    const hit = memo.get(value)
+    if (hit) return hit
+
+    if (value instanceof Set || isProxySet(value)) {
+      const result = proxySet<unknown>()
+      memo.set(value, result)
+      for (const item of value as Iterable<unknown>) result.add(visit(item))
+      return result
     }
\x20
-    // Normalize Maps: deep-visit keys and values before wrapping
-    if (value instanceof Map || isProxyMap(value as object)) {
-      const input = value as Iterable<[unknown, unknown]>
-      const entries: [unknown, unknown][] = []
-      for (const [k, v] of input) {
-        entries.push([visit(k), visit(v)])
+    if (value instanceof Map || isProxyMap(value)) {
+      const result = proxyMap<unknown, unknown>()
+      memo.set(value, result)
+      for (const [key, item] of value as Iterable<[unknown, unknown]>) {
+        result.set(visit(key), visit(item))
       }
-      return proxyMap(entries)
+      return result
     }
\x20
-    const hit = memo.get(value)
-
-    if (hit) return hit
-
     const target = cloneContainer(value)
     memo.set(value, target)
\x20
`,
  },
  {
    kind: "correctness",
    name: "zod",
    project: "Zod",
    slug: "zod-renamed-entry",
    file: "packages/zod/src/v4/core/registries.ts",
    line: 38,
    title: "Renaming a registered schema leaves its old ID in JSON Schema",
    summary:
      "Registering the same schema again replaces its metadata but only adds to the ID map. After a rename, the registry exports both names for one schema.",
    workload:
      "Start with one string schema named `item0`. Rename it `n` times by adding the same schema with a new ID. Count the exported names.",
    calculation:
      "A schema carries a single current ID. Each rename replaces the previous name, so the registry should export exactly one entry.",
    unit: "exported names",
    example: `import z from "./package/packages/zod/src/v4/index.ts";

export const run = (n: number) => {
  const registry = z.registry<{ id: string }>();
  const item = z.string();
  for (let index = 0; index <= n; index++) {
    registry.add(item, { id: "item" + index });
  }
  return Object.keys(z.toJSONSchema(registry).schemas).length;
};`,
    controls: `export const controls = () => { const reg = z.registry<{ id: string }>(); const a = z.string(); reg.add(a, { id: 'one' }); reg.add(a, { id: 'one' }); reg.add(z.number(), { id: 'two' }); return z.toJSONSchema(reg); };`,
    action: "RenameSchemaId",
    expected: "1",
    samples: [
      [2, 1],
      [3, 1],
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
    ],
    fix: "Retire the previous ID when it changes and still points to this schema. Leave entries owned by a different schema alone.",
    patch: `diff --git a/packages/zod/src/v4/core/registries.ts b/packages/zod/src/v4/core/registries.ts
--- a/packages/zod/src/v4/core/registries.ts
+++ b/packages/zod/src/v4/core/registries.ts
@@ -35,6 +35,12 @@ export class $ZodRegistry<Meta extends MetadataType = MetadataType, Schema exten
     ..._meta: undefined extends Meta ? [$replace<Meta, S>?] : [$replace<Meta, S>]
   ): this {
     const meta: any = _meta[0];
+    const previous = this._map.get(schema);
+    if (previous && typeof previous === "object" && "id" in previous &&
+        typeof previous.id === "string" && previous.id !== meta?.id &&
+        this._idmap.get(previous.id) === schema) {
+      this._idmap.delete(previous.id);
+    }
     this._map.set(schema, meta!);
     if (meta && typeof meta === "object" && "id" in meta) {
       this._idmap.set(meta.id!, schema);
`,
  },
  {
    kind: "correctness",
    name: "zod",
    project: "Zod",
    slug: "zod-replaced-entry",
    file: "packages/zod/src/v4/core/registries.ts",
    line: 54,
    title: "Removing a replaced schema drops its replacement from the export",
    summary:
      "The registry lets a second schema claim an existing ID. Removing the old schema later deletes the ID without checking which schema currently owns it. JSON Schema export uses that ID list.",
    workload:
      "For each of `n` fields, register a string schema, replace it with a number under the same ID and remove the old string. Count the schemas in the exported registry.",
    calculation:
      "Each field still has one registered number schema. Removing the former owners should leave `n` entries available for export.",
    unit: "exported schemas",
    example: `import z from "./package/packages/zod/src/v4/index.ts";

export const run = (n: number) => {
  const registry = z.registry<{ id: string }>();
  for (let index = 0; index < n; index++) {
    const id = "field" + index;
    const old = z.string();
    registry.add(old, { id });
    registry.add(z.number(), { id });
    registry.remove(old);
  }
  return Object.keys(z.toJSONSchema(registry).schemas).length;
};`,
    controls: `export const controls = () => { const reg = z.registry<{ id: string }>(); const schema = z.string(); reg.add(schema, { id: 'name' }); reg.remove(schema); return [reg.has(schema), z.toJSONSchema(reg)]; };`,
    action: "RemoveFormerOwner",
    expected: "n",
    samples: [
      [0, 1],
      [0, 2],
      [0, 3],
      [0, 4],
      [0, 5],
      [0, 6],
      [0, 7],
      [0, 8],
    ],
    fix: "Delete the ID only when the entry still points to the schema being removed. Always remove the old schema's metadata.",
    patch: `diff --git a/packages/zod/src/v4/core/registries.ts b/packages/zod/src/v4/core/registries.ts
--- a/packages/zod/src/v4/core/registries.ts
+++ b/packages/zod/src/v4/core/registries.ts
@@ -51,7 +51,7 @@ export class $ZodRegistry<Meta extends MetadataType = MetadataType, Schema exten
   remove(schema: Schema): this {
     const meta: any = this._map.get(schema);
     if (meta && typeof meta === "object" && "id" in meta) {
-      this._idmap.delete(meta.id!);
+      if (this._idmap.get(meta.id) === schema) this._idmap.delete(meta.id);
     }
     this._map.delete(schema);
     return this;
`,
  },
];
