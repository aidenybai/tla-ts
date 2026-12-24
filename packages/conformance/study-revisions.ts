import type { NpmStudy } from "./npm-studies";

interface StudyRevision {
  commit: string;
  changes: Partial<Pick<NpmStudy, "file" | "line" | "entry" | "bundle" | "model" | "patch">>;
}

export const STUDY_REVISIONS = new Map<string, StudyRevision>([
  [
    "byte-size-per-call-units-persisted",
    {
      commit: "ae5d2a2d0408a1e81f12ac5c4c48a9168246ad40",
      changes: {
        patch: `diff --git a/index.js b/index.js
--- a/index.js
+++ b/index.js
@@ -77,10 +77,9 @@
     }, defaultOptions, options)
     _options.set(this, options)
\x20
-    Object.assign(referenceTables, options.customUnits)
     const prefix = bytes < 0 ? '-' : ''
     bytes = Math.abs(bytes)
-    const table = referenceTables[options.units]
+    const table = (options.customUnits && options.customUnits[options.units]) || referenceTables[options.units]
     if (table) {
       /* It's necessary to lookup the unit range twice since it's possible to round the input value up into the range above */
       let units, roundedBytes
`,
      },
    },
  ],
  [
    "colorizr-gray-base-repeated-red",
    {
      commit: "f076f730f3da8174b13b69b0a578fca8c5094e6f",
      changes: {
        patch: `diff --git a/src/palette.ts b/src/palette.ts
--- a/src/palette.ts
+++ b/src/palette.ts
@@ -3,6 +3,7 @@
 import { MESSAGES, MONOCHROMATIC_LIGHTNESS_MAX } from '~/modules/constants';
 import { invariant } from '~/modules/invariant';
 import { resolveColor } from '~/modules/parsed-color';
+import { constrainDegrees } from '~/modules/utils';
 import { isNumberInRange, isPlainObject, isString } from '~/modules/validators';
 import rotate from '~/rotate';
\x20
@@ -97,8 +98,9 @@
     for (let index = 1; index < size; index++) {
       const color = rotate(input, step * index, 'hex') as HEX;
       const rotatedHsl = resolveColor(color).hsl;
+      const h = rotatedHsl.s === 0 ? constrainDegrees(hsl.h, step * index) : rotatedHsl.h;
\x20
-      output.push(hsl2hex({ ...rotatedHsl, l: lightness ?? hsl.l, s: saturation ?? hsl.s }));
+      output.push(hsl2hex({ h, l: lightness ?? hsl.l, s: saturation ?? hsl.s }));
     }
   }
\x20
`,
      },
    },
  ],
  [
    "cron-next-dates-eight-year-limit",
    {
      commit: "8c7ae0611e44f7711ebba246e4d43c66bea86866",
      changes: {
        patch: `diff --git a/src/time.ts b/src/time.ts
--- a/src/time.ts
+++ b/src/time.ts
@@ -298,7 +298,7 @@
\x20		 * next matching time will be 29 February 2104
\x20		 * source: https://github.com/cronie-crond/cronie/blob/0d669551680f733a4bdd6bab082a0b3d6d7f089c/src/cronnext.c#L401-L403
\x20		 */
-		const maxMatch = DateTime.now().plus({ years: 8 });
+		const maxMatch = date.plus({ years: 8 });
\x20		// determine next date
\x20		while (true) {
\x20			// hard stop if the current date is after the maximum match interval
`,
      },
    },
  ],
  [
    "fabric-negative-half-turn",
    {
      commit: "ee8036ba37249291576fe880a1c37f70b7d9f3a4",
      changes: {
        file: "packages/core/src/util/misc/sin.ts",
        entry: "packages/core/src/Point.ts",
        patch: `diff --git a/packages/core/src/util/misc/sin.ts b/packages/core/src/util/misc/sin.ts
--- a/packages/core/src/util/misc/sin.ts
+++ b/packages/core/src/util/misc/sin.ts
@@ -12,7 +12,7 @@
   if (angle === 0) {
     return 0;
   }
-  const angleSlice = angle / halfPI;
+  const angleSlice = Math.abs(angle) / halfPI;
   const value = Math.sign(angle);
   switch (angleSlice) {
     case 1:
`,
      },
    },
  ],
  [
    "fabric-reflex-angle-boundary-vector",
    {
      commit: "ee8036ba37249291576fe880a1c37f70b7d9f3a4",
      changes: {
        file: "packages/core/src/util/misc/vectors.ts",
        patch: `diff --git a/packages/core/src/util/misc/vectors.ts b/packages/core/src/util/misc/vectors.ts
index 1f2c89e..84e8420 100644
--- a/packages/core/src/util/misc/vectors.ts
+++ b/packages/core/src/util/misc/vectors.ts
@@ -96,5 +96,28 @@
   const AxB = crossProduct(a, b);
   const AxT = crossProduct(a, t);
   const BxT = crossProduct(b, t);
-  return AxB >= 0 ? AxT >= 0 && BxT <= 0 : !(AxT <= 0 && BxT >= 0);
+  if (AxB >= 0) return AxT >= 0 && BxT <= 0;
+  if (!(AxT <= 0 && BxT >= 0)) return true;
+
+  // A cross product can round to zero just outside the sector. Compare
+  // the signed components in lowest terms only on a possible boundary.
+  const onRay = (v: Point) => {
+    if (Math.sign(t.x) !== Math.sign(v.x) || Math.sign(t.y) !== Math.sign(v.y))
+      return false;
+    if (v.x === 0 || v.y === 0) return true;
+    const divisor = (p: Point) => {
+      let x = Math.abs(p.x);
+      let y = Math.abs(p.y);
+      while (y) [x, y] = [y, x % y];
+      return x;
+    };
+    const d = divisor(t);
+    const e = divisor(v);
+    const x = t.x / d;
+    const y = t.y / d;
+    return (
+      Number.isFinite(x) && Number.isFinite(y) && x === v.x / e && y === v.y / e
+    );
+  };
+  return (AxT === 0 && onRay(a)) || (BxT === 0 && onRay(b));
 };
`,
      },
    },
  ],
  [
    "fabric-zero-black-white-threshold",
    {
      commit: "ee8036ba37249291576fe880a1c37f70b7d9f3a4",
      changes: {
        file: "packages/core/src/color/Color.ts",
        patch: `diff --git a/packages/core/src/color/Color.ts b/packages/core/src/color/Color.ts
--- a/packages/core/src/color/Color.ts
+++ b/packages/core/src/color/Color.ts
@@ -161,7 +161,7 @@
    */
   toBlackWhite(threshold: number) {
     const [average, , , a] = greyAverage(this.getSource());
-    const bOrW = average < (threshold || 127) ? 0 : 255;
+    const bOrW = average < (threshold ?? 127) ? 0 : 255;
     this.setSource([bOrW, bOrW, bOrW, a]);
     return this;
   }
`,
      },
    },
  ],
  [
    "fast-equals",
    {
      commit: "7017a87449ad9a27f57943c8906a8b1c0ba25b45",
      changes: {
        patch: `diff --git a/src/utils.ts b/src/utils.ts
index e175d50..4713c44 100644
--- a/src/utils.ts
+++ b/src/utils.ts
@@ -78,6 +78,9 @@ export function areStrictPropertiesEqual(
       || descriptorA.configurable !== descriptorB.configurable
       || descriptorA.enumerable !== descriptorB.enumerable
       || descriptorA.writable !== descriptorB.writable
+      || (descriptorA.writable === undefined
+        && ((descriptorA.get === undefined) !== (descriptorB.get === undefined)
+          || (descriptorA.set === undefined) !== (descriptorB.set === undefined)))
     ) {
       return false;
     }
`,
      },
    },
  ],
  [
    "fuse-js-expanded-highlight",
    {
      commit: "c93ed10df0716a35260b762b3fd8346a3c0896c8",
      changes: {
        file: "src/search/fuzzy/index.ts",
        patch: `diff --git a/src/search/fuzzy/index.ts b/src/search/fuzzy/index.ts
--- a/src/search/fuzzy/index.ts
+++ b/src/search/fuzzy/index.ts
@@ -113,14 +113,15 @@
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
@@ -130,7 +131,7 @@
       }
\x20
       if (includeMatches) {
-        result.indices = [[0, text.length - 1]]
+        result.indices = [[0, originalLength - 1]]
       }
\x20
       return result
`,
        line: 113,
      },
    },
  ],
  [
    "inflectkit-appendices-singular",
    { commit: "3f6793c68a9aac84509f8f4f082a3f41a483ab47", changes: {} },
  ],
  [
    "jsonc-parser-strip-comments-replace-adds-character",
    {
      commit: "edc18ef86cf20f7190f41c15e92d57a7ff8acb4c",
      changes: {
        patch: `diff --git a/src/impl/scanner.ts b/src/impl/scanner.ts
--- a/src/impl/scanner.ts
+++ b/src/impl/scanner.ts
@@ -247,7 +247,7 @@
\x20
\x20			// comments
\x20			case CharacterCodes.slash: {
-				const start = pos - 1;
+				const start = pos;
\x20				// Single-line comment
\x20				if (text.charCodeAt(pos + 1) === CharacterCodes.slash) {
\x20					pos += 2;
`,
      },
    },
  ],
  [
    "lodash-map",
    {
      commit: "2b5e6f7399a7b48005140b5d5c6bc6c0e62919a8",
      changes: {
        file: "lodash.js",
        entry: "lodash.js",
        model: `import {} from "node:path";

Object.defineProperty(globalThis, "Buffer", { value: undefined, configurable: true, writable: true });
Object.defineProperty(globalThis, "process", { value: undefined, configurable: true, writable: true });

Date.now = () => 1750000000000;
const { isEqual } = (await import("./module.js")).default;

let isEqualMap = true;
let swapped = false;

export const compare = (swap: boolean, reverse: boolean) => {
  const original = new Map([
    ["red", "blue"],
    ["gold", "green"],
  ]);
  const pair: [string, string] = swap ? ["blue", "red"] : ["red", "blue"];
  const entries: [string, string][] = [pair, ["gold", "green"]];
  swapped = swap;
  isEqualMap = isEqual(original, new Map(reverse ? entries.reverse() : entries));
};

export const respectsKeys = () => isEqualMap === !swapped;
`,
        patch: `diff --git a/lodash.js b/lodash.js
index 8634cab..555c404 100644
--- a/lodash.js
+++ b/lodash.js
@@ -5832,9 +5832,10 @@
             return stacked == other;
           }
-          bitmask |= COMPARE_UNORDERED_FLAG;
-
           // Recursively compare objects (susceptible to call stack limits).
           stack.set(object, other);
-          var result = equalArrays(convert(object), convert(other), bitmask, customizer, equalFunc, stack);
+          var result = equalArrays(convert(object), convert(other),
+            bitmask | COMPARE_UNORDERED_FLAG, customizer, function(value, otherValue) {
+              return equalFunc(value, otherValue, bitmask, customizer, stack);
+            }, stack);
           stack['delete'](object);
           return result;
`,
      },
    },
  ],
  [
    "luxon-named-zone-interval",
    {
      commit: "f427515a38f6a671f8de663e6bcc040ed81f114e",
      changes: {
        patch: `diff --git a/src/interval.js b/src/interval.js
--- a/src/interval.js
+++ b/src/interval.js
@@ -136,7 +136,17 @@
    */
   static fromISO(text, opts) {
     const { zone, setZone, ...restOpts } = opts || {};
-    const [s, e] = (text || "").split("/", 2);
+    const value = text || "";
+    let inZone = false;
+    let separator = 0;
+    for (; separator < value.length; separator++) {
+      const char = value[separator];
+      if (char === "[") inZone = true;
+      if (char === "]") inZone = false;
+      if (char === "/" && !inZone) break;
+    }
+    const s = value.slice(0, separator);
+    const e = value.slice(separator + 1);
     if (s && e) {
       let start, startIsValid;
       try {
`,
      },
    },
  ],
  [
    "pure-color-parse-alpha-without-leading-zero",
    {
      commit: "5d55b887e28ca8c4293e960489d7d81a51ef420c",
      changes: {
        entry: "parse/parse.js",
        bundle: "node",
        model: `import { parse } from "./module.js";

let tested = false;
let wanted = 0;
let alphaPercent = 0;

export const parseAlphaWithoutLeadingZero = () => {
  tested = true;
  wanted = 50;
  alphaPercent = Math.round(parse("rgba(255, 0, 0, .5)")[3] * 100);
};

export const parseAlphaWithLeadingZero = () => {
  tested = true;
  wanted = 50;
  alphaPercent = Math.round(parse("rgba(255, 0, 0, 0.5)")[3] * 100);
};

export const readsAlpha = () => !tested || alphaPercent === wanted;`,
        patch: `diff --git a/parse/extractComponents.js b/parse/extractComponents.js
--- a/parse/extractComponents.js
+++ b/parse/extractComponents.js
@@ -1,4 +1,4 @@
-var component = /-?\\d+(\\.\\d+)?%?/g;
+var component = /-?(\\d+(\\.\\d+)?|\\.\\d+)%?/g;
\x20
 /**
  * @param {string} color
diff --git a/parse/rgb.js b/parse/rgb.js
--- a/parse/rgb.js
+++ b/parse/rgb.js
@@ -9,10 +9,12 @@
  */
 function parseRgbComponent(component, i) {
   if (i < 3) {
+    var value = parseInt(component, 10);
+    if (isNaN(value)) value = 0;
     if (component.indexOf('%') != -1) {
-      return Math.round(255 * clamp(parseInt(component, 10), 0, 100)/100);
+      return Math.round(255 * clamp(value, 0, 100)/100);
     } else {
-      return clamp(parseInt(component, 10), 0, 255);
+      return clamp(value, 0, 255);
     }
   } else {
     return clamp(parseFloat(component), 0, 1);
`,
      },
    },
  ],
  [
    "remotion-spring-low-fps-lost-time",
    {
      commit: "777b161e6c879258c331ae5a08816c1614fde424",
      changes: {
        patch: `diff --git a/packages/core/src/spring/spring-utils.ts b/packages/core/src/spring/spring-utils.ts
--- a/packages/core/src/spring/spring-utils.ts
+++ b/packages/core/src/spring/spring-utils.ts
@@ -43,7 +43,7 @@
\x20	// Timestamps are rounded separately. Reuse only coefficients for an identical delta.
\x20	const rates = new Map<number, readonly [number, number, number]>();
\x20	return (animation: AnimationNode, now: number) => {
-		const t = Math.min(now - animation.lastTimestamp, 64) / 1000;
+		const t = (now - animation.lastTimestamp) / 1000;
\x20		let rate = rates.get(t);
\x20		if (!rate) {
\x20			rate = underDamped
`,
      },
    },
  ],
  [
    "stdlib-drotg-overflowed-scale",
    {
      commit: "843bc5d08909e7b9e926d550f66ebe7f07441482",
      changes: {
        file: "lib/main.js",
        model: `import fn from "./module.js";

let tested = false;
let result = "";
let expected = "";

export const largeColumn = () => {
  tested = true;
  const out = new Float64Array([9e307]);
  fn(out, new Float64Array([1.2e308]), new Float64Array(1), new Float64Array(1));
  result = String(out[0]);
  expected = "1.5e+308";
};

export const axisColumn = () => {
  tested = true;
  const out = new Float64Array([0]);
  fn(out, new Float64Array([2]), new Float64Array(1), new Float64Array(1));
  result = String(out[0]);
  expected = "2";
};

export const radiusMatchesLength = () => !tested || result === expected;
`,
        patch: `diff --git a/lib/ndarray.js b/lib/ndarray.js
--- a/lib/ndarray.js
+++ b/lib/ndarray.js
@@ -83,10 +83,21 @@
\x20		r = 0.0;
\x20		z = 0.0;
\x20	} else {
-		r = scale * sqrt( abs2( a/scale ) + abs2( b/scale ) );
-		r *= sign;
-		c = a / r;
-		s = b / r;
+		if ( scale === Infinity && aa !== Infinity && ab !== Infinity ) {
+			// Scale by a power of two and form the rotation before restoring the radius.
+			scale = Math.pow( 2, 1023 );
+			a /= scale;
+			b /= scale;
+			r = sign * sqrt( abs2( a ) + abs2( b ) );
+			c = a / r;
+			s = b / r;
+			r *= scale;
+		} else {
+			r = scale * sqrt( abs2( a/scale ) + abs2( b/scale ) );
+			r *= sign;
+			c = a / r;
+			s = b / r;
+		}
\x20		z = 1.0;
\x20		if ( aa > ab ) {
\x20			z = s;
`,
      },
    },
  ],
  [
    "stdlib-float32-deviation-infinite-variance",
    {
      commit: "4fe0e72ed3bd9dfd386e5d00d7a150c138d1eb00",
      changes: {
        patch: `diff --git a/lib/ndarray.js b/lib/ndarray.js
index 843aff7..5cc1a31 100644
--- a/lib/ndarray.js
+++ b/lib/ndarray.js
@@ -21,6 +21,7 @@
 // MODULES //
\x20
 var svariancepn = require( '@stdlib/stats-strided-svariancepn' ).ndarray;
+var float64ToFloat32 = require( '@stdlib/number-float64-base-to-float32' );
 var sqrtf = require( '@stdlib/math-base-special-sqrtf' );
\x20
\x20
@@ -45,7 +46,40 @@ var sqrtf = require( '@stdlib/math-base-special-sqrtf' );
 * // returns 2.5
 */
 function sstdevpn( N, correction, x, strideX, offsetX ) {
-	return sqrtf( svariancepn( N, correction, x, strideX, offsetX ) );
+	var mu;
+	var ix;
+	var M2;
+	var M;
+	var n;
+	var v;
+	var d;
+	var i;
+
+	v = svariancepn( N, correction, x, strideX, offsetX );
+	n = N - correction;
+	if ( v < Infinity || N <= 0 || n <= 0.0 ) {
+		return sqrtf( v );
+	}
+	// Overflow in the variance or the sum can produce Infinity or NaN.
+	// Repeat the two passes in double precision before rounding the square root.
+	mu = 0.0;
+	ix = offsetX;
+	for ( i = 0; i < N; i++ ) {
+		mu += x[ ix ];
+		ix += strideX;
+	}
+	mu /= N;
+	M2 = 0.0;
+	M = 0.0;
+	ix = offsetX;
+	for ( i = 0; i < N; i++ ) {
+		d = x[ ix ] - mu;
+		M2 += d * d;
+		M += d;
+		ix += strideX;
+	}
+	v = (M2/n) - ((M/N)*(M/n));
+	return float64ToFloat32( Math.sqrt( v ) );
 }
\x20
\x20
diff --git a/package.json b/package.json
index f57bef0..31497ee 100644
--- a/package.json
+++ b/package.json
@@ -52,2 +52,3 @@
     "@stdlib/napi-export": "^0.3.1",
+    "@stdlib/number-float64-base-to-float32": "^0.2.3",
     "@stdlib/stats-strided-svariancepn": "^0.1.1",
@@ -65,3 +66,2 @@
     "@stdlib/number-float32-base-assert-is-almost-same-value": "^0.1.1",
-    "@stdlib/number-float64-base-to-float32": "^0.2.3",
     "@stdlib/random-array-discrete-uniform": "^0.2.2",
`,
      },
    },
  ],
  [
    "stdlib-squeezed-matrix-scalar-stride",
    {
      commit: "8c4a4b8bc2235c4978c10ccaa6cff823a125ee7b",
      changes: {
        model: `import removeSingletonDimensions from "./module.js";
import ndarray from "./node_modules/@stdlib/ndarray-base-ctor/lib/index.js";

let tested = false;
let result = "";
let expected = "";

export const singleCell = () => {
  const x = ndarray("generic", [12], [1, 1], [1, 1], 0, "row-major");
  tested = true;
  result = JSON.stringify(removeSingletonDimensions(x, false).strides);
  expected = "[0]";
};

export const existingScalar = () => {
  const x = ndarray("generic", [12], [], [0], 0, "row-major");
  tested = true;
  result = JSON.stringify(removeSingletonDimensions(x, false).strides);
  expected = "[0]";
};

export const scalarStrides = () => !tested || result === expected;
`,
        patch: `diff --git a/lib/main.js b/lib/main.js
--- a/lib/main.js
+++ b/lib/main.js
@@ -74,6 +74,9 @@
\x20			strides.push( st[ i ] );
\x20		}
\x20	}
+	if ( shape.length === 0 ) {
+		strides.push( 0 );
+	}
\x20	return new x.constructor( getDType( x ), getData( x ), shape, strides, getOffset( x ), getOrder( x ), { // eslint-disable-line max-len
\x20		'readonly': !writable
\x20	});
`,
      },
    },
  ],
  [
    "uplot-binary-log-minimum-rounded-up",
    {
      commit: "1d5dd39b5aefa7f90e4811c05e055999cf2b4392",
      changes: {
        patch: `diff --git a/src/utils.js b/src/utils.js
--- a/src/utils.js
+++ b/src/utils.js
@@ -101,7 +101,14 @@
\x20	if (base == 2 || fullMags) {
\x20		let awayFromZero = val < 0 ? !upper : upper;
\x20		let exp = awayFromZero ? ceil(log) : floor(log);
-		return sign(val) * (base == 2 ? pow(2, exp) : pow10(exp));
+		if (base == 2) {
+			// Rounding log2 to a whole exponent can exclude a nearby endpoint.
+			let bound = pow(2, exp);
+			if (awayFromZero && bound < mag) bound = pow(2, exp + 1);
+			if (!awayFromZero && bound > mag) bound = pow(2, exp - 1);
+			return sign(val) * bound;
+		}
+		return sign(val) * pow10(exp);
\x20	}
\x20
\x20	let exp = floor(log);
`,
      },
    },
  ],
  [
    "n2words-hungarian-thousands-after-million",
    {
      commit: "0e97db630fcf88a736341a0efe798f1e9a899cf2",
      changes: {
        line: 180,
        patch: `diff --git a/src/hu-HU.js b/src/hu-HU.js
index 78e5034..d0d0a55 100644
--- a/src/hu-HU.js
+++ b/src/hu-HU.js
@@ -149,7 +149,7 @@ function tensToCardinal(n) {
  * @returns {string} The number in Hungarian words, or an empty string for zero
  */
 function lastGroupToWords(n) {
-  return n === 0n ? '' : integerToWords(n)
+  return n === 0n ? '' : integerToWordsInner(n, ZERO, true)
 }
\x20
 /**
@@ -168,16 +168,17 @@ function hundredsToCardinal(n) {
\x20
 /**
  * @param {bigint} n The integer (under one million) to convert
+ * @param {boolean} followsScale Whether a higher group precedes this number
  * @returns {string} The number in Hungarian words
  */
-function thousandsToCardinal(n) {
+function thousandsToCardinal(n, followsScale) {
   const thousands = n / 1000n
   let prefix = 'ezer'
   if (thousands !== 1n) {
     prefix = integerToWordsInner(thousands, '') + prefix
   }
   const postfix = lastGroupToWords(n % 1000n)
-  const middle = (n <= 2000n || postfix === '') ? '' : '-'
+  const middle = ((!followsScale && n <= 2000n) || postfix === '') ? '' : '-'
   return prefix + middle + postfix
 }
\x20
@@ -216,9 +217,10 @@ function bigNumberToCardinal(n) {
 /**
  * @param {bigint} n The integer to convert
  * @param {string} [zeroWord] The word to use for zero (empty string in compound contexts)
+ * @param {boolean} [followsScale] Whether a higher group precedes this number
  * @returns {string} The number in Hungarian words
  */
-function integerToWordsInner(n, zeroWord = ZERO) {
+function integerToWordsInner(n, zeroWord = ZERO, followsScale = false) {
   // Normalize to BigInt for consistent comparisons
   if (typeof n !== 'bigint') n = BigInt(n)
\x20
@@ -238,7 +240,7 @@ function integerToWordsInner(n, zeroWord = ZERO) {
     return hundredsToCardinal(n)
   }
   if (n < 1_000_000n) {
-    return thousandsToCardinal(n)
+    return thousandsToCardinal(n, followsScale)
   }
   return bigNumberToCardinal(n)
 }
`,
      },
    },
  ],
]);
