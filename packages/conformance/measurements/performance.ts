import type { PerformanceStudy } from "./model";

export const PERFORMANCE_STUDIES: PerformanceStudy[] = [
  {
    kind: "performance",
    name: "async",
    project: "Async",
    slug: "async-dependency-edges",
    file: "lib/auto.js",
    line: 311,
    title: "Async scans the whole task graph to find each next task",
    summary:
      "Before `auto` starts the tasks, it checks their dependency order. For each task it removes from the work list, `getDependents` scans every task definition to find the outgoing edges.",
    workload:
      "Run a chain of `n + 1` tasks. Count task definitions visited to find dependents, edges recorded and edges followed in the ordering check.",
    calculation:
      "The original visits all `n + 1` definitions for each of `n + 1` completed tasks, then follows `n` edges. The patch records each edge once and follows it once.",
    unit: "task and edge visits",
    example: `import auto from "./package/lib/auto.js";

export const run = (n: number) => {
  const tasks = Object.fromEntries(Array.from({ length: n + 1 }, (_, index) => {
    const previous = "task" + (index - 1);
    return ["task" + index, index === 0 ? async () => 0 :
      [previous, async (results: Record<string, number>) => results[previous] + 1]];
  }));
  return auto(tasks);
};`,
    controls: `export const controls = () => auto({
  top: async () => 5,
  left: ["top", async ({ top }) => top - 1],
  right: ["top", async ({ top }) => top + 1],
  sum: ["left", "right", async ({ left, right }) => left + right]
});`,
    probes: [
      ["const task = tasks[key]", "const task = tallyWork(tasks[key])"],
      [
        "dependents.get(dependencyName).add(key)",
        "tallyWork(dependents.get(dependencyName).add(key))",
      ],
      [".forEach(dependent => {", ".forEach(dependent => { tallyWork(0); "],
    ],
    action: "HandleTask",
    setup: ["size + 1", "size"],
    step: ["n + 2", "1"],
    original: "(n + 1) * (n + 1) + n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [29, 8],
      [41, 10],
      [55, 12],
      [71, 14],
      [89, 16],
      [109, 18],
      [131, 20],
      [181, 24],
      [305, 32],
      [649, 48],
      [1121, 64],
      [2449, 96],
      [4289, 128],
    ],
    fix: "Record outgoing edges while reading the dependencies. Use one set per prerequisite so repeated names have the same effect as the original membership test. Walk only that set when its prerequisite is ready.",
    patch: `diff --git a/lib/auto.js b/lib/auto.js
--- a/lib/auto.js
+++ b/lib/auto.js
@@ -176,6 +176,7 @@ export default function auto(tasks, concurrency, callback) {
     var readyToCheck = []; // tasks that have been identified as reachable
     // without the possibility of returning to an ancestor task
     var uncheckedDependencies = {};
+    const dependents = new Map();
\x20
     Object.keys(tasks).forEach(key => {
         var task = tasks[key]
@@ -202,6 +203,8 @@ export default function auto(tasks, concurrency, callback) {
                     dependencyName + '\` in ' +
                     dependencies.join(', '));
             }
+            if (!dependents.has(dependencyName)) dependents.set(dependencyName, new Set());
+            dependents.get(dependencyName).add(key);
             addListener(dependencyName, () => {
                 remainingDependencies--;
                 if (remainingDependencies === 0) {
@@ -292,7 +295,7 @@ export default function auto(tasks, concurrency, callback) {
         while (readyToCheck.length) {
             currentTask = readyToCheck.pop();
             counter++;
-            getDependents(currentTask).forEach(dependent => {
+            (dependents.get(currentTask) || []).forEach(dependent => {
                 if (--uncheckedDependencies[dependent] === 0) {
                     readyToCheck.push(dependent);
                 }
@@ -306,16 +309,5 @@ export default function auto(tasks, concurrency, callback) {
         }
     }
\x20
-    function getDependents(taskName) {
-        var result = [];
-        Object.keys(tasks).forEach(key => {
-            const task = tasks[key]
-            if (Array.isArray(task) && task.indexOf(taskName) >= 0) {
-                result.push(key);
-            }
-        });
-        return result;
-    }
-
     return callback[PROMISE_SYMBOL]
 }
`,
  },
  {
    kind: "performance",
    name: "async",
    project: "Async",
    slug: "async-heap-miss",
    file: "lib/internal/Heap.js",
    line: 91,
    title: "Async restores heap order even when no task was removed",
    summary:
      "`priorityQueue.remove` tests every job, then calls the heap repair routine on every parent. When no task matches, the heap still contains the same jobs in the same positions.",
    workload:
      "Cancel `n` jobs that have already left a queue with `2n` entries. Count calls to `percDown`, one per parent for each missing job. Both versions still evaluate the predicate on every job.",
    calculation:
      "A heap of `2n` tasks has `n` parents. Rebuilding it after each of `n` misses visits `n²` parents. If every task stays put, the patch skips all those calls.",
    unit: "heap repair calls",
    example: `import priorityQueue from "./package/lib/priorityQueue.js";

export const run = (n: number) => {
  const queue = priorityQueue(async (value: number) => value, 1);
  queue.pause();
  for (let index = 0; index < 2 * n; index++) {
    queue.push(index, index % 4, () => {});
  }
  for (let id = 1; id <= n; id++) queue.remove(job => job.data === -id);
  const waiting = Array.from(queue);
  queue.kill();
  return waiting;
};`,
    controls: `export const controls = () => {
  const queue = priorityQueue(async (value: number) => value, 1);
  queue.pause();
  [2, 1, 3, 1].forEach((priority, index) => queue.push(index, priority, () => {}));
  queue.remove(job => job.data % 2 === 0);
  const waiting = Array.from(queue);
  queue.kill();
  return waiting;
};`,
    probes: [["    percDown(index) {", "    percDown(index) { tallyWork(0); "]],
    action: "CancelJob",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Skip the self-assignment while the read and write positions agree. If every job survives, return before rebuilding the heap. This assumes the predicate only tests jobs and leaves their priorities unchanged.",
    patch: `diff --git a/lib/internal/Heap.js b/lib/internal/Heap.js
--- a/lib/internal/Heap.js
+++ b/lib/internal/Heap.js
@@ -81,11 +81,12 @@ export default class Heap {
         let j = 0;
         for (let i = 0; i < this.heap.length; i++) {
             if (!testFn(this.heap[i])) {
-                this.heap[j] = this.heap[i];
+                if (j !== i) this.heap[j] = this.heap[i];
                 j++;
             }
         }
\x20
+        if (j === this.heap.length) return this;
         this.heap.splice(j);
\x20
         for (let i = parent(this.heap.length-1); i >= 0; i--) {
`,
  },
  {
    kind: "performance",
    name: "big.js",
    project: "big.js",
    slug: "big-js-cancellation",
    file: "big.mjs",
    line: 583,
    title: "big.js removes leading zeros one digit at a time",
    summary:
      "Subtracting nearly equal numbers leaves leading zeros in the coefficient. `minus` shifts one off and moves every remaining digit forward, then repeats that for the next zero.",
    workload:
      "Subtract two integers of `n + 1` digits each with the same first `n` digits. They differ by one. Count digit slots written while removing the leading zeros, using JavaScript's indexed array semantics.",
    calculation:
      "The first shift writes `n` digits. The last writes one. Adding those counts gives `n(n + 1)/2`. A single slice writes the surviving digit once.",
    unit: "coefficient slots written",
    example: `import Big from "./package/big.mjs";

export const run = (n: number) => {
  const prefix = "1".repeat(n);
  return new Big(prefix + "4").minus(prefix + "3").toString();
};`,
    controls: `export const controls = () => [["1", "1"], ["2.17", "2.2"], ["12.5", "0.74"], ["-1.011", "-1.012"]]
  .map(([left, right]) => new Big(left).minus(right).valueOf());`,
    probes: [
      [
        "  for (; xc[0] === 0;) {",
        '  xc = new Proxy(xc, {\n    set(target, key, value, receiver) {\n      if (key !== "length") tallyWork(0);\n      return Reflect.set(target, key, value, receiver);\n    }\n  });\n  for (; xc[0] === 0;) {',
      ],
      ["xc.slice(i)", "tallyItems(xc.slice(i))"],
    ],
    action: "DropZero",
    setup: ["0", "0"],
    step: ["n - i + 1", "IF i = n THEN 1 ELSE 0"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "1",
    minimum: 2,
    samples: [
      [10, 1],
      [15, 1],
      [21, 1],
      [28, 1],
      [36, 1],
      [45, 1],
      [55, 1],
      [78, 1],
      [136, 1],
      [300, 1],
      [528, 1],
      [1176, 1],
      [2080, 1],
    ],
    fix: "Find the first nonzero digit, adjust the exponent by that position and slice once. Leave the existing zero-result handling in place. The model counts logical writes, which an engine may implement in bulk.",
    patch: `diff --git a/big.mjs b/big.mjs
--- a/big.mjs
+++ b/big.mjs
@@ -579,9 +579,10 @@ P.minus = P.sub = function (y) {
   for (; xc[--b] === 0;) xc.pop();
\x20
   // Remove leading zeros and adjust exponent accordingly.
-  for (; xc[0] === 0;) {
-    xc.shift();
-    --ye;
+  for (i = 0; xc[i] === 0;) ++i;
+  if (i) {
+    xc = xc.slice(i);
+    ye -= i;
   }
\x20
   if (!xc[0]) {
`,
  },
  {
    kind: "performance",
    name: "big.js",
    project: "big.js",
    slug: "big-js-scale-digits",
    file: "big.mjs",
    line: 884,
    title: "big.js multiplies every digit to move the decimal point",
    summary:
      "Multiplication by a power of ten changes only the sign and exponent of a nonzero decimal. `times` still allocates a product array and multiplies every digit by one.",
    workload: "Scale a number with `n` digits by a thousand. Count single-digit products.",
    calculation:
      "The coefficient of 1,000 is `[1]` with exponent 3. The nested loops multiply that 1 by all `n` digits. Changing the exponent needs no digit products.",
    unit: "digit multiplications",
    example: `import Big from "./package/big.mjs";

export const run = (n: number) => new Big("1".repeat(n)).times("1000").toString();`,
    controls: `export const controls = () => [["-100", "2.3"], ["-0", "1e-4"], ["0.001", "-1"], ["2.01", "4.1"]]
  .map(([left, right]) => new Big(left).times(right).valueOf());`,
    probes: [["yc[i] * xc[j - i - 1]", "tallyWork(yc[i] * xc[j - i - 1])"]],
    action: "ScaleDigit",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "After handling zeros and combining the signs and exponents, recognize a coefficient of one on either operand. Reuse the private right operand or copy the left coefficient so the result stays independent.",
    patch: `diff --git a/big.mjs b/big.mjs
--- a/big.mjs
+++ b/big.mjs
@@ -857,6 +857,11 @@ P.times = P.mul = function (y) {
\x20
   // Initialise exponent of result as x.e + y.e.
   y.e = i + j;
+  if (a === 1 && xc[0] === 1) return y;
+  if (b === 1 && yc[0] === 1) {
+    y.c = xc.slice();
+    return y;
+  }
\x20
   // If array xc has fewer digits than yc, swap xc and yc, and lengths.
   if (a < b) {
`,
  },
  {
    kind: "performance",
    name: "chart.js",
    project: "Chart.js",
    slug: "chart-js-empty-viewport",
    file: "src/helpers/helpers.collection.ts",
    line: 109,
    title: "Chart.js walks every timestamp when the visible range misses the data",
    summary:
      "`_filterBetween` advances the start index one item at a time. If a chart pans past the last timestamp, the whole sorted list is scanned to return an empty result.",
    workload:
      "Pan through `n` viewports beyond the last of `n` sorted timestamps. Count the comparisons of data values with the visible limits.",
    calculation:
      "The first visible timestamp lies past the data. Each pan costs `n` comparisons in the forward walk and one endpoint check in the patch. Across `n` pans the counts are `n²` and `n`.",
    unit: "timestamp comparisons",
    example: `import { _filterBetween } from "./package/src/helpers/helpers.collection.ts";

export const run = (n: number) => {
  const timestamps = Array.from({ length: n }, (_, index) => index * 1000);
  return Array.from({ length: n }, (_, offset) =>
    _filterBetween(timestamps, (n + offset) * 1000, (n + offset + 60) * 1000)
  );
};`,
    controls: `export const controls = () => {
  const values = [1, 2, 2, 3, 4];
  return [_filterBetween(values, 0, 5) === values, _filterBetween(values, 2, 2),
    _filterBetween(values, -4, -1), _filterBetween([], 1, 2), _filterBetween(values, 2, 3)];
};`,
    probes: [
      ["values[start] < min", "tallyWork(values[start] < min)"],
      ["values[end - 1] > max", "tallyWork(values[end - 1] > max)"],
      ["values[end - 1] < min", "tallyWork(values[end - 1] < min)"],
      ["values[0] > max", "tallyWork(values[0] > max)"],
    ],
    action: "PanChart",
    setup: ["0", "0"],
    step: ["n", "1"],
    original: "n * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [16, 4],
      [25, 5],
      [36, 6],
      [49, 7],
      [64, 8],
      [81, 9],
      [100, 10],
      [144, 12],
      [256, 16],
      [576, 24],
      [1024, 32],
      [2304, 48],
      [4096, 64],
    ],
    fix: "Check the two endpoints for a disjoint range before trimming the edges. Keep inclusive bounds, duplicates and the original array when the whole range is visible. An overlapping range pays up to two extra comparisons.",
    patch: `diff --git a/src/helpers/helpers.collection.ts b/src/helpers/helpers.collection.ts
--- a/src/helpers/helpers.collection.ts
+++ b/src/helpers/helpers.collection.ts
@@ -105,6 +105,9 @@ export function _rlookupByKey(
 export function _filterBetween(values: number[], min: number, max: number) {
   let start = 0;
   let end = values.length;
+  if (end && (values[end - 1] < min || values[0] > max)) {
+    return [];
+  }
\x20
   while (start < end && values[start] < min) {
     start++;
`,
  },
  {
    kind: "performance",
    name: "chroma-js",
    project: "Chroma.js",
    slug: "chroma-js-equal-limits",
    file: "src/utils/analyze.js",
    line: 39,
    title: "Chroma.js sorts every sample for equal color intervals",
    summary:
      "`limits` sorts the observations before it decides how to draw class boundaries. Equal intervals use the smallest and largest values, which `analyze` has already found.",
    workload:
      "Split `n` observations into four equal intervals. Count values passed to the sort. Their original order has no effect on the interval boundaries.",
    calculation:
      "The four bins depend on the minimum and maximum. Both are available after the scan. The extra sort receives all `n` values in the original and none in the patch.",
    unit: "values sent to sort",
    example: `import chroma from "./package/index.js";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => (index * 37) % n);
  return chroma.limits(values, "equal", 4);
};`,
    controls: `export const controls = () => {
  const values = [7, 1, 12, 3, 4, 10, 2, 6];
  const data = chroma.analyze(values);
  return [chroma.limits(values, "q", 3), chroma.limits(values, "k", 2),
    chroma.limits(values, "log", 3), chroma.limits(data, "equal", 2), data.values];
};`,
    probes: [
      ["data.values.sort((a, b) => a - b)", "tallyItems(data.values.sort((a, b) => a - b))"],
      [
        "        values.sort((a, b) => a - b);",
        "        tallyItems(values.sort((a, b) => a - b));",
      ],
    ],
    action: "SendValueToSort",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Sort a private sample only for quantiles and clustering. Keep sorting when a caller supplies an existing analysis object, since callers can observe the order of its values.",
    patch: `diff --git a/src/utils/analyze.js b/src/utils/analyze.js
--- a/src/utils/analyze.js
+++ b/src/utils/analyze.js
@@ -32,11 +32,12 @@ export function analyze(data, key = null) {
 }
\x20
 export function limits(data, mode = 'equal', num = 7) {
-    if (type(data) == 'array') {
-        data = analyze(data);
+    const ownsValues = type(data) == 'array';
+    if (ownsValues) data = analyze(data);
+    const { min, max, values } = data;
+    if (!ownsValues || (num !== 1 && (mode[0] === 'q' || mode[0] === 'k'))) {
+        values.sort((a, b) => a - b);
     }
-    const { min, max } = data;
-    const values = data.values.sort((a, b) => a - b);
\x20
     if (num === 1) {
         return [min, max];
`,
  },
  {
    kind: "performance",
    name: "chroma-js",
    project: "Chroma.js",
    slug: "chroma-js-lab-weights",
    file: "src/generator/bezier.js",
    line: 70,
    title: "Chroma.js recalculates Bézier weights for each color channel",
    summary:
      "The lightness and two color channels of a Lab gradient use the same weight for a given control point. The interpolation loop raises two numbers to powers again for each channel.",
    workload:
      "Sample `n` positions along a five-color curve. Count exponentiations in the weighted sum.",
    calculation:
      "Each sample requires `5 × 2 × 3 = 30` powers when each channel computes its own weights. Sharing the five weights reduces this to ten powers per sample.",
    unit: "exponentiations",
    example: `import chroma from "./package/index.js";

export const run = (n: number) => {
  const ramp = chroma.bezier(["red", "green", "blue", "white", "orange"]);
  return Array.from({ length: n }, (_, index) => ramp(index / n).rgba(false));
};`,
    controls: `export const controls = () => [2, 3, 4, 5, 6].map(count => {
  const ramp = chroma.bezier(["red", "green", "blue", "white", "black", "orange"].slice(0, count));
  return [0, 0.1, 0.5, 0.94, 1].map(t => ramp(t).rgba(false));
});`,
    probes: [
      ["u ** (n - j)", "tallyWork(u ** (n - j))"],
      ["t ** j", "tallyWork(t ** j)"],
    ],
    action: "BlendSample",
    setup: ["0", "0"],
    step: ["5 * 2 * 3", "5 * 2"],
    original: "30 * n",
    proposed: "10 * n",
    minimum: 2,
    samples: [
      [120, 40],
      [150, 50],
      [180, 60],
      [210, 70],
      [240, 80],
      [270, 90],
      [300, 100],
      [360, 120],
      [480, 160],
      [720, 240],
      [960, 320],
      [1440, 480],
      [1920, 640],
    ],
    fix: "Compute a weight once per control point and add its contribution to all three channels. Each channel still accumulates contributions from left to right.",
    patch: `diff --git a/src/generator/bezier.js b/src/generator/bezier.js
--- a/src/generator/bezier.js
+++ b/src/generator/bezier.js
@@ -64,13 +64,13 @@ const bezier = function (colors) {
         row = binom_row(n);
         I = function (t) {
             const u = 1 - t;
-            const lab = [0, 1, 2].map((i) =>
-                labs.reduce(
-                    (sum, el, j) =>
-                        sum + row[j] * u ** (n - j) * t ** j * el[i],
-                    0
-                )
-            );
+            const lab = [0, 0, 0];
+            for (let j = 0; j < labs.length; j++) {
+                const weight = row[j] * u ** (n - j) * t ** j;
+                for (let channel = 0; channel < 3; channel++) {
+                    lab[channel] += weight * labs[j][channel];
+                }
+            }
             return new Color(lab, 'lab');
         };
     } else {
`,
  },
  {
    kind: "performance",
    name: "chroma-js",
    project: "Chroma.js",
    slug: "chroma-js-oklab-columns",
    file: "src/utils/multiply-matrices.js",
    line: 12,
    title: "Chroma.js wraps each component of a color vector in an array",
    summary:
      "Each RGB to Oklab conversion multiplies two matrices by three-element vectors. The general matrix helper converts a vector to a column of one-element rows, then transposes it back before computing the products.",
    workload:
      "Convert `n` RGB colors to Oklab. Count the one-element rows used to represent the right operand.",
    calculation:
      "Two matrix products each wrap three numbers in separate arrays. That makes `6n` temporary rows. Indexing the three components directly avoids those rows.",
    unit: "temporary one-element rows",
    example: `import chroma from "./package/index.js";

export const run = (n: number) => Array.from({ length: n }, (_, index) =>
  chroma.rgb(index % 256, 105, 174).oklab()
);`,
    controls: `export const controls = () => ["black", "white", "#80f", "#0c0"]
  .map(hex => chroma.oklab(...chroma(hex).oklab()).rgba(false));`,
    probes: [["B.map((x) => [x])", "B.map((x) => tallyWork([x]))"]],
    action: "ConvertColor",
    setup: ["0", "0"],
    step: ["2 * 3", "0"],
    original: "6 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [24, 0],
      [30, 0],
      [36, 0],
      [42, 0],
      [48, 0],
      [54, 0],
      [60, 0],
      [72, 0],
      [96, 0],
      [144, 0],
      [192, 0],
      [288, 0],
      [384, 0],
    ],
    fix: "Handle a matrix times a vector directly when the result has multiple rows. Accumulate in the same order and preserve the original fallback for other operand shapes.",
    patch: `diff --git a/src/utils/multiply-matrices.js b/src/utils/multiply-matrices.js
--- a/src/utils/multiply-matrices.js
+++ b/src/utils/multiply-matrices.js
@@ -1,6 +1,9 @@
 // from https://www.w3.org/TR/css-color-4/multiply-matrices.js
 export default function multiplyMatrices(A, B) {
     let m = A.length;
+    if (m > 1 && Array.isArray(A[0]) && B.length && !Array.isArray(B[0])) {
+        return A.map((row) => row.reduce((sum, c, i) => sum + c * (B[i] || 0), 0));
+    }
\x20
     if (!Array.isArray(A[0])) {
         // A is vector, convert to [[a, b, c, ...]]
`,
  },
  {
    kind: "performance",
    name: "chroma-js",
    project: "Chroma.js",
    slug: "chroma-js-pascal-rows",
    file: "src/generator/bezier.js",
    line: 14,
    title: "Chroma.js allocates every row of Pascal's triangle for one gradient",
    summary:
      "`bezier` needs the binomial coefficients for the degree of the curve. Its setup allocates a fresh array for each intermediate row. Only the last row survives.",
    workload:
      "Construct a gradient with `n + 4` colors. Its degree is `n + 3`. Count arrays allocated to build the coefficient row, from the first pair of ones to the final row.",
    calculation:
      "The first array represents degree one. Reaching degree `n + 3` takes `n + 2` more arrays. Updating a single row keeps the number of allocations constant. The additions still grow quadratically.",
    unit: "coefficient arrays",
    example: `import chroma from "./package/index.js";

export const run = (n: number) => {
  const colors = Array.from({ length: n + 4 }, (_, index) =>
    chroma.rgb(index % 256, 80, 240 - index % 128)
  );
  const ramp = chroma.bezier(colors);
  return ramp(0.4).rgba(false);
};`,
    controls: `export const controls = () => [2, 3, 4, 5, 6].map(count => {
  const ramp = chroma.bezier(["red", "green", "blue", "white", "black", "orange"].slice(0, count));
  return [0, 0.1, 0.5, 0.94, 1].map(t => ramp(t).rgba(false));
});`,
    probes: [
      ["[1, 1]", "tallyWork([1, 1])"],
      ["let newrow = [1]", "let newrow = tallyWork([1])"],
      ["new Array(n + 1).fill(0)", "tallyWork(new Array(n + 1).fill(0))"],
    ],
    action: "RaiseDegree",
    setup: ["3", "1"],
    step: ["1", "0"],
    original: "n + 3",
    proposed: "1",
    minimum: 2,
    samples: [
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [11, 1],
      [12, 1],
      [13, 1],
      [15, 1],
      [19, 1],
      [27, 1],
      [35, 1],
      [51, 1],
      [67, 1],
    ],
    fix: "Allocate the final row once. Add neighboring coefficients from right to left so neither input has been overwritten. This keeps the original addition order and avoids a new array for each degree.",
    patch: `diff --git a/src/generator/bezier.js b/src/generator/bezier.js
--- a/src/generator/bezier.js
+++ b/src/generator/bezier.js
@@ -9,13 +9,12 @@ import scale from './scale.js';
\x20
 // nth row of the pascal triangle
 const binom_row = function (n) {
-    let row = [1, 1];
-    for (let i = 1; i < n; i++) {
-        let newrow = [1];
-        for (let j = 1; j <= row.length; j++) {
-            newrow[j] = (row[j] || 0) + row[j - 1];
+    const row = new Array(n + 1).fill(0);
+    row[0] = 1;
+    for (let i = 1; i <= n; i++) {
+        for (let j = i; j > 0; j--) {
+            row[j] += row[j - 1];
         }
-        row = newrow;
     }
     return row;
 };
`,
  },
  {
    kind: "performance",
    name: "chroma-js",
    project: "Chroma.js",
    slug: "chroma-js-unit-weights",
    file: "src/generator/average.js",
    line: 12,
    title: "Chroma.js normalizes a list of ones",
    summary:
      "When an average has no weights, Chroma.js creates a list of ones. It sums that list and multiplies each entry by the number of colors divided by that sum. The multiplier is always one.",
    workload:
      "Average `n` colors with the default weights. Count each addition in the reduction and each multiplication during normalization. Leave the color conversion and blending out of the count.",
    calculation:
      "The reduction adds `n` ones with `n − 1` additions. The normalization then multiplies `n` ones by one. Both passes can disappear when the caller leaves the weights out.",
    unit: "weight arithmetic operations",
    example: `import chroma from "./package/index.js";

export const run = (n: number) => {
  const colors = Array.from({ length: n }, (_, index) => chroma.rgb(index % 256, 20, 30));
  return chroma.average(colors).rgba(false);
};`,
    controls: `export const controls = () => [
  chroma.average(["red", "blue"], "rgb").rgba(false),
  chroma.average(["red", "blue"], "lrgb", [3, 2]).rgba(false),
  chroma.average(["black"], "lab").rgba(false)
];`,
    probes: [
      ["a + b", "tallyWork(a + b)"],
      ["weights[i] *= k", "tallyWork(weights[i] *= k)"],
    ],
    action: "NormalizeWeight",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN 1 ELSE 2", "0"],
    original: "2 * n - 1",
    proposed: "0",
    minimum: 2,
    samples: [
      [7, 0],
      [9, 0],
      [11, 0],
      [13, 0],
      [15, 0],
      [17, 0],
      [19, 0],
      [23, 0],
      [31, 0],
      [47, 0],
      [63, 0],
      [95, 0],
      [127, 0],
    ],
    fix: "Fill the default array with ones and use it directly for a nonempty average. Leave the normalization of explicit weights and the empty-input behavior intact.",
    patch: `diff --git a/src/generator/average.js b/src/generator/average.js
--- a/src/generator/average.js
+++ b/src/generator/average.js
@@ -5,16 +5,17 @@ const { pow, sqrt, PI, cos, sin, atan2 } = Math;
\x20
 export default (colors, mode = 'lrgb', weights = null) => {
     const l = colors.length;
-    if (!weights) weights = Array.from(new Array(l)).map(() => 1);
-    // normalize weights
-    const k =
-        l /
-        weights.reduce(function (a, b) {
+    if (!weights && l) {
+        weights = new Array(l).fill(1);
+    } else {
+        if (!weights) weights = [];
+        const k = l / weights.reduce(function (a, b) {
             return a + b;
         });
-    weights.forEach((w, i) => {
-        weights[i] *= k;
-    });
+        weights.forEach((w, i) => {
+            weights[i] *= k;
+        });
+    }
     // convert colors to Color objects
     colors = colors.map((c) => new Color(c));
     if (mode === 'lrgb') {
`,
  },
  {
    kind: "performance",
    name: "d3-array",
    project: "d3-array",
    slug: "d3-array-cross-tuples",
    file: "src/cross.js",
    line: 26,
    title: "D3 retains every pair before reducing a Cartesian product",
    summary:
      "With a reducer, `cross` builds the entire list of tuples and maps it to a second result array. All tuples remain live when reduction begins.",
    workload:
      "Combine two axes of length `n` into numeric cell IDs. Count entries written to the intermediate product and the mapped output.",
    calculation:
      "There are `n²` cells. The original stores one tuple per cell and then one ID per cell. Writing the IDs directly saves `n²` entries. Both versions still construct the tuples.",
    unit: "product array entries",
    example: `import cross from "./package/src/cross.js";

export const run = (n: number) => {
  const axis = Array.from({ length: n }, (_, index) => index);
  return cross(axis, axis, (row, column) => row * n + column);
};`,
    controls: `export const controls = () => [cross([1], [2, 3]), cross([], [2]), cross([1, 2], [3], [5], (a, b, c) => a + b + c)];`,
    probes: [
      [
        "product.push(index.map((j, i) => values[i][j]))",
        "tallyWork(product.push(index.map((j, i) => values[i][j])))",
      ],
      ["product.map(reduce)", "tallyItems(product.map(reduce))"],
      [
        "product.push(reduce ? reduce(tuple) : tuple)",
        "tallyWork(product.push(reduce ? reduce(tuple) : tuple))",
      ],
    ],
    action: "WriteGridRow",
    setup: ["0", "0"],
    step: ["2 * n", "n"],
    original: "2 * n * n",
    proposed: "n * n",
    minimum: 2,
    samples: [
      [32, 16],
      [50, 25],
      [72, 36],
      [98, 49],
      [128, 64],
      [162, 81],
      [200, 100],
      [288, 144],
      [512, 256],
      [1152, 576],
      [2048, 1024],
      [4608, 2304],
      [8192, 4096],
    ],
    fix: "Call the reducer while constructing each tuple and store its result directly. This changes when the reducer runs and assumes it does not modify the source collections.",
    patch: `diff --git a/src/cross.js b/src/cross.js
--- a/src/cross.js
+++ b/src/cross.js
@@ -23,10 +23,11 @@ export default function cross(...values) {
   const product = [];
   if (j < 0 || lengths.some(empty)) return product;
   while (true) {
-    product.push(index.map((j, i) => values[i][j]));
+    const tuple = index.map((j, i) => values[i][j]);
+    product.push(reduce ? reduce(tuple) : tuple);
     let i = j;
     while (++index[i] === lengths[i]) {
-      if (i === 0) return reduce ? product.map(reduce) : product;
+      if (i === 0) return product;
       index[i--] = 0;
     }
   }
`,
  },
  {
    kind: "performance",
    name: "d3-array",
    project: "d3-array",
    slug: "d3-array-endpoint-buffer",
    file: "src/quantile.js",
    line: 11,
    title: "D3 buffers every number to compute the minimum quantile",
    summary:
      "At probability zero, `quantile` needs only the minimum. It first materializes all numeric values in a `Float64Array` and scans them again.",
    workload:
      "Compute the zeroth percentile of `n` measurements. Count numeric slots in the selection buffer.",
    calculation:
      "Selection reserves one numeric slot per accepted measurement. The minimum needs only a running value. It still reads the same `n` measurements.",
    unit: "selection buffer slots",
    example: `import quantile from "./package/src/quantile.js";

export const run = (n: number) => quantile(Array.from({ length: n }, (_, index) => index), 0);`,
    controls: `export const controls = () => [0, 1, 0.25, 0.5].map(level => [quantile([NaN, 4, null, 2, -1], level), quantile([], level), quantile([{ x: 3 }], level, item => item.x)]);`,
    probes: [
      [
        "Float64Array.from(numbers(values, valueof))",
        "tallyItems(Float64Array.from(numbers(values, valueof)))",
      ],
    ],
    action: "ReadValue",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Send numeric endpoint probabilities to the existing minimum and maximum functions. Retain numeric conversion and filtering through `numbers`. Interior quantiles still use quickselect.",
    patch: `diff --git a/src/quantile.js b/src/quantile.js
--- a/src/quantile.js
+++ b/src/quantile.js
@@ -8,6 +8,10 @@ import {ascendingDefined} from "./sort.js";
 import greatest from "./greatest.js";
\x20
 export default function quantile(values, p, valueof) {
+  if (typeof p === "number") {
+    if (p <= 0) return min(numbers(values, valueof));
+    if (p >= 1) return max(numbers(values, valueof));
+  }
   values = Float64Array.from(numbers(values, valueof));
   if (!(n = values.length) || isNaN(p = +p)) return;
   if (p <= 0 || n < 2) return min(values);
`,
  },
  {
    kind: "performance",
    name: "d3-array",
    project: "d3-array",
    slug: "d3-array-finished-iterator",
    file: "src/disjoint.js",
    line: 8,
    title: "D3 keeps advancing an exhausted iterator in disjoint",
    summary:
      "`disjoint` saves the second collection's values in a set. After reaching the end of its iterator, it still asks the iterator for another value on every later miss.",
    workload:
      "Compare `n` nonnegative IDs with a generator yielding only `-1`. Count calls to the second iterator. One call yields the ID and the next reports completion.",
    calculation:
      "The first comparison calls `next` twice. Each of the `n − 1` remaining comparisons calls it once more in the original. The patch stops at two calls.",
    unit: "iterator advances",
    example: `import disjoint from "./package/src/disjoint.js";

export const run = (n: number) => {
  function* other() { yield -1; }
  return disjoint(Array.from({ length: n }, (_, index) => index), other());
};`,
    controls: `export const controls = () => [disjoint([1, 2, 3], [3]), disjoint([], [1]), disjoint([1], []), disjoint([4], [1, 4, 2])];`,
    probes: [["iterator.next()", "tallyWork(iterator.next())"]],
    action: "CompareId",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN 2 ELSE 1", "IF i = 1 THEN 2 ELSE 0"],
    original: "n + 1",
    proposed: "2",
    minimum: 2,
    samples: [
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 2],
      [9, 2],
      [10, 2],
      [11, 2],
      [13, 2],
      [17, 2],
      [25, 2],
      [33, 2],
      [49, 2],
      [65, 2],
    ],
    fix: "Remember when the iterator reports completion. Continue testing membership in the set without asking the finished iterator for more values. This assumes a completed iterator stays done.",
    patch: `diff --git a/src/disjoint.js b/src/disjoint.js
--- a/src/disjoint.js
+++ b/src/disjoint.js
@@ -2,11 +2,16 @@ import {InternSet} from "internmap";
\x20
 export default function disjoint(values, other) {
   const iterator = other[Symbol.iterator](), set = new InternSet();
+  let exhausted = false;
   for (const v of values) {
     if (set.has(v)) return false;
+    if (exhausted) continue;
     let value, done;
     while (({value, done} = iterator.next())) {
-      if (done) break;
+      if (done) {
+        exhausted = true;
+        break;
+      }
       if (Object.is(v, value)) return false;
       set.add(value);
     }
`,
  },
  {
    kind: "performance",
    name: "d3-hierarchy",
    project: "d3-hierarchy",
    slug: "d3-hierarchy-height-walk",
    file: "src/hierarchy/index.js",
    line: 42,
    title: "D3 updates every ancestor when it computes tree height",
    summary:
      "`hierarchy` starts a walk toward the root for each node. In a tree with one child per node, each new level overwrites every height above it.",
    workload: "Build a chain of `n` nodes. Count height assignments after node construction.",
    calculation:
      "The walks have lengths 1 through `n`, for `n(n + 1)/2` assignments. In the reverse traversal each of the `n − 1` edges contributes one final height.",
    unit: "height assignments",
    example: `import hierarchy from "./package/src/hierarchy/index.js";

export const run = (n: number) => {
  const root = hierarchy(0, depth => depth + 1 < n ? [depth + 1] : null);
  return root.descendants().map(node => node.height);
};`,
    controls: `export const controls = () => hierarchy({ children: [{}, { children: [{}, { children: [{}] }] }, {}] }).descendants().map(node => [node.depth, node.height]);`,
    probes: [
      ["node.height = height", "tallyWork(node.height = height)"],
      ["node.parent.height = node.height + 1", "tallyWork(node.parent.height = node.height + 1)"],
    ],
    action: "VisitNode",
    setup: ["0", "0"],
    step: ["i", "IF i = n THEN 0 ELSE 1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n - 1",
    minimum: 2,
    samples: [
      [10, 3],
      [15, 4],
      [21, 5],
      [28, 6],
      [36, 7],
      [45, 8],
      [55, 9],
      [78, 11],
      [136, 15],
      [300, 23],
      [528, 31],
      [1176, 47],
      [2080, 63],
    ],
    fix: "Visit children before parents. Each node contributes its final height to its parent once. Leaves keep the zero assigned by the constructor.",
    patch: `diff --git a/src/hierarchy/index.js b/src/hierarchy/index.js
--- a/src/hierarchy/index.js
+++ b/src/hierarchy/index.js
@@ -39,7 +39,11 @@ export default function hierarchy(data, children) {
     }
   }
\x20
-  return root.eachBefore(computeHeight);
+  return root.eachAfter(function(node) {
+    if (node.parent && node.parent.height <= node.height) {
+      node.parent.height = node.height + 1;
+    }
+  });
 }
\x20
 function node_copy() {
`,
  },
  {
    kind: "performance",
    name: "d3-hierarchy",
    project: "d3-hierarchy",
    slug: "d3-hierarchy-path-insert",
    file: "src/hierarchy/path.js",
    line: 11,
    title: "D3 inserts every node at the same position in a tree path",
    summary:
      "`node.path` walks up from the destination and repeatedly inserts the next parent in front of the nodes already collected. Each insertion shifts the earlier nodes.",
    workload:
      "Find the path from the root to a leaf `n` edges below it. Count writes to numeric positions in the result after the first node.",
    calculation:
      "Insertion number `k` writes one node and moves `k − 1` others. This gives `n(n + 1)/2` writes. Filling backward writes each of the `n` positions once.",
    unit: "path entries written",
    example: `import hierarchy from "./package/src/hierarchy/index.js";

export const run = (n: number) => {
  const root = hierarchy(0, depth => depth < n ? [depth + 1] : null);
  return root.path(root.leaves()[0]).map(node => node.data);
};`,
    controls: `export const controls = () => {
  const root = hierarchy({ children: [{}, { children: [{}] }] });
  const leaves = root.leaves();
  return [leaves[0].path(leaves[1]), leaves[0].path(root), root.path(root)].map(path => path.map(node => node.depth));
};`,
    probes: [
      [
        "nodes = [start];",
        'nodes = new Proxy([start], {\n        set(target, key, value, receiver) {\n          if (key !== "length") tallyWork(0);\n          return Reflect.set(target, key, value, receiver);\n        }\n      });',
      ],
    ],
    action: "AddPathNode",
    setup: ["0", "0"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Use the depth difference to locate the end of the result. Fill the descending part backward as the walk follows parent links. Keep the common ancestor in place.",
    patch: `diff --git a/src/hierarchy/path.js b/src/hierarchy/path.js
--- a/src/hierarchy/path.js
+++ b/src/hierarchy/path.js
@@ -6,9 +6,10 @@ export default function(end) {
     start = start.parent;
     nodes.push(start);
   }
-  var k = nodes.length;
+  var k = nodes.length + end.depth - (ancestor ? ancestor.depth : -1);
+  nodes.length = k;
   while (end !== ancestor) {
-    nodes.splice(k, 0, end);
+    nodes[--k] = end;
     end = end.parent;
   }
   return nodes;
`,
  },
  {
    kind: "performance",
    name: "d3-shape",
    project: "d3-shape",
    slug: "d3-shape-wiggle-deltas",
    file: "src/offset/wiggle.js",
    line: 15,
    title: "D3 recomputes earlier layer changes in a streamgraph",
    summary:
      "For each new layer, the wiggle offset subtracts the same adjacent values for every layer below it. The change between two samples stays fixed throughout that column.",
    workload:
      "Stack `n` layers with two samples each. Count subtractions that compute a change between adjacent samples. The top layer needs the changes from all `n` layers.",
    calculation:
      "Layer `k` subtracts its own two samples and repeats the differences of the `k − 1` earlier layers. The patch computes one difference per layer. It still adds the preceding differences.",
    unit: "adjacent sample differences",
    example: `import wiggle from "./package/src/offset/wiggle.js";

export const run = (n: number) => {
  const order = Array.from({ length: n }, (_, index) => index);
  const layers = order.map(index => [[0, index + 1], [0, index + 3]]);
  wiggle(layers, order);
  return layers;
};`,
    controls: `export const controls = () => {
  const layers = [[[0, 1.1], [0, 2.7], [0, 0.8]], [[0, 0], [0, 1.5], [0, 2.6]]];
  wiggle(layers, [1, 0]);
  return layers;
};`,
    probes: [
      ["sij0 - sij1", "tallyWork(sij0 - sij1)"],
      ["skj0 - skj1", "tallyWork(skj0 - skj1)"],
    ],
    action: "StackLayer",
    setup: ["0", "0"],
    step: ["1 + (i - 1)", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Compute each change once and keep the current column's changes in a scratch array. Add them in the same order to preserve floating-point rounding. The number of additions remains quadratic.",
    patch: `diff --git a/src/offset/wiggle.js b/src/offset/wiggle.js
--- a/src/offset/wiggle.js
+++ b/src/offset/wiggle.js
@@ -2,17 +2,15 @@ import none from "./none.js";
\x20
 export default function(series, order) {
   if (!((n = series.length) > 0) || !((m = (s0 = series[order[0]]).length) > 0)) return;
+  var changes = new Array(n);
   for (var y = 0, j = 1, s0, m, n; j < m; ++j) {
     for (var i = 0, s1 = 0, s2 = 0; i < n; ++i) {
       var si = series[order[i]],
           sij0 = si[j][1] || 0,
           sij1 = si[j - 1][1] || 0,
-          s3 = (sij0 - sij1) / 2;
+          s3 = (changes[i] = sij0 - sij1) / 2;
       for (var k = 0; k < i; ++k) {
-        var sk = series[order[k]],
-            skj0 = sk[j][1] || 0,
-            skj1 = sk[j - 1][1] || 0;
-        s3 += skj0 - skj1;
+        s3 += changes[k];
       }
       s1 += sij0, s2 += s3 * sij0;
     }
`,
  },
  {
    kind: "performance",
    name: "date-fns",
    project: "date-fns",
    slug: "date-fns-closest-clones",
    file: "pkgs/core/src/closestIndexTo/index.ts",
    line: 48,
    title: "date-fns clones every date to read its timestamp",
    summary:
      "`closestIndexTo` calls `toDate` for every candidate. For an ordinary `Date`, that creates another object holding the same millisecond count. The search only reads the count.",
    workload:
      "Find the closest of `n` native dates to a target date. Count conversions of both the target and the candidates.",
    calculation:
      "The target accounts for one conversion in both runs. Reading the timestamp of each plain date removes the other `n` conversions. Custom date types still take the original path.",
    unit: "calls to `constructFrom`",
    example: `import { closestIndexTo } from "./package/pkgs/core/src/closestIndexTo/index.ts";

export const run = (n: number) => {
  const dates = Array.from({ length: n }, (_, index) => new Date(index));
  return closestIndexTo(new Date(n), dates);
};`,
    controls: `export const controls = () => [
  closestIndexTo(3, []),
  closestIndexTo(3, [new Date(2), new Date(4)]),
  closestIndexTo(3, [new Date(2), new Date(NaN)]),
  closestIndexTo(0, ["2025-01-01", 1, 11])
];`,
    probes: [
      ["): ResultDate {", "): ResultDate { tallyWork(0); ", "pkgs/core/src/constructFrom/index.ts"],
    ],
    action: "CheckDate",
    setup: ["1", "1"],
    step: ["1", "0"],
    original: "n + 1",
    proposed: "1",
    minimum: 2,
    samples: [
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [11, 1],
      [13, 1],
      [17, 1],
      [25, 1],
      [33, 1],
      [49, 1],
      [65, 1],
    ],
    fix: "Read native timestamps directly. Pass strings, numbers, subclasses and dates with a custom construction hook through `toDate` as before. Keep the invalid-date and tie checks.",
    patch: `diff --git a/pkgs/core/src/closestIndexTo/index.ts b/pkgs/core/src/closestIndexTo/index.ts
--- a/pkgs/core/src/closestIndexTo/index.ts
+++ b/pkgs/core/src/closestIndexTo/index.ts
@@ -1,3 +1,4 @@
+import { constructFromSymbol } from "../constants/index.ts";
 import { toDate } from "../toDate/index.ts";
 import type { DateArg } from "../types.ts";
\x20
@@ -45,15 +46,18 @@ export function closestIndexTo(
   let result: number | undefined;
   let minDistance: number;
   dates.forEach((date, index) => {
-    const date_ = toDate(date);
+    const date_ =
+      date instanceof Date && date.constructor === Date && !(constructFromSymbol in date)
+        ? Date.prototype.getTime.call(date)
+        : +toDate(date);
\x20
-    if (isNaN(+date_)) {
+    if (isNaN(date_)) {
       result = NaN;
       minDistance = NaN;
       return;
     }
\x20
-    const distance = Math.abs(timeToCompare - +date_);
+    const distance = Math.abs(timeToCompare - date_);
     if (result == null || distance < minDistance) {
       result = index;
       minDistance = distance;
`,
  },
  {
    kind: "performance",
    name: "date-fns",
    project: "date-fns",
    slug: "date-fns-minute-cursor",
    file: "pkgs/core/src/eachMinuteOfInterval/index.ts",
    line: 92,
    title: "date-fns copies a minute twice before it advances",
    summary:
      "`eachMinuteOfInterval` copies its cursor into the result, then passes it to `addMinutes`. That helper makes a second copy to leave its argument unchanged. The loop drops the old cursor immediately.",
    workload:
      "List `n` consecutive minutes. Count date conversions while setting up the interval, recording results and advancing the cursor.",
    calculation:
      "The two endpoints contribute a fixed cost of two. The original adds `2n` conversions. Mutating the private cursor leaves only the `n` conversions for the dates the function returns.",
    unit: "calls to `constructFrom`",
    example: `import { eachMinuteOfInterval } from "./package/pkgs/core/src/eachMinuteOfInterval/index.ts";

export const run = (n: number) => eachMinuteOfInterval({
  start: new Date(2025, 0, 1),
  end: new Date(2025, 0, 1, 0, n - 1)
}).map(Number);`,
    controls: `export const controls = () => {
  const start = new Date(2025, 2, 9, 1, 51, 17);
  const end = new Date(2025, 2, 9, 3, 12);
  return [
    eachMinuteOfInterval({ start: end, end: start }).map(Number),
    eachMinuteOfInterval({ start, end: start }).map(Number),
    eachMinuteOfInterval({ start: new Date(NaN), end }).map(Number),
    eachMinuteOfInterval({ start, end }, { step: -2 }).map(Number),
    eachMinuteOfInterval({ start, end }, { step: 3 }).map(Number),
    eachMinuteOfInterval({ start, end }, { step: 0 }).map(Number),
    +start, +end
  ];
};`,
    probes: [
      ["): ResultDate {", "): ResultDate { tallyWork(0); ", "pkgs/core/src/constructFrom/index.ts"],
    ],
    action: "NextMinute",
    setup: ["2", "2"],
    step: ["2", "1"],
    original: "2 * n + 2",
    proposed: "n + 2",
    minimum: 2,
    samples: [
      [10, 6],
      [12, 7],
      [14, 8],
      [16, 9],
      [18, 10],
      [20, 11],
      [22, 12],
      [26, 14],
      [34, 18],
      [50, 26],
      [66, 34],
      [98, 50],
      [130, 66],
    ],
    fix: "Advance the private cursor with `setTime` using the same millisecond offset as `addMinutes`. Copy the cursor before each step so that result dates still have distinct identities.",
    patch: `diff --git a/pkgs/core/src/eachMinuteOfInterval/index.ts b/pkgs/core/src/eachMinuteOfInterval/index.ts
--- a/pkgs/core/src/eachMinuteOfInterval/index.ts
+++ b/pkgs/core/src/eachMinuteOfInterval/index.ts
@@ -1,5 +1,5 @@
 import { normalizeInterval } from "../_lib/normalizeInterval/index.ts";
-import { addMinutes } from "../addMinutes/index.ts";
+import { millisecondsInMinute } from "../constants/index.ts";
 import { constructFrom } from "../constructFrom/index.ts";
 import type { ContextOptions, Interval, StepOptions } from "../types.ts";
\x20
@@ -76,7 +76,7 @@ export function eachMinuteOfInterval<
\x20
   let reversed = +start > +end;
   const endTime = reversed ? +start : +end;
-  let date = reversed ? end : start;
+  const date = reversed ? end : start;
\x20
   let step = options?.step ?? 1;
   if (!step) return [];
@@ -89,7 +89,7 @@ export function eachMinuteOfInterval<
\x20
   while (+date <= endTime) {
     dates.push(constructFrom(start, date));
-    date = addMinutes(date, step);
+    date.setTime(date.getTime() + step * millisecondsInMinute);
   }
\x20
   return reversed ? dates.reverse() : dates;
`,
  },
  {
    kind: "performance",
    name: "date-fns",
    project: "date-fns",
    slug: "date-fns-quarter-month-end",
    file: "pkgs/core/src/eachQuarterOfInterval/index.ts",
    line: 90,
    title: "date-fns checks for month overflow on the first of the month",
    summary:
      "`eachQuarterOfInterval` starts on the first day of a quarter. To advance, it uses `addQuarters`, which clones that date and constructs the last day of the target month to check for overflow.",
    workload:
      "Collect `n` quarter starts. Count setup conversions as well as dates created inside the loop.",
    calculation:
      "Each step constructs the output date, a copy for month arithmetic and a date for the last day of the month. The patch keeps the first of those three and all four setup conversions.",
    unit: "calls to `constructFrom`",
    example: `import { eachQuarterOfInterval } from "./package/pkgs/core/src/eachQuarterOfInterval/index.ts";

export const run = (n: number) => eachQuarterOfInterval({
  start: new Date(2018, 0, 1),
  end: new Date(2018, 3 * (n - 1), 1)
}).map(Number);`,
    controls: `export const controls = () => {
  const start = new Date(2023, 10, 30);
  const end = new Date(2027, 2, 31);
  return [
    eachQuarterOfInterval({ start: end, end: start }).map(Number),
    eachQuarterOfInterval({ start, end: start }).map(Number),
    eachQuarterOfInterval({ start: new Date(NaN), end }).map(Number),
    eachQuarterOfInterval({ start, end }, { step: -2 }).map(Number),
    eachQuarterOfInterval({ start, end }, { step: 3 }).map(Number),
    eachQuarterOfInterval({ start, end }, { step: 0 }).map(Number),
    +start, +end
  ];
};`,
    probes: [
      ["): ResultDate {", "): ResultDate { tallyWork(0); ", "pkgs/core/src/constructFrom/index.ts"],
    ],
    action: "NextQuarter",
    setup: ["4", "4"],
    step: ["3", "1"],
    original: "3 * n + 4",
    proposed: "n + 4",
    minimum: 2,
    samples: [
      [16, 8],
      [19, 9],
      [22, 10],
      [25, 11],
      [28, 12],
      [31, 13],
      [34, 14],
      [40, 16],
      [52, 20],
      [76, 28],
      [100, 36],
      [148, 52],
      [196, 68],
    ],
    fix: "Move the private date forward by three months per whole quarter. A first day fits in every month. Keep the original helper for fractional steps.",
    patch: `diff --git a/pkgs/core/src/eachQuarterOfInterval/index.ts b/pkgs/core/src/eachQuarterOfInterval/index.ts
--- a/pkgs/core/src/eachQuarterOfInterval/index.ts
+++ b/pkgs/core/src/eachQuarterOfInterval/index.ts
@@ -87,7 +87,11 @@ export function eachQuarterOfInterval<
\x20
   while (+date <= endTime) {
     dates.push(constructFrom(start, date));
-    date = addQuarters(date, step);
+    if (Number.isInteger(step)) {
+      date.setMonth(date.getMonth() + step * 3);
+    } else {
+      date = addQuarters(date, step);
+    }
   }
\x20
   return reversed ? dates.reverse() : dates;
`,
  },
  {
    kind: "performance",
    name: "date-fns",
    project: "date-fns",
    slug: "date-fns-weekend-days",
    file: "pkgs/core/src/eachWeekendOfInterval/index.ts",
    line: 73,
    title: "date-fns creates a whole calendar to list weekends",
    summary:
      "`eachWeekendOfInterval` collects every day in the range, clones each one to check the weekday, then makes another copy of each Saturday and Sunday.",
    workload:
      "List weekends in `n` full weeks from Monday through Sunday. Count conversions while normalizing the interval, visiting each day and collecting results.",
    calculation:
      "The original makes `7 + 7 + 2 = 16` calls per week plus four to set up the interval. The patch converts the two endpoints and makes two result dates per week.",
    unit: "calls to `constructFrom`",
    example: `import { eachWeekendOfInterval } from "./package/pkgs/core/src/eachWeekendOfInterval/index.ts";

export const run = (n: number) => eachWeekendOfInterval({
  start: new Date(2025, 0, 6),
  end: new Date(2025, 0, 6 + 7 * n - 1)
}).map(Number);`,
    controls: `export const controls = () => {
  const start = new Date(2024, 11, 21, 15);
  const end = new Date(2025, 3, 3, 19);
  return [
    eachWeekendOfInterval({ start: end, end: start }).map(Number),
    eachWeekendOfInterval({ start, end: start }).map(Number),
    eachWeekendOfInterval({ start: new Date(NaN), end }).map(Number),
    +start, +end
  ];
};`,
    probes: [
      ["): ResultDate {", "): ResultDate { tallyWork(0); ", "pkgs/core/src/constructFrom/index.ts"],
    ],
    action: "VisitWeek",
    setup: ["4", "2"],
    step: ["7 + 7 + 2", "2"],
    original: "16 * n + 4",
    proposed: "2 * n + 2",
    minimum: 2,
    samples: [
      [68, 10],
      [84, 12],
      [100, 14],
      [116, 16],
      [132, 18],
      [148, 20],
      [164, 22],
      [196, 26],
      [260, 34],
      [388, 50],
      [516, 66],
      [772, 98],
      [1028, 130],
    ],
    fix: "Normalize once. Advance one date by calendar days and copy it only on Saturday and Sunday. Reset the local time after each step and reverse the output for descending intervals.",
    patch: `diff --git a/pkgs/core/src/eachWeekendOfInterval/index.ts b/pkgs/core/src/eachWeekendOfInterval/index.ts
--- a/pkgs/core/src/eachWeekendOfInterval/index.ts
+++ b/pkgs/core/src/eachWeekendOfInterval/index.ts
@@ -1,7 +1,5 @@
 import { normalizeInterval } from "../_lib/normalizeInterval/index.ts";
 import { constructFrom } from "../constructFrom/index.ts";
-import { eachDayOfInterval } from "../eachDayOfInterval/index.ts";
-import { isWeekend } from "../isWeekend/index.ts";
 import type { ContextOptions, Interval } from "../types.ts";
\x20
 /**
@@ -70,12 +68,17 @@ export function eachWeekendOfInterval<
   options?: Options,
 ): EachWeekendOfIntervalResult<IntervalType, Options> {
   const { start, end } = normalizeInterval(options?.in, interval);
-  const dateInterval = eachDayOfInterval({ start, end }, options);
+  const reversed = +start > +end;
+  const endTime = reversed ? +start : +end;
+  const date = reversed ? end : start;
+  date.setHours(0, 0, 0, 0);
+
   const weekends: EachWeekendOfIntervalResult<IntervalType, Options> = [];
-  let index = 0;
-  while (index < dateInterval.length) {
-    const date = dateInterval[index++];
-    if (isWeekend(date)) weekends.push(constructFrom(start, date));
+  while (+date <= endTime) {
+    const day = date.getDay();
+    if (day === 0 || day === 6) weekends.push(constructFrom(start, date));
+    date.setDate(date.getDate() + 1);
+    date.setHours(0, 0, 0, 0);
   }
-  return weekends;
+  return reversed ? weekends.reverse() : weekends;
 }
`,
  },
  {
    kind: "performance",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-date-validity",
    file: "src/index.js",
    line: 116,
    title: "Day.js formats a date to check whether it is valid",
    summary:
      "`isValid` converts the whole native date to a local date string and compares the result with `Invalid Date`. Producing the weekday, time and zone does no useful work for this test.",
    workload:
      "Check `n` dates one second apart. Count native `Date.toString` calls in the validity test. Include the boolean result for each date.",
    calculation:
      "Each original validity check creates one date string. The timestamp of an invalid date is `NaN`, so the same `n` checks can use numbers throughout.",
    unit: "date strings built",
    example: `import dayjs from "./package/src/index.js";

export const run = (n: number) => Array.from({ length: n }, (_, index) =>
  dayjs(1000 * index).isValid()
);`,
    controls: `export const controls = () => [null, NaN, "2024-02-29", new Date(NaN), 8640000000000001]
  .map(value => dayjs(value).isValid());`,
    probes: [["this.$d.toString()", "tallyWork(this.$d.toString())"]],
    action: "ValidateDate",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Read the timestamp and test for `NaN`. This also handles times outside the range of a native date without building any text.",
    patch: `diff --git a/src/index.js b/src/index.js
--- a/src/index.js
+++ b/src/index.js
@@ -113,7 +113,7 @@ class Dayjs {
   }
\x20
   isValid() {
-    return !(this.$d.toString() === C.INVALID_DATE_STRING)
+    return !isNaN(this.$d.getTime())
   }
\x20
   isSame(that, units) {
`,
  },
  {
    kind: "performance",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-duration-offset",
    file: "src/index.js",
    line: 353,
    title: "Day.js reads two time zone offsets for a difference in seconds",
    summary:
      "`diff` computes the offset change before it checks the unit. Only day and week differences use that adjustment. The seconds branch divides the elapsed milliseconds by a thousand.",
    workload:
      "Calculate `n` elapsed times in seconds. Count the calls to `utcOffset` for the two endpoints of each measurement.",
    calculation:
      "Subtracting two timestamps gives elapsed milliseconds. Dividing by 1,000 needs no calendar adjustment. The patch skips both endpoint offsets for each of the `n` differences.",
    unit: "offset lookups",
    example: `import dayjs from "./package/src/index.js";

export const run = (n: number) => {
  const start = dayjs("2025-03-08T18:00:00");
  return Array.from({ length: n }, (_, index) => start.diff(500 * index, "second", true));
};`,
    controls: `export const controls = () => ["week", "day", "minute", "month", "year", "hour", "millisecond"].map(unit =>
  dayjs("2025-03-11T09:00").diff("2025-03-08T10:00", unit, true));`,
    probes: [
      ["that.utcOffset()", "tallyWork(that.utcOffset())"],
      ["this.utcOffset()", "tallyWork(this.utcOffset())"],
    ],
    action: "SubtractTimes",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Compute the offset correction only for day and week units. Keep the calendar-month logic and the conversion from milliseconds to smaller units unchanged.",
    patch: `diff --git a/src/index.js b/src/index.js
--- a/src/index.js
+++ b/src/index.js
@@ -350,7 +350,9 @@ class Dayjs {
   diff(input, units, float) {
     const unit = Utils.p(units)
     const that = dayjs(input)
-    const zoneDelta = (that.utcOffset() - this.utcOffset()) * C.MILLISECONDS_A_MINUTE
+    const zoneDelta = unit === C.D || unit === C.W
+      ? (that.utcOffset() - this.utcOffset()) * C.MILLISECONDS_A_MINUTE
+      : 0
     const diff = this - that
     const getMonth = () => Utils.m(this, that)
\x20
`,
  },
  {
    kind: "performance",
    name: "decimal.js",
    project: "decimal.js",
    slug: "decimal-js-compare-coefficients",
    file: "decimal.mjs",
    line: 246,
    title: "decimal.js copies a coefficient before checking the sign",
    summary:
      "`comparedTo` constructs a new decimal for its right operand even when it already has one. A sign comparison can then settle the result without looking beyond the first word.",
    workload:
      "Compare `n` negative numbers with one positive decimal containing `n` words of seven digits. Count words copied by the constructor. The comparison only reads the inputs.",
    calculation:
      "The signs decide each comparison. Constructing the right operand copies `n` coefficient words for each of `n` comparisons. An in-range decimal can supply its existing words.",
    unit: "coefficient words copied",
    example: `import Decimal from "./package/decimal.mjs";

export const run = (n: number) => {
  const positive = new Decimal("2".repeat(7 * n));
  return Array.from({ length: n }, (_, index) => new Decimal(-index - 1).cmp(positive));
};`,
    controls: `export const controls = () => {
  const Small = Decimal.clone({ minE: -3, maxE: 3 });
  return [1, 0, -1, NaN, Infinity, "1e-8", "1e8"].map(value =>
    new Small(0).cmp(new Decimal(value)));
};`,
    probes: [["v.d.slice()", "tallyItems(v.d.slice())"]],
    action: "CompareSigns",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Read an existing decimal directly when it fits the current exponent bounds. Use the constructor for other inputs and for exponents that need to overflow or underflow in this context.",
    patch: `diff --git a/decimal.mjs b/decimal.mjs
--- a/decimal.mjs
+++ b/decimal.mjs
@@ -243,7 +243,9 @@ P.comparedTo = P.cmp = function (y) {
   var i, j, xdL, ydL,
     x = this,
     xd = x.d,
-    yd = (y = new x.constructor(y)).d,
+    yd = isDecimalInstance(y) && (!external || (y.e >= x.constructor.minE && y.e <= x.constructor.maxE))
+      ? y.d
+      : (y = new x.constructor(y)).d,
     xs = x.s,
     ys = y.s;
\x20
`,
  },
  {
    kind: "performance",
    name: "decimal.js",
    project: "decimal.js",
    slug: "decimal-js-sparse-product",
    file: "decimal.mjs",
    line: 1914,
    title: "decimal.js computes a full row of products for a zero word",
    summary:
      "`Decimal.times` stores seven decimal digits in each word. A zero word in the multiplier cannot change the product. The inner loop still visits every word of the other factor and propagates a zero carry.",
    workload:
      "Square `10^(7n) + 1`. Its coefficient spans `n + 1` words, only two of which are nonzero. Count products in the inner loop before rounding.",
    calculation:
      "Each of the `n + 1` outer iterations normally multiplies `n + 1` words. Skipping zero words leaves two rows of products. The output still reserves space for the full coefficient.",
    unit: "word multiplications",
    example: `import Decimal from "./package/decimal.mjs";

export const run = (n: number) => {
  const value = new Decimal("1" + "0".repeat(7 * n - 1) + "1");
  return value.times(value).toString();
};`,
    controls: `export const controls = () => {
  const Precise = Decimal.clone({ precision: 100 });
  return [["1.250000000000001", "-800000000000001"], ["0", "-7"], ["99999999999999", "200000000000001"]]
    .map(([left, right]) => new Precise(left).times(right).valueOf());
};`,
    probes: [["yd[i] * xd[k - i - 1]", "tallyWork(yd[i] * xd[k - i - 1])"]],
    action: "MultiplyWord",
    setup: ["size + 1", "size + 1"],
    step: ["n + 1", "IF i = n THEN n + 1 ELSE 0"],
    original: "(n + 1) * (n + 1)",
    proposed: "2 * (n + 1)",
    minimum: 2,
    samples: [
      [25, 10],
      [36, 12],
      [49, 14],
      [64, 16],
      [81, 18],
      [100, 20],
      [121, 22],
      [169, 26],
      [289, 34],
      [625, 50],
      [1089, 66],
      [2401, 98],
      [4225, 130],
    ],
    fix: "Skip a zero word just after resetting the carry. Earlier rows have already reduced every written word modulo the base. A zero row therefore leaves those positions unchanged.",
    patch: `diff --git a/decimal.mjs b/decimal.mjs
--- a/decimal.mjs
+++ b/decimal.mjs
@@ -1910,6 +1910,7 @@ P.times = P.mul = function (y) {
   // Multiply!
   for (i = ydL; --i >= 0;) {
     carry = 0;
+    if (yd[i] === 0) continue;
     for (k = xdL + i; k > i;) {
       t = r[k] + yd[i] * xd[k - i - 1] + carry;
       r[k--] = t % BASE | 0;
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-chunk-equality",
    file: "packages/effect/src/Chunk.ts",
    line: 181,
    title: "Effect flattens both chunks before checking whether their first values match",
    summary:
      "Comparing two equally long chunks converts them into arrays before inspecting the first pair. For two concatenations this copies every entry, even when the first comparison settles the result.",
    workload:
      "Build two chunks with different first values and a shared suffix. Each chunk has `n` entries. Count slots in the arrays created by the conversion to read-only arrays. The example supplies a numeric equality predicate.",
    calculation:
      "The two backing arrays hold `2n` slots. Comparing the heads first settles this example with a single predicate call and no new backing arrays. Equal chunks still need the rest of the comparison.",
    unit: "slots allocated for flattening",
    example: `import { appendAll, fromIterable, make, makeEquivalence } from "./package/packages/effect/src/Chunk.ts";

export const run = (n: number) => {
  const tail = fromIterable(Array.from({ length: n - 1 }, (_, index) => index));
  const left = appendAll(make(-1), tail);
  const right = appendAll(make(-2), tail);
  return makeEquivalence<number>((a, b) => a === b)(left, right);
};`,
    controls: `export const controls = () => [[], [1], [1, 2], [1, 3], [2, 2, 3]].map(values => {
  const pairs: number[][] = [];
  const same = makeEquivalence<number>((left, right) => {
    pairs.push([left, right]);
    return left === right;
  });
  return [same(fromIterable(values), fromIterable(values)), same(make(1, 2), fromIterable(values)), pairs];
});`,
    probes: [["new Array<A>(self.length)", "tallyItems(new Array<A>(self.length))"]],
    action: "FlattenPair",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Compare the first pair through the existing indexed access. If it matches, use the array loop for the remaining entries. Empty chunks still compare equal and the predicate sees the same pairs in order.",
    patch: `diff --git a/packages/effect/src/Chunk.ts b/packages/effect/src/Chunk.ts
--- a/packages/effect/src/Chunk.ts
+++ b/packages/effect/src/Chunk.ts
@@ -178,9 +178,11 @@ export const makeEquivalence = <A>(isEquivalent: Equivalence.Equivalence<A>): Eq
     if (self.length !== that.length) {
       return false
     }
+    if (self.length === 0) return true
+    if (!isEquivalent(getUnchecked(self, 0), getUnchecked(that, 0))) return false
     const as = toReadonlyArray(self)
     const bs = toReadonlyArray(that)
-    for (let i = 0; i < as.length; i++) {
+    for (let i = 1; i < as.length; i++) {
       if (!isEquivalent(as[i], bs[i])) {
         return false
       }
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-coefficient-round-trip",
    file: "packages/effect/src/BigDecimal.ts",
    line: 226,
    title: "Effect reparses decimal coefficients with no trailing zeros",
    summary:
      "Normalizing a decimal strips trailing zeros from its coefficient. When the last digit is nonzero, normalization still prints the whole integer, scans its suffix and parses every digit back into the same integer.",
    workload:
      "Normalize a fresh decimal whose coefficient contains `n` digits ending in one. Count digits sent back to `BigInt` by normalization. Constructing the input lies outside this count.",
    calculation:
      "The coefficient has no trailing zeros, so the original reparses all `n` digits. Testing the remainder adds a BigInt operation but avoids converting the coefficient to text and back.",
    unit: "digits parsed during normalization",
    example: `import { normalize, make } from "./package/packages/effect/src/BigDecimal.ts";

export const run = (n: number) => {
  const amount = make(BigInt("1".repeat(n)), 2);
  const value = normalize(amount);
  return [value.value, value.scale, normalize(amount) === value];
};`,
    controls: `export const controls = () => [0n, -5050n, 7n, 100000n, -452n].map(coefficient => {
  const amount = make(coefficient, 4);
  const value = normalize(amount);
  return [value.value, value.scale, value === amount, normalize(value) === value, normalize(amount) === value];
});`,
    probes: [
      [
        "digits.slice(0, digits.length - zeros)",
        "tallyItems(digits.slice(0, digits.length - zeros))",
      ],
    ],
    action: "ParseDigit",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Use the remainder modulo ten to detect a coefficient with no trailing zeros. Keep the existing normalized object and reference behavior. Only coefficients divisible by ten need the string path.",
    patch: `diff --git a/packages/effect/src/BigDecimal.ts b/packages/effect/src/BigDecimal.ts
--- a/packages/effect/src/BigDecimal.ts
+++ b/packages/effect/src/BigDecimal.ts
@@ -221,6 +221,9 @@ export const normalize = (self: BigDecimal): BigDecimal => {
   if (self.value === bigint0) {
     return setNormalized(self, zero)
   }
+  if (self.value % bigint10 !== bigint0) {
+    return setNormalized(self, makeNormalized(self.value, self.scale))
+  }
   const digits = \`\${self.value}\`
   const zeros = trailingZeros(digits)
   return setNormalized(self, makeNormalized(BigInt(digits.slice(0, digits.length - zeros)), self.scale - zeros))
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-concat-reducer",
    file: "packages/effect/src/Array.ts",
    line: 5100,
    title: "Effect copied the accumulated array for every batch",
    summary:
      "The array reducer's `combineAll` calls `concat` once per batch. Each call makes a new array containing all previous batches.",
    workload: "Combine `n` one-item batches. Count the slots filled in the accumulated arrays.",
    calculation:
      "The arrays created by `concat` have lengths 1 through `n`. Filling them takes `n(n + 1) / 2` slots in total. A single result array needs `n` slots.",
    unit: "accumulator slots written",
    example: `import { makeReducerConcat } from "./package/packages/effect/src/Array.ts";

export const run = (n: number) => {
  const batches = Array.from({ length: n }, (_, index) => [index]);
  return makeReducerConcat<number>().combineAll(batches);
};`,
    controls: `export const controls = () => makeReducerConcat<number | undefined>().combineAll([[1, , 3], [], [4], Object.assign([5], { [Symbol.isConcatSpreadable]: false })]);`,
    probes: [
      ["out.concat(value)", "tallyItems(out.concat(value))"],
      ["out.push(value[index])", "tallyWork(out.push(value[index]))"],
    ],
    action: "AppendBatch",
    setup: ["0", "0"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Append each batch to one private result array. Read each batch length once and preserve holes as you copy. If a batch opts out of spreading, append the batch itself.",
    patch: `diff --git a/packages/effect/src/Array.ts b/packages/effect/src/Array.ts
--- a/packages/effect/src/Array.ts
+++ b/packages/effect/src/Array.ts
@@ -5097,7 +5097,21 @@
 const combineAllConcat = <A>(collection: Iterable<ReadonlyArray<A>>): Array<A> => {
   let out: Array<A> = []
   for (const value of collection) {
-    out = out.concat(value)
+    if (!Array.isArray(value)) {
+      out = out.concat(value)
+      continue
+    }
+    const spread = Reflect.get(value, Symbol.isConcatSpreadable)
+    if (spread !== undefined && !spread) {
+      // A batch that opts out of spreading becomes a single element.
+      Array.prototype.push.call(out, value)
+      continue
+    }
+    const length = value.length
+    for (let index = 0; index < length; index++) {
+      if (index in value) out.push(value[index])
+      else out.length++
+    }
   }
   return out
 }
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-division-alignment",
    file: "packages/effect/src/BigDecimal.ts",
    line: 523,
    title: "Effect scales a small dividend one decimal place at a time",
    summary:
      "Before dividing two decimal coefficients, Effect multiplies the numerator by ten until it reaches the denominator. The numerator grows at every step. A large gap between the two digit counts leads to repeated BigInt multiplications.",
    workload:
      "Divide 5 by three times ten to the power `n`. Count multiplications of the numerator before the first division. The remainder loop and the rounding rule run separately.",
    calculation:
      "The denominator has `n + 1` digits. Multiplying 5 by ten `n` times reaches it. A single multiplication by `10^n` also reaches it because 5 exceeds the leading digit 3.",
    unit: "numerator multiplications",
    example: `import { divideUnsafe, make } from "./package/packages/effect/src/BigDecimal.ts";

export const run = (n: number) => {
  const value = divideUnsafe(make(5n, 0), make(3n * 10n ** BigInt(n), 0));
  return [value.value, value.scale];
};`,
    controls: `export const controls = () => [
  [1n, 2n], [-3n, 999n], [10n, 2n], [0n, -9n], [12n, -13n], [5n, 50000n], [1n, 13n]
].map(([left, right]) => {
  const value = divideUnsafe(make(left, 3), make(right, 1));
  return [value.value, value.scale];
});`,
    probes: [["num *= bigint10", "tallyWork(0); num *= bigint10"]],
    action: "AlignDigit",
    setup: ["0", "0"],
    step: ["1", "IF i = 1 THEN 1 ELSE 0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Use the difference in decimal lengths to shift the numerator in one multiplication. One further shift may be necessary if the leading digits are smaller. This trades repeated multiplication for two digit counts and an exponentiation.",
    patch: `diff --git a/packages/effect/src/BigDecimal.ts b/packages/effect/src/BigDecimal.ts
--- a/packages/effect/src/BigDecimal.ts
+++ b/packages/effect/src/BigDecimal.ts
@@ -520,9 +520,16 @@ const divideWithPrecision = (
   den = denNegative ? -den : den
\x20
   // Shift digits until numerator is larger than denominator (set scale appropriately).
-  while (num < den) {
-    num *= bigint10
-    scale++
+  if (num < den) {
+    const gap = den.toString().length - num.toString().length
+    if (gap > 0) {
+      num *= bigint10 ** BigInt(gap)
+      scale += gap
+    }
+    if (num < den) {
+      num *= bigint10
+      scale++
+    }
   }
\x20
   // First division.
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-take-prefix",
    file: "packages/effect/src/Array.ts",
    line: 1365,
    title: "Effect reads a whole generator to take its first value",
    summary:
      "`Array.take` turns an iterable into an array before slicing. Asking for the first reading generates and stores every later reading too.",
    workload:
      "Take one value from a finite generator with `n` readings. Count the values it yields. Only the first value reaches the caller.",
    calculation:
      "Materializing the iterable consumes all `n` yields before slicing. Stopping at the requested length consumes one. The count excludes any cleanup performed when the generator closes.",
    unit: "readings generated",
    example: `import { take } from "./package/packages/effect/src/Array.ts";

export const run = (n: number) => {
  function* readings() {
    for (let index = 0; index < n; index++) yield index;
  }
  return take(readings(), 1);
};`,
    controls: `export const controls = () => [0, 1, 2.5, NaN, -1, Infinity].map(size => [take([1, , 3], size), take(new Set([1, 2, 3]), size)]);`,
    probes: [["yield index;", "yield tallyWork(index);", "workload.ts"]],
    action: "YieldReading",
    setup: ["0", "0"],
    step: ["1", "IF i = 1 THEN 1 ELSE 0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Keep the slice for arrays. For other iterables, stop after the requested count. Ending the loop early closes generators and skips any remaining side effects.",
    patch: `diff --git a/packages/effect/src/Array.ts b/packages/effect/src/Array.ts
--- a/packages/effect/src/Array.ts
+++ b/packages/effect/src/Array.ts
@@ -1362,8 +1362,15 @@ export const take: {
   (n: number): <A>(self: Iterable<A>) => Array<A>
   <A>(self: Iterable<A>, n: number): Array<A>
 } = dual(2, <A>(self: Iterable<A>, n: number): Array<A> => {
-  const input = fromIterable(self)
-  return input.slice(0, clampCount(n, input.length))
+  if (Array.isArray(self)) return self.slice(0, clampCount(n, self.length))
+  const count = Count.normalize(n)
+  const result: Array<A> = []
+  if (count === 0) return result
+  for (const value of self) {
+    result.push(value)
+    if (result.length === count) break
+  }
+  return result
 })
\x20
 /**
`,
  },
  {
    kind: "performance",
    name: "fp-ts",
    project: "fp-ts",
    slug: "fp-ts-chunks-tail",
    file: "src/NonEmptyArray.ts",
    line: 612,
    title: "fp-ts copied the rest of the array on every split",
    summary:
      "To make one-element chunks, `NonEmptyArray.chunksOf` calls `splitAt` on successively shorter arrays. Each split copies the remaining elements into a new array.",
    workload:
      "Split an array of `n` elements into chunks of one. At each split, count the slots in both the chunk and the remaining array.",
    calculation:
      "The first split returns `n` slots, the second returns `n - 1`, and the last returns one. That adds up to `n(n + 1)/2` slots. The patch fills `n` one-element chunks without copying the remaining elements.",
    unit: "chunk and suffix slots",
    example: `import { chunksOf, range } from "./package/src/NonEmptyArray.ts";

export const run = (n: number) => chunksOf(1)(range(1, n));`,
    controls: `export const controls = () => [1, 2, 2.5, 0, -1, 10, Infinity].map(size => chunksOf(size)([1, 2, 3, 4, 5]));`,
    probes: [
      [
        "    const m = Math.max(1, n)\n    return m >= as.length ?",
        "    const m = Math.max(1, n)\n    tallyWork(0, as.length)\n    return m >= as.length ?",
      ],
      ["= [[as[0]]]", "= [tallyItems([as[0]])]"],
      ["group = [as[index]]", "group = tallyItems([as[index]])"],
      ["group.push(as[index])", "tallyWork(group.push(as[index]))"],
    ],
    action: "SplitChunk",
    setup: ["0", "0"],
    step: ["n - i + 1", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Track the offset into the input and fill each chunk once, preserving item order and the nonempty result type. The patch leaves `ReadonlyNonEmptyArray.chunksOf` and its caller `ReadonlyArray.chunksOf` unchanged. Both still copy the remaining elements at each split.",
    patch: `diff --git a/src/NonEmptyArray.ts b/src/NonEmptyArray.ts
--- a/src/NonEmptyArray.ts
+++ b/src/NonEmptyArray.ts
@@ -609,7 +609,21 @@ export const splitAt =
 /**
  * @since 2.10.0
  */
-export const chunksOf = (n: number): (<A>(as: NonEmptyArray<A>) => NonEmptyArray<NonEmptyArray<A>>) => chop(splitAt(n))
+export const chunksOf = (n: number) =>
+  <A>(as: NonEmptyArray<A>): NonEmptyArray<NonEmptyArray<A>> => {
+    const width = Math.max(1, Math.floor(n) || 1)
+    const out: NonEmptyArray<NonEmptyArray<A>> = [[as[0]]]
+    let group = out[0]
+    for (let index = 1; index < as.length; index++) {
+      if (group.length === width) {
+        group = [as[index]]
+        out.push(group)
+      } else {
+        group.push(as[index])
+      }
+    }
+    return out
+  }
\x20
 /* istanbul ignore next */
 const _map: Functor1<URI>['map'] = (fa, f) => pipe(fa, map(f))
`,
  },
  {
    kind: "performance",
    name: "immer",
    project: "Immer",
    slug: "immer-discarded-drafts",
    file: "src/plugins/mapset.ts",
    line: 288,
    title: "Immer drafts every set member before clearing the set",
    summary:
      "Calling `clear` on an untouched set creates a proxy for every draftable member. The next operation discards every proxy. Clearing a map also copies entries into a map that immediately becomes empty.",
    workload:
      "Clear a set of `n` distinct objects as the first change in a recipe. Count member proxies created for the copy. Compare the final set, forward patches and inverse patches.",
    calculation:
      "All `n` members are draftable objects. Copying the set creates one proxy per member. Creating the empty result directly needs none. Generating removal patches still visits the original members.",
    unit: "set member proxies",
    example: `import { enablePatches, enableMapSet, produceWithPatches } from "./package/src/immer.ts";

enablePatches();
enableMapSet();

export const run = (n: number) => {
  const set = new Set(Array.from({ length: n }, (_, id) => ({ id })));
  return produceWithPatches(set, draft => { draft.clear(); });
};`,
    controls: `export const controls = () => [
  produceWithPatches(new Set([1, 2]), draft => {
    const iterator = draft.values();
    draft.clear();
    draft.add(iterator.next().value ?? 3);
  }),
  produceWithPatches(new Map([[1, "one"]]), draft => { draft.clear(); draft.set(2, "two"); }),
  produceWithPatches(new Set(), draft => { draft.clear(); }),
  produceWithPatches(new Map([[1, "one"]]), draft => { draft.set(2, "two"); draft.clear(); }),
];`,
    probes: [
      [
        "createProxy(state.scope_, value, state, value)",
        "tallyWork(createProxy(state.scope_, value, state, value))",
      ],
    ],
    action: "PrepareMember",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Initialize an empty copy when the first change clears the collection. Clear an existing copy in place so iterators still refer to it. Keep the map's deletion records for patch generation.",
    patch: `diff --git a/src/plugins/mapset.ts b/src/plugins/mapset.ts
--- a/src/plugins/mapset.ts
+++ b/src/plugins/mapset.ts
@@ -101,13 +101,13 @@ export function enableMapSet() {
\x20			const state: MapState = this[DRAFT_STATE]
\x20			assertUnrevoked(state)
\x20			if (latest(state).size) {
-				prepareMapCopy(state)
+				if (state.copy_) state.copy_.clear()
+				else state.copy_ = new Map()
\x20				markChanged(state)
\x20				state.assigned_ = new Map()
\x20				each(state.base_, key => {
\x20					state.assigned_!.set(key, false)
\x20				})
-				state.copy_!.clear()
\x20			}
\x20		}
\x20
@@ -285,9 +285,9 @@ export function enableMapSet() {
\x20			const state: SetState = this[DRAFT_STATE]
\x20			assertUnrevoked(state)
\x20			if (latest(state).size) {
-				prepareSetCopy(state)
+				if (state.copy_) state.copy_.clear()
+				else state.copy_ = new Set()
\x20				markChanged(state)
-				state.copy_!.clear()
\x20			}
\x20		}
\x20
`,
  },
  {
    kind: "performance",
    name: "immer",
    project: "Immer",
    slug: "immer-inverse-set-order",
    file: "src/plugins/patches.ts",
    line: 293,
    title: "Immer shifts earlier undo patches for each set change",
    summary:
      "Undoing a sequence of set edits requires processing them in reverse order. Immer prepends each inverse patch separately. Every prepend shifts all the patches it already collected.",
    workload:
      "Add `n` distinct numbers to an empty set in one recipe. Count writes to the inverse patch array and the proposed staging array.",
    calculation:
      "Prepending the `k`th patch writes `k` array positions. Across `n` edits that gives `n(n + 1)/2` writes. The patch writes each inverse twice, once in the staging list and once in the output.",
    unit: "inverse patch slot writes",
    example: `import { enablePatches, enableMapSet, produceWithPatches } from "./package/src/immer.ts";

enablePatches();
enableMapSet();

export const run = (n: number) => {
  return produceWithPatches(new Set<number>(), draft => {
    for (let value = 0; value < n; value++) draft.add(value);
  });
};`,
    controls: `export const controls = () => produceWithPatches({
  first: new Set([1, 2, 3]), second: new Set([4, 5]), label: "a",
}, draft => {
  draft.label = "b";
  draft.first.delete(2);
  draft.first.add(9);
  draft.second.clear();
  draft.second.add(10);
});`,
    probes: [
      [
        "scope.inversePatches_ = []",
        'scope.inversePatches_ = new Proxy([], {\n\t\t\tset(target, key, value, receiver) {\n\t\t\t\tif (key !== "length") tallyWork(0)\n\t\t\t\treturn Reflect.set(target, key, value, receiver)\n\t\t\t}\n\t\t})',
        "src/core/scope.ts",
      ],
      [
        "const inverses: Patch[] = []",
        'const inverses: Patch[] = new Proxy([], {\n\t\t\tset(target, key, value, receiver) {\n\t\t\t\tif (key !== "length") tallyWork(0)\n\t\t\t\treturn Reflect.set(target, key, value, receiver)\n\t\t\t}\n\t\t})',
      ],
    ],
    action: "WriteInverse",
    setup: ["0", "0"],
    step: ["i", "2"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "2 * n",
    minimum: 4,
    samples: [
      [10, 8],
      [15, 10],
      [21, 12],
      [28, 14],
      [36, 16],
      [45, 18],
      [55, 20],
      [78, 24],
      [136, 32],
      [300, 48],
      [528, 64],
      [1176, 96],
      [2080, 128],
    ],
    fix: "Collect the inverse patches as the set changes. Move any earlier patches over once and write the new group in reverse order. The combined array keeps the same order across multiple sets.",
    patch: `diff --git a/src/plugins/patches.ts b/src/plugins/patches.ts
--- a/src/plugins/patches.ts
+++ b/src/plugins/patches.ts
@@ -280,6 +280,7 @@ export function enablePatches() {
\x20		inversePatches: Patch[]
\x20	) {
\x20		let {base_, copy_} = state
+		const inverses: Patch[] = []
\x20
\x20		let i = 0
\x20		base_.forEach((value: any) => {
@@ -290,7 +291,7 @@ export function enablePatches() {
\x20					path,
\x20					value
\x20				})
-				inversePatches.unshift({
+				inverses.push({
\x20					op: ADD,
\x20					path,
\x20					value
@@ -307,7 +308,7 @@ export function enablePatches() {
\x20					path,
\x20					value
\x20				})
-				inversePatches.unshift({
+				inverses.push({
\x20					op: REMOVE,
\x20					path,
\x20					value
@@ -315,6 +316,14 @@ export function enablePatches() {
\x20			}
\x20			i++
\x20		})
+		const count = inverses.length
+		if (!count) return
+		for (let index = inversePatches.length - 1; index >= 0; index--) {
+			inversePatches[index + count] = inversePatches[index]
+		}
+		for (let index = 0; index < count; index++) {
+			inversePatches[index] = inverses[count - index - 1]
+		}
\x20	}
\x20
\x20	function generateReplacementPatches_(
`,
  },
  {
    kind: "performance",
    name: "immer",
    project: "Immer",
    slug: "immer-removed-value-clone",
    file: "src/plugins/patches.ts",
    line: 367,
    title: "Immer clones a set member that a removal must match by identity",
    summary:
      "Applying a patch deep copies the incoming value before choosing the operation. A set removal has to delete the original member by identity. It never reads that copy.",
    workload:
      "Remove one record containing `n` scores with `applyPatches`. Count calls to the cloning function for the record, the array and its elements. Check that the removal empties the set and leaves the original intact.",
    calculation:
      "Cloning visits the record once, its array once and its `n` scores individually. Deletion only needs the original record reference. The copy needed to update the set itself is outside this count.",
    unit: "calls to the patch value copier",
    example: `import { enablePatches, enableMapSet, applyPatches } from "./package/src/immer.ts";

enablePatches();
enableMapSet();

export const run = (n: number) => {
  const member = { scores: Array.from({ length: n }, (_, index) => index) };
  const original = new Set([member]);
  const result = applyPatches(original, [{ op: "remove", path: [0], value: member }]);
  return [result.size, original.has(member), member.scores.length];
};`,
    controls: `export const controls = () => {
  const item = { value: 1 };
  const next = applyPatches([item], [
    { op: "remove", path: [0] }, { op: "add", path: [0], value: item },
    { op: "replace", path: [0, "value"], value: 2 },
  ]);
  return [next, item, applyPatches(new Set([item]), [
    { op: "remove", path: [0], value: { value: 1 } },
  ])];
};`,
    probes: [
      [
        "function deepClonePatchValue(obj: any) {",
        "function deepClonePatchValue(obj: any) { tallyWork(0); ",
      ],
    ],
    action: "CloneScore",
    setup: ["2", "0"],
    step: ["1", "0"],
    original: "n + 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [11, 0],
      [12, 0],
      [14, 0],
      [18, 0],
      [26, 0],
      [34, 0],
      [50, 0],
      [66, 0],
    ],
    fix: "Skip cloning for removal patches. Pass the original value to the existing set deletion. Additions and replacements still need private copies in case another patch edits them.",
    patch: `diff --git a/src/plugins/patches.ts b/src/plugins/patches.ts
--- a/src/plugins/patches.ts
+++ b/src/plugins/patches.ts
@@ -364,7 +364,7 @@ export function enablePatches() {
\x20			}
\x20
\x20			const type = getArchtype(base)
-			const value = deepClonePatchValue(patch.value) // used to clone patch to ensure original patch is not modified, see #411
+			const value = op === REMOVE ? patch.value : deepClonePatchValue(patch.value)
\x20			const key = path[path.length - 1]
\x20			switch (op) {
\x20				case REPLACE:
`,
  },
  {
    kind: "performance",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-insert-first",
    file: "src/List.js",
    line: 97,
    title: "Immutable.js rebuilds a whole list to prepend one value",
    summary:
      "`List.insert(0, value)` uses a general splice. It splits the list at zero and appends the entire old list to a new one-element prefix. The existing `unshift` operation can share the original list structure.",
    workload:
      "Insert one item in front of a list of `n` integers. Count how many items the concatenation appends with `push`.",
    calculation:
      "The splice appends one new value and then `n` old values. Prepending keeps the list structure and bypasses the append loop. The count excludes internal tree updates.",
    unit: "items appended by concatenation",
    example: `import { List } from "./package/src/Immutable.js";

export const run = (n: number) => {
  const list = List(Array.from({ length: n }, (_, index) => index));
  const result = list.insert(0, -1);
  return [list.toArray(), result.toArray()];
};`,
    controls: `export const controls = () => [
  List().insert(0, 1).toArray(), List([2, 3]).insert(1, 4).toArray(),
  List([2, 3]).insert(-1, 4).toArray(), List([2, 3]).insert(0, 4).toArray()
];`,
    probes: [["list.push(value)", "tallyWork(list.push(value))"]],
    action: "AppendOldItem",
    setup: ["1", "0"],
    step: ["1", "0"],
    original: "n + 1",
    proposed: "0",
    minimum: 2,
    samples: [
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [11, 0],
      [13, 0],
      [17, 0],
      [25, 0],
      [33, 0],
      [49, 0],
      [65, 0],
    ],
    fix: "Use `unshift` for an insertion at zero. Keep the usual splice for any other position. Check both the original and returned lists.",
    patch: `diff --git a/src/List.js b/src/List.js
--- a/src/List.js
+++ b/src/List.js
@@ -94,7 +94,7 @@ export class List extends IndexedCollection {
   }
\x20
   insert(index, value) {
-    return this.splice(index, 0, value);
+    return index === 0 ? this.unshift(value) : this.splice(index, 0, value);
   }
\x20
   clear() {
`,
  },
  {
    kind: "performance",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-subtract-array",
    file: "src/Set.js",
    line: 141,
    title: "Immutable.js scans each exclusion for every set member",
    summary:
      "`Set.subtract` turns an array into a sequence and tests every member of the original set against it. When none of the exclusions match, every test walks the entire array.",
    workload:
      "Subtract `n` negative IDs from a set of `n` nonnegative IDs. Count array element reads during the subtraction. The set already supports removing a key directly.",
    calculation:
      "No negative ID matches. Each of the `n` membership searches reads every exclusion. Iterating the exclusion array once reduces its reads to `n` and moves the lookups to the set.",
    unit: "exclusion array reads",
    example: `import { Set } from "./package/src/Immutable.js";

export const run = (n: number) => {
  const included = Set(Array.from({ length: n }, (_, index) => index));
  const exclusions = Array.from({ length: n }, (_, index) => -index - 1);
  return included.subtract(exclusions).toArray();
};`,
    controls: `export const controls = () => {
  const source = Set([1, 2, 3, NaN]);
  return [source.subtract([1, 1, NaN]).toArray(), source.subtract([2], [3]).toArray(), source.toArray()];
};`,
    probes: [
      [
        "Array.from({ length: n }, (_, index) => -index - 1)",
        'new Proxy(Array.from({ length: n }, (_, index) => -index - 1), {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n})',
        "workload.ts",
      ],
    ],
    action: "ExcludeId",
    setup: ["0", "0"],
    step: ["n", "1"],
    original: "n * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [16, 4],
      [25, 5],
      [36, 6],
      [49, 7],
      [64, 8],
      [81, 9],
      [100, 10],
      [144, 12],
      [256, 16],
      [576, 24],
      [1024, 32],
      [2304, 48],
      [4096, 64],
    ],
    fix: "For one array, visit each exclusion once and remove that value from the transient set. Keep the existing path for general sequences, which need not be finite. This assumes stable values with consistent equality and hashes.",
    patch: `diff --git a/src/Set.js b/src/Set.js
--- a/src/Set.js
+++ b/src/Set.js
@@ -132,6 +132,13 @@ export class Set extends SetCollection {
   }
\x20
   subtract(...iters) {
+    if (iters.length === 1 && Array.isArray(iters[0])) {
+      return this.withMutations((set) => {
+        for (let index = 0; index < iters[0].length; index++) {
+          set.remove(iters[0][index]);
+        }
+      });
+    }
     if (iters.length === 0) {
       return this;
     }
`,
  },
  {
    kind: "performance",
    name: "jotai",
    project: "Jotai",
    slug: "jotai-positional-atoms",
    file: "src/vanilla/utils/splitAtom.ts",
    line: 88,
    title: "Jotai searches for the array index of each positional atom",
    summary:
      "Without a custom key extractor, `splitAtom` uses each item's index as its key. Reading every item still calls `indexOf` from the beginning of the key list for each item.",
    workload:
      "Read all `n` child atoms of a fresh array atom. Count accesses to numbered slots in the key list.",
    calculation:
      "The search for key `k` reads positions 0 through `k`. Reading all atoms costs `n(n + 1)/2` list reads. An indexed check needs one read per atom.",
    unit: "key list reads",
    example: `import { atom, createStore } from "./package/src/vanilla.js";
import { splitAtom } from "./package/src/vanilla/utils/splitAtom.ts";

export const run = (n: number) => {
  const store = createStore();
  const values = atom(Array.from({ length: n }, (_, index) => index));
  const parts = store.get(splitAtom(values));
  return parts.map(part => store.get(part));
};`,
    controls: `export const controls = () => {
  const store = createStore();
  const source = atom([4, 3, 2]);
  const positioned = splitAtom(source);
  const byValue = splitAtom(source, value => value);
  const before = store.get(positioned);
  const last = store.get(byValue)[2];
  store.set(source, [2, 4]);
  const after = store.get(positioned);
  const first = after[0];
  const dropped = before[2];
  if (!first || !dropped || !last) throw Error("Missing split atom");
  store.set(first, 7);
  return [before[0] === first, store.get(dropped), store.get(last), store.get(source)];
};`,
    probes: [
      [
        "const keyList: Key[] = []",
        'const keyList: Key[] = new Proxy([], {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n})',
      ],
    ],
    action: "ReadChild",
    setup: ["0", "0"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Look at the indexed slot directly for positional keys. Check it still exists so removed atoms keep their old fallback. Leave the linear lookup in place for custom keys, including duplicate keys.",
    patch: `diff --git a/src/vanilla/utils/splitAtom.ts b/src/vanilla/utils/splitAtom.ts
--- a/src/vanilla/utils/splitAtom.ts
+++ b/src/vanilla/utils/splitAtom.ts
@@ -61,6 +61,12 @@ export function splitAtom<Item, Key>(
         keyList: Key[]
       }
       const mappingCache = new WeakMap<Item[], Mapping>()
+      const indexFor = (mapping: Mapping, key: Key) => {
+        if (!keyExtractor && typeof key === 'number') {
+          return mapping.keyList[key] === key ? key : -1
+        }
+        return mapping.keyList.indexOf(key)
+      }
       const getMapping = (arr: Item[], prev?: Item[]) => {
         let mapping = mappingCache.get(arr)
         if (mapping) {
@@ -76,7 +82,7 @@ export function splitAtom<Item, Key>(
           keyList[index] = key
           const cachedAtom =
             prevMapping &&
-            prevMapping.atomList[prevMapping.keyList.indexOf(key)]
+            prevMapping.atomList[indexFor(prevMapping, key)]
           if (cachedAtom) {
             atomList[index] = cachedAtom
             return
@@ -85,10 +91,10 @@ export function splitAtom<Item, Key>(
             const prev = get(mappingAtom) as Mapping | undefined
             const currArr = get(arrAtom)
             const mapping = getMapping(currArr, prev?.arr)
-            const index = mapping.keyList.indexOf(key)
+            const index = indexFor(mapping, key)
             if (index < 0 || index >= currArr.length) {
               // returning a stale value to avoid errors for use cases such as react-spring
-              const prevItem = arr[getMapping(arr).keyList.indexOf(key)]
+              const prevItem = arr[indexFor(getMapping(arr), key)]
               if (prevItem) {
                 return prevItem
               }
@@ -104,7 +110,7 @@ export function splitAtom<Item, Key>(
             const prev = get(mappingAtom) as Mapping | undefined
             const arr = get(arrAtom)
             const mapping = getMapping(arr, prev?.arr)
-            const index = mapping.keyList.indexOf(key)
+            const index = indexFor(mapping, key)
             if (index < 0 || index >= arr.length) {
               throw new Error('splitAtom: index out of bounds for write')
             }
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-absolute-deviations",
    file: "src/vector.js",
    line: 266,
    title: "jStat reverses deviations into a temporary array",
    summary:
      "`meandev` appends absolute deviations in reverse order, then calls `mean`. Its summation loop reads that array backward, restoring the original order.",
    workload:
      "Compute mean absolute deviation for `n` readings. Count entries appended to the temporary array. The statistic only needs the sum and the original sample size.",
    calculation:
      "Each of the `n` readings produces a deviation. The original stores these before adding them. The patch accumulates them in the order the original sum would read them.",
    unit: "deviations stored",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => jStat.meandev(Array.from({ length: n }, (_, index) => index));`,
    controls: `export const controls = () => [jStat.meandev([]), jStat.meandev([1.1, 2, 1e17, 2.3, -3])];`,
    probes: [["a.push(Math.abs(arr[i] - mean))", "tallyWork(a.push(Math.abs(arr[i] - mean)))"]],
    action: "AddDeviation",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Add each absolute deviation in forward input order and divide once by the sample size. The sum sees exactly the same sequence of numbers.",
    patch: `diff --git a/src/vector.js b/src/vector.js
--- a/src/vector.js
+++ b/src/vector.js
@@ -263,11 +263,10 @@ jStat.pooledstdev = function pooledstdev(arr) {
 // mean deviation (mean absolute deviation) of an array
 jStat.meandev = function meandev(arr) {
   var mean = jStat.mean(arr);
-  var a = [];
-  for (var i = arr.length - 1; i >= 0; i--) {
-    a.push(Math.abs(arr[i] - mean));
-  }
-  return jStat.mean(a);
+  var total = 0;
+  for (var i = 0; i < arr.length; i++)
+    total += Math.abs(arr[i] - mean);
+  return total / arr.length;
 };
\x20
\x20
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-cholesky-ranges",
    file: "src/linearalgebra.js",
    line: 390,
    title: "jStat rebuilds column ranges throughout Cholesky factorization",
    summary:
      "`cholesky` allocates a fresh range of column indices for each diagonal element and every row below it. The range stays the same within a column.",
    workload:
      "Factor a positive definite matrix of order `n`. Count calls that generate the indices of earlier columns.",
    calculation:
      "The lower triangle has `n(n + 1)/2` entries including its diagonal. The original builds one range per entry. The patch visits the earlier columns with a loop index.",
    unit: "inner ranges allocated",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const matrix = Array.from({ length: n }, (_, row) =>
    Array.from({ length: n }, (_, column) => row === column ? n + 1 : 1)
  );
  return jStat.cholesky(matrix);
};`,
    controls: `export const controls = () => [jStat.cholesky([[4]]), jStat.cholesky([[4, 12, -16], [12, 37, -43], [-16, -43, 98]])];`,
    probes: [["jStat.arange(i)", "tallyWork(jStat.arange(i))"]],
    action: "FactorColumn",
    setup: ["0", "0"],
    step: ["n - i + 1", "0"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [10, 0],
      [15, 0],
      [21, 0],
      [28, 0],
      [36, 0],
      [45, 0],
      [55, 0],
      [78, 0],
      [136, 0],
      [300, 0],
      [528, 0],
      [1176, 0],
      [2080, 0],
    ],
    fix: "Replace the inner range and map calls with descending loops over earlier columns. Keep the original squaring operation and the reverse order of addition.",
    patch: `diff --git a/src/linearalgebra.js b/src/linearalgebra.js
--- a/src/linearalgebra.js
+++ b/src/linearalgebra.js
@@ -385,19 +385,18 @@ jStat.extend({
   cholesky: function cholesky(A) {
     var size = A.length;
     var T = jStat.zeros(A.length, A[0].length);
-    var parts;
-    jStat.arange(size).forEach(function(i) {
-      parts = jStat.arange(i).map(function(t) {
-        return Math.pow(T[i][t],2);
-      });
-      T[i][i] = Math.sqrt(A[i][i] - jStat.sum(parts));
-      jStat.arange(i + 1, size).forEach(function(j) {
-        parts = jStat.arange(i).map(function(t) {
-          return T[i][t] * T[j][t];
-        });
-        T[j][i] = (A[i][j] - jStat.sum(parts)) / T[i][i];
-      });
-    });
+    for (var i = 0; i < size; i++) {
+      var sum = 0;
+      for (var t = i - 1; t >= 0; t--)
+        sum += Math.pow(T[i][t], 2);
+      T[i][i] = Math.sqrt(A[i][i] - sum);
+      for (var j = i + 1; j < size; j++) {
+        sum = 0;
+        for (t = i - 1; t >= 0; t--)
+          sum += T[i][t] * T[j][t];
+        T[j][i] = (A[i][j] - sum) / T[i][i];
+      }
+    }
     return T;
   },
\x20
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-matrix-views",
    file: "src/regression.js",
    line: 67,
    title: "jStat copied both row lists for every multiplication in matrixmult",
    summary:
      "`matrixmult` calls `toArray` on both matrices inside its innermost loop. Each call slices a list of rows to read one number.",
    workload:
      "Multiply an `n × n` matrix by an `n × 1` column. Count calls to `toArray` on both operands.",
    calculation:
      "Each of the `n` output rows takes `n` multiplications. Converting both operands inside the loop takes `2n²` calls. Converting each once before the loop takes two.",
    unit: "operand conversions",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const matrix = Array.from({ length: n }, (_, row) =>
    Array.from({ length: n }, (_, column) => row === column ? n + 1 : 1)
  );
  return jStat.matrixmult(jStat(matrix), jStat(matrix.map(row => [row[0]]))).toArray();
};`,
    controls: `export const controls = () => jStat.matrixmult(jStat([[2], [3]]), jStat([[3, 4]])).toArray();`,
    probes: [
      ["A.toArray()", "tallyWork(A.toArray())"],
      ["B.toArray()", "tallyWork(B.toArray())"],
    ],
    action: "MultiplyRow",
    setup: ["0", "2"],
    step: ["2 * n", "0"],
    original: "2 * n * n",
    proposed: "2",
    minimum: 2,
    samples: [
      [32, 2],
      [50, 2],
      [72, 2],
      [98, 2],
      [128, 2],
      [162, 2],
      [200, 2],
      [288, 2],
      [512, 2],
      [1152, 2],
      [2048, 2],
      [4608, 2],
      [8192, 2],
    ],
    fix: "Convert both inputs once after checking their dimensions. Reuse the two arrays in both multiplication paths. The arithmetic order stays the same.",
    patch: `diff --git a/src/regression.js b/src/regression.js
--- a/src/regression.js
+++ b/src/regression.js
@@ -57,6 +57,8 @@ jStat.extend({
   matrixmult: function matrixmult(A,B){
     var i, j, k, result, sum;
     if (A.cols() == B.rows()) {
+      var left = A.toArray();
+      var right = B.toArray();
       if(B.rows()>1){
         result = [];
         for (i = 0; i < A.rows(); i++) {
@@ -64,7 +66,7 @@ jStat.extend({
           for (j = 0; j < B.cols(); j++) {
             sum = 0;
             for (k = 0; k < A.cols(); k++) {
-              sum += A.toArray()[i][k] * B.toArray()[k][j];
+              sum += left[i][k] * right[k][j];
             }
             result[i][j] = sum;
           }
@@ -77,7 +79,7 @@ jStat.extend({
         for (j = 0; j < B.cols(); j++) {
           sum = 0;
           for (k = 0; k < A.cols(); k++) {
-            sum += A.toArray()[i][k] * B.toArray()[j];
+            sum += left[i][k] * right[j];
           }
           result[i][j] = sum;
         }
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-pca-symmetry",
    file: "src/linearalgebra.js",
    line: 920,
    title: "jStat computes both halves of a symmetric covariance matrix",
    summary:
      "Principal component analysis takes a dot product for every ordered pair of features. Swapping the two features repeats the calculation in the same observation order.",
    workload:
      "Use `n` centered features with two opposite readings per feature. Count dot products while building the covariance matrix.",
    calculation:
      "The full matrix contains `n²` covariances. The upper triangle contains `n` diagonal entries and `n(n − 1)/2` other entries. The lower triangle can read their reflections.",
    unit: "covariance dot products",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const features = Array.from({ length: n }, (_, row) =>
    Array.from({ length: 2 * n }, (_, col) =>
      col === 2 * row ? 1 : col === 2 * row + 1 ? -1 : 0
    )
  );
  return jStat.PCA(features);
};`,
    controls: `export const controls = () => jStat.PCA([[2, 4, 3, 5], [1, 3, 6, 7]]);`,
    probes: [["jStat.dot([B[i]], [B[j]])", "tallyWork(jStat.dot([B[i]], [B[j]]))"]],
    action: "BuildCovarianceRow",
    setup: ["0", "0"],
    step: ["n", "n - i + 1"],
    original: "n * n",
    proposed: "(n * (n + 1)) \\div 2",
    minimum: 2,
    samples: [
      [16, 10],
      [25, 15],
      [36, 21],
      [49, 28],
      [64, 36],
      [81, 45],
      [100, 55],
      [144, 78],
      [256, 136],
      [576, 300],
      [1024, 528],
      [2304, 1176],
      [4096, 2080],
    ],
    fix: "Read the reflected entry for the lower triangle. Keep the dot product on the diagonal and above it. The remaining eigenvalue and projection steps are unchanged.",
    patch: `diff --git a/src/linearalgebra.js b/src/linearalgebra.js
--- a/src/linearalgebra.js
+++ b/src/linearalgebra.js
@@ -917,7 +917,7 @@ jStat.extend({
     for (i = 0; i < m; i++) {
       C[i] = [];
       for (j = 0; j < m; j++) {
-        C[i][j] = (jStat.dot([B[i]], [B[j]])) / (n - 1);
+        C[i][j] = j < i ? C[j][i] : jStat.dot([B[i]], [B[j]]) / (n - 1);
       }
     }
     result = jStat.jacobi(C);
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-regression-inverse",
    file: "src/regression.js",
    line: 137,
    title: "jStat repeats the regression fit's matrix inverse for standard errors",
    summary:
      "`regresst` computes the inverse of the normal matrix to fit the coefficients. It forms and inverts the same matrix again to estimate their standard errors.",
    workload:
      "Fit an intercept and one slope to `n` observations. Count row entries processed by `xtranspxinv`. Each call builds the normal matrix from all `n` observations.",
    calculation:
      "The fit and its standard errors use the same `n` rows. Sharing the inverse sends those rows through the calculation once. The number of predictors stays fixed at two.",
    unit: "observations sent to the inverse calculation",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const rows = Array.from({ length: n }, (_, index) => index);
  const features = jStat(rows.map(value => [1, value]));
  const values = jStat(rows.map(value => [2 * value + value % 3]));
  const fit = jStat.regresst(features, values, 2);
  return [fit.regress.toArray(), fit.stats, fit.anova.r2];
};`,
    controls: `export const controls = () => {
  const predictors = jStat([[1, 3, 0], [1, 1, 1], [1, -2, 1], [1, 2, 3], [1, 4, -1], [1, 1, 7]]);
  const fit = jStat.regresst(predictors, jStat([[0], [7], [4], [5], [3], [8]]), 2);
  return [fit.regress.toArray(), fit.stats, fit.anova.r2];
};`,
    probes: [
      [
        "xtranspxinv: function xtranspxinv(jMatX){",
        "xtranspxinv: function xtranspxinv(jMatX){ tallyWork(0, jMatX.length);",
      ],
    ],
    action: "UseObservation",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Compute the inverse once and use it to form the coefficients and standard errors. Preserve the multiplication order in `regress`.",
    patch: `diff --git a/src/regression.js b/src/regression.js
--- a/src/regression.js
+++ b/src/regression.js
@@ -100,7 +100,9 @@ jStat.extend({
   },
\x20
   regresst: function regresst(jMatX,jMatY,sides){
-    var beta = jStat.regress(jMatX,jMatY);
+    var covar = jStat.xtranspxinv(jMatX);
+    var projection = jStat.matrixmult(jStat(covar), jMatX.transpose());
+    var beta = jStat.matrixmult(projection, jMatY);
\x20
     var compile = {};
     compile.anova = {};
@@ -134,7 +136,6 @@ jStat.extend({
     if (compile.anova.r2adj < 0) compile.anova.r2adj = 0;
\x20
     compile.stats = new Array(jMatX[0].length);
-    var covar = jStat.xtranspxinv(jMatX);
     var sds, ts, ps;
\x20
     for(var i=0; i<beta.length;i++){
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-scalar-zeros",
    file: "src/linearalgebra.js",
    line: 57,
    title: "jStat fills a matrix it discards during scalar multiplication",
    summary:
      "`multiply` allocates a zero matrix before deciding whether the second argument is a scalar. The scalar path calls `map`, which creates its own output.",
    workload: "Scale an `n` by `n` matrix by two. Count calls to the zero initializer.",
    calculation:
      "Initializing the unused square buffer writes `n²` zeros. Detecting the scalar first avoids that initialization. Scaling still multiplies every entry by two.",
    unit: "unused zero initializations",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const matrix = Array.from({ length: n }, (_, row) =>
    Array.from({ length: n }, (_, column) => row === column ? n + 1 : 1)
  );
  return jStat.multiply(matrix, 2);
};`,
    controls: `export const controls = () => [jStat.multiply(2, 4), jStat.multiply([[1, 2]], [[3], [4]]), jStat.multiply([[1, 2]], 0)];`,
    probes: [["function retZero() {", "function retZero() { tallyWork(0); ", "src/core.js"]],
    action: "InitializeRow",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Handle the scalar argument before allocating the matrix product. The matrix and scalar paths still call the same arithmetic operations.",
    patch: `diff --git a/src/linearalgebra.js b/src/linearalgebra.js
--- a/src/linearalgebra.js
+++ b/src/linearalgebra.js
@@ -52,22 +52,22 @@ jStat.extend({
     if (arr.length === undefined && arg.length === undefined) {
       return arr * arg;
     }
-    nrow = arr.length,
-    ncol = arr[0].length,
-    res = jStat.zeros(nrow, nrescols = (isUsable(arg)) ? arg[0].length : ncol),
+    if (!isUsable(arg))
+      return jStat.map(arr, function(value) { return value * arg; });
+    nrow = arr.length;
+    ncol = arr[0].length;
+    nrescols = arg[0].length;
+    res = jStat.zeros(nrow, nrescols);
     rescols = 0;
-    if (isUsable(arg)) {
-      for (; rescols < nrescols; rescols++) {
-        for (row = 0; row < nrow; row++) {
-          sum = 0;
-          for (col = 0; col < ncol; col++)
-          sum += arr[row][col] * arg[col][rescols];
-          res[row][rescols] = sum;
-        }
+    for (; rescols < nrescols; rescols++) {
+      for (row = 0; row < nrow; row++) {
+        sum = 0;
+        for (col = 0; col < ncol; col++)
+        sum += arr[row][col] * arg[col][rescols];
+        res[row][rescols] = sum;
       }
-      return (nrow === 1 && rescols === 1) ? res[0][0] : res;
     }
-    return jStat.map(arr, function(value) { return value * arg; });
+    return (nrow === 1 && rescols === 1) ? res[0][0] : res;
   },
\x20
   // outer([1,2,3],[4,5,6])
`,
  },
  {
    kind: "performance",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-pull-matches",
    file: "lodash.js",
    line: 3882,
    title: "Lodash shifts the entire tail for each matching value",
    summary:
      "When `pull` removes a run of equal values, each call to `splice` moves every remaining item. Removing the first run can write the same final element many times.",
    workload:
      "Remove `n` zeros followed by a single nonzero reading. Count assignments to numeric array positions with a proxy. The splices move `n`, then `n - 1`, down to one element.",
    calculation:
      "Moving the whole suffix after each removal gives `n(n + 1)/2` writes. The only surviving item moves once when the patch fills the first free position.",
    unit: "writes to array positions",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => {
  const makeRows = () => [...Array(n).fill(0), 1];
  const rows = makeRows();
  const removed = lodash.pull(rows, 0);
  return { rows, removed };
};`,
    controls: `export const controls = () => [[0, 0, 1], [0, , 2, 0], [NaN, -0, 1, 0], []].map(rows => {
  const values = lodash.pull(rows, 0);
  return { rows, values };
});`,
    probes: [
      [
        "const rows = makeRows();",
        'const rows = new Proxy(makeRows(), {\n    set(target, key, value, receiver) {\n      if (key !== "length") tallyWork(0);\n      return Reflect.set(target, key, value, receiver);\n    }\n  });',
        "workload.ts",
      ],
    ],
    action: "RemoveZero",
    setup: ["0", "0"],
    step: ["n - i + 1", "IF i = n THEN 1 ELSE 0"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "1",
    minimum: 2,
    samples: [
      [10, 1],
      [15, 1],
      [21, 1],
      [28, 1],
      [36, 1],
      [45, 1],
      [55, 1],
      [78, 1],
      [136, 1],
      [300, 1],
      [528, 1],
      [1176, 1],
      [2080, 1],
    ],
    fix: "Compact the array in one pass when removing a single value. Preserve holes and use Lodash's equality test for `NaN`. Keep the comparator and iteratee paths unchanged.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -3864,6 +3864,20 @@
           length = values.length,
           seen = array;
\x20
+      if (!iteratee && !comparator && length == 1 && isArray(array)) {
+        var target = values[0],
+            write = 0;
+        for (var read = 0; read < array.length; read++) {
+          if (eq(array[read], target)) continue;
+          if (read !== write) {
+            if (read in array) array[write] = array[read];
+            else delete array[write];
+          }
+          write++;
+        }
+        if (write !== array.length) array.length = write;
+        return array;
+      }
       if (array === values) {
         values = copyArray(values);
       }
`,
  },
  {
    kind: "performance",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-sample-one",
    file: "lodash.js",
    line: 2478,
    title: "Lodash copies an entire array to sample one value",
    summary:
      "`sampleSize(values, 1)` copies the array, runs one shuffle step and truncates the copy to one slot. Only one random index contributes to the result.",
    workload:
      "Sample one entry from `n` identical readings. Count reads of numeric positions on the original input. Identical readings keep the result deterministic for every random draw.",
    calculation:
      "Copying the array reads `n` values before the shuffle. Sampling directly needs one read at the chosen index. Both versions draw one random number.",
    unit: "input element reads",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => lodash.sampleSize(Array(n).fill(8), 1);`,
    controls: `export const controls = () => [lodash.sampleSize([], 1), lodash.sampleSize([1], 0), lodash.sampleSize([1], 3), lodash.sampleSize([1, 1], 2)];`,
    probes: [
      [
        "Array(n).fill(8)",
        'new Proxy(Array(n).fill(8), {\n    get(target, key, receiver) {\n      const value = Reflect.get(target, key, receiver);\n      return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n    }\n  })',
        "workload.ts",
      ],
    ],
    action: "SampleIndex",
    setup: ["0", "1"],
    step: ["1", "0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Use the existing single-element sampler when the clamped size is one. It draws an index from the same interval as the first shuffle step.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -2475,7 +2475,10 @@
      * @returns {Array} Returns the random elements.
      */
     function arraySampleSize(array, n) {
-      return shuffleSelf(copyArray(array), baseClamp(n, 0, array.length));
+      var size = baseClamp(n, 0, array.length);
+      if (!size) return [];
+      if (size == 1) return [arraySample(array)];
+      return shuffleSelf(copyArray(array), size);
     }
\x20
     /**
`,
  },
  {
    kind: "performance",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-xor-empty",
    file: "lodash.js",
    line: 4489,
    title: "Lodash keeps subtracting from an empty difference",
    summary:
      "`xor` subtracts the other lists from each candidate list. When the first subtraction removes every candidate, the inner loop keeps calling `baseDifference`.",
    workload:
      "Take the symmetric difference of `n` lists that all contain the same ID. Count calls to `baseDifference`.",
    calculation:
      "The algorithm compares each of the `n` lists with `n − 1` others. Once the first comparison empties a list, no further subtraction can change it. One call per list suffices.",
    unit: "difference calls",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => lodash.xor(...Array.from({ length: n }, () => [42]));`,
    controls: `export const controls = () => [lodash.xor([], [1], [2, 3], [3]), lodash.xorBy([2.1], [2.2], [3.4], Math.floor), lodash.xor([1, 2], [3, 4])];`,
    probes: [
      [
        "function baseDifference(array, values, iteratee, comparator) {",
        "function baseDifference(array, values, iteratee, comparator) { tallyWork(0); ",
      ],
    ],
    action: "SubtractLists",
    setup: ["0", "0"],
    step: ["n - 1", "1"],
    original: "n * (n - 1)",
    proposed: "n",
    minimum: 3,
    samples: [
      [12, 4],
      [20, 5],
      [30, 6],
      [42, 7],
      [56, 8],
      [72, 9],
      [90, 10],
      [132, 12],
      [240, 16],
      [552, 24],
      [992, 32],
      [2256, 48],
      [4032, 64],
    ],
    fix: "Stop comparing a list once it has no remaining values. Further subtractions cannot introduce a value.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -4487,6 +4487,7 @@
         while (++othIndex < length) {
           if (othIndex != index) {
             result[index] = baseDifference(result[index] || array, arrays[othIndex], iteratee, comparator);
+            if (!result[index].length) break;
           }
         }
       }
`,
  },
  {
    kind: "performance",
    name: "lru-cache",
    project: "lru-cache",
    slug: "lru-cache-initial-fill",
    file: "src/index.ts",
    line: 1513,
    title: "lru-cache initializes every key and value slot twice",
    summary:
      "The constructor uses `Array.from` to create dense key and value arrays. Every entry is already `undefined`. Calling `fill(undefined)` immediately writes the same value to each slot again.",
    workload:
      "Construct a cache with room for `n` entries. Count the slots initialized by the two array constructors and their fills. Later insertions and evictions are outside this count.",
    calculation:
      "There are two arrays of length `n`. Initializing both twice writes `4n` values. A single fill of each writes `2n` and keeps the same occupied slots.",
    unit: "slot initializations",
    example: `import { LRUCache } from "./package/src/index.ts";

export const run = (n: number) => {
  const cache = new LRUCache<number, string>({ max: n });
  cache.set(1, "first");
  return [cache.max, cache.size, cache.get(1)];
};`,
    controls: `export const controls = () => {
  const cache = new LRUCache<number, number>({ max: 2 });
  for (const value of [1, 2, 3, 1]) cache.set(value, value * 2);
  return [cache.get(3), cache.has(2), Array.from(cache.entries())];
};`,
    probes: [
      [
        "Array.from({ length: max }).fill(undefined)",
        "tallyItems(Array.from({ length: max }).fill(undefined))",
      ],
      ["Array.from({ length: max })", "tallyItems(Array.from({ length: max }))"],
      [
        "new Array<K | undefined>(max).fill(undefined)",
        "tallyItems(new Array<K | undefined>(max).fill(undefined))",
      ],
      [
        "new Array<V | undefined>(max).fill(undefined)",
        "tallyItems(new Array<V | undefined>(max).fill(undefined))",
      ],
    ],
    action: "FillCacheSlot",
    setup: ["0", "0"],
    step: ["2 * 2", "2"],
    original: "4 * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [16, 8],
      [20, 10],
      [24, 12],
      [28, 14],
      [32, 16],
      [36, 18],
      [40, 20],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
      [192, 96],
      [256, 128],
    ],
    fix: "Allocate the arrays at the requested capacity and fill each one once. Preserve dense arrays so that an empty slot still exists as an own property.",
    patch: `diff --git a/src/index.ts b/src/index.ts
--- a/src/index.ts
+++ b/src/index.ts
@@ -1510,14 +1510,8 @@ export class LRUCache<K extends {}, V extends {}, FC = unknown> {
     this.#hasFetchMethod = !!fetchMethod
\x20
     this.#keyMap = new Map()
-    this.#keyList = Array.from({ length: max }).fill(undefined) as (
-      | K
-      | undefined
-    )[]
-    this.#valList = Array.from({ length: max }).fill(undefined) as (
-      | V
-      | undefined
-    )[]
+    this.#keyList = new Array<K | undefined>(max).fill(undefined)
+    this.#valList = new Array<V | undefined>(max).fill(undefined)
     this.#next = new UintArray(max)
     this.#prev = new UintArray(max)
     this.#head = 0 as Index
`,
  },
  {
    kind: "performance",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-merge-prefix",
    file: "src/interval.js",
    line: 490,
    title: "Luxon copied every completed interval at each gap",
    summary:
      "`Interval.merge` sorts the intervals and combines those that overlap or touch. At each gap, `concat` copies all completed intervals into a new array to add one more.",
    workload:
      "Merge `n + 1` intervals separated by `n` gaps. Count the array slots that `concat` writes at each gap. Exclude the final append.",
    calculation:
      "The first gap writes one slot. The last gap copies `n - 1` earlier intervals and adds one, writing `n` slots. That totals `n(n + 1)/2` writes. Appending once per gap takes `n` writes.",
    unit: "interval slots written",
    example: `import { Interval } from "./package/src/luxon.js";

export const run = (n: number) => {
  const intervals = Array.from({ length: n + 1 }, (_, index) =>
    Interval.fromDateTimes(new Date(3 * index), new Date(3 * index + 1))
  );
  return Interval.merge(intervals).map(part => [+part.start, +part.end]);
};`,
    controls: `export const controls = () => [[], [[10, 18]], [[8, 20], [1, 8], [3, 6], [16, 22], [24, 27]]].map(pairs =>
  Interval.merge(pairs.map(([start, end]) => Interval.fromDateTimes(new Date(start), new Date(end))))
    .map(part => [+part.start, +part.end]));`,
    probes: [
      ["sofar.concat([current])", "tallyItems(sofar.concat([current]))"],
      ["sofar.push(current)", "tallyWork(sofar.push(current))"],
    ],
    action: "CloseInterval",
    setup: ["0", "0"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Append each completed interval to the private array. The reducer never needs an earlier version of the array. Keep the existing sort and the rules for overlapping and adjacent intervals.",
    patch: `diff --git a/src/interval.js b/src/interval.js
--- a/src/interval.js
+++ b/src/interval.js
@@ -487,7 +487,8 @@ export default class Interval {
           } else if (current.overlaps(item) || current.abutsStart(item)) {
             return [sofar, current.union(item)];
           } else {
-            return [sofar.concat([current]), item];
+            sofar.push(current);
+            return [sofar, item];
           }
         },
         [[], null]
`,
  },
  {
    kind: "performance",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-xor-endpoints",
    file: "src/interval.js",
    line: 510,
    title: "Luxon builds two lists of the same interval endpoints",
    summary:
      "`Interval.xor` makes a start and end pair for each interval, then concatenates all the pairs before sorting. The sort needs one list.",
    workload:
      "Pass `n` overlapping intervals to `xor`. Count the endpoint references written into the pairs and the flat array before sorting.",
    calculation:
      "Each interval contributes two references to a pair and two to the flattened array. Filling the flat array directly leaves `2n` writes. The endpoint sort still runs.",
    unit: "endpoint references written",
    example: `import { Interval } from "./package/src/luxon.js";

export const run = (n: number) => {
  const intervals = Array.from({ length: n }, (_, index) =>
    Interval.fromDateTimes(new Date(index), new Date(index + n))
  );
  return Interval.xor(intervals).map(part => [+part.start, +part.end]);
};`,
    controls: `export const controls = () => [[], [[10, 18]], [[8, 20], [1, 8], [3, 6], [16, 22], [24, 27]]].map(pairs =>
  Interval.xor(pairs.map(([start, end]) => Interval.fromDateTimes(new Date(start), new Date(end))))
    .map(part => [+part.start, +part.end]));`,
    probes: [
      [
        '      ends = intervals.map((i) => [\n        { time: i.s, type: "s" },\n        { time: i.e, type: "e" },\n      ]),',
        '      ends = intervals.map((i) => tallyItems([\n        { time: i.s, type: "s" },\n        { time: i.e, type: "e" },\n      ])),',
      ],
      ["Array.prototype.concat(...ends)", "tallyItems(Array.prototype.concat(...ends))"],
      [
        'arr[2 * index] = { time: interval.s, type: "s" }',
        'tallyWork(arr[2 * index] = { time: interval.s, type: "s" })',
      ],
      [
        'arr[2 * index + 1] = { time: interval.e, type: "e" }',
        'tallyWork(arr[2 * index + 1] = { time: interval.e, type: "e" })',
      ],
    ],
    action: "AddEndpoints",
    setup: ["0", "0"],
    step: ["2 + 2", "2"],
    original: "4 * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [16, 8],
      [20, 10],
      [24, 12],
      [28, 14],
      [32, 16],
      [36, 18],
      [40, 20],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
      [192, 96],
      [256, 128],
    ],
    fix: "Write each start and end directly into its final pair of slots. Keep the original order so the stable sort still breaks ties the same way.",
    patch: `diff --git a/src/interval.js b/src/interval.js
--- a/src/interval.js
+++ b/src/interval.js
@@ -506,13 +506,14 @@ export default class Interval {
   static xor(intervals) {
     let start = null,
       currentCount = 0;
-    const results = [],
-      ends = intervals.map((i) => [
-        { time: i.s, type: "s" },
-        { time: i.e, type: "e" },
-      ]),
-      flattened = Array.prototype.concat(...ends),
-      arr = flattened.sort((a, b) => a.time - b.time);
+    const results = [];
+    const arr = new Array(2 * intervals.length);
+    for (let index = 0; index < intervals.length; index++) {
+      const interval = intervals[index];
+      arr[2 * index] = { time: interval.s, type: "s" };
+      arr[2 * index + 1] = { time: interval.e, type: "e" };
+    }
+    arr.sort((a, b) => a.time - b.time);
\x20
     for (const i of arr) {
       currentCount += i.type === "s" ? 1 : -1;
`,
  },
  {
    kind: "performance",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-binomial-factors",
    file: "src/function/probability/combinations.js",
    line: 48,
    title: "Math.js takes the longer product for BigNumber combinations",
    summary:
      "There are `n` ways to pick one item from `n`. Both BigNumber combination functions use a product formula with two equivalent forms. Their branch selects the one with more multiplications.",
    workload:
      "Choose one item from `n` with and without repetition. Count the multiplications in both BigNumber products.",
    calculation:
      "Both formulas give `n` for a choice of one item. The original uses `2(n − 1)` multiplications across the two calls. Symmetry reduces the count to two. BigNumber precision still determines rounding.",
    unit: "BigNumber products",
    example: `import math from "./package/src/defaultInstance.js";

export const run = (n: number) => {
  const total = math.bignumber(n);
  const one = math.bignumber(1);
  return [math.combinations(total, one).toString(),
    math.combinationsWithRep(total, one).toString()];
};`,
    controls: `export const controls = () => [[1, 0], [2, 1], [7, 2], [7, 5], [9, 9], [10, 3]].map(pair => {
  const total = math.bignumber(pair[0]);
  const count = math.bignumber(pair[1]);
  return [math.combinations(total, count).toString(), math.combinationsWithRep(total, count).toString()];
});`,
    probes: [
      ["result.times(k.plus(i))", "tallyWork(result.times(k.plus(i)))"],
      ["result.times(nMinusk.plus(i))", "tallyWork(result.times(nMinusk.plus(i)))"],
      [
        "result.times(k.plus(i))",
        "tallyWork(result.times(k.plus(i)))",
        "src/function/probability/combinationsWithRep.js",
      ],
      [
        "result.times(nMinusOne.plus(i))",
        "tallyWork(result.times(nMinusOne.plus(i)))",
        "src/function/probability/combinationsWithRep.js",
      ],
    ],
    action: "CountFactor",
    setup: ["0", "0"],
    step: ["IF i < n THEN 2 ELSE 0", "IF i = 1 THEN 2 ELSE 0"],
    original: "2 * (n - 1)",
    proposed: "2",
    minimum: 3,
    samples: [
      [6, 2],
      [8, 2],
      [10, 2],
      [12, 2],
      [14, 2],
      [16, 2],
      [18, 2],
      [22, 2],
      [30, 2],
      [46, 2],
      [62, 2],
      [94, 2],
      [126, 2],
    ],
    fix: "Choose the shorter product in each function. The binomial identity holds in exact arithmetic. The tests use integer results within the configured precision. Larger products can round differently.",
    patch: `diff --git a/src/function/probability/combinations.js b/src/function/probability/combinations.js
--- a/src/function/probability/combinations.js
+++ b/src/function/probability/combinations.js
@@ -45,7 +45,7 @@ export const createCombinations = /* #__PURE__ */ factory(name, dependencies, ({
       }
\x20
       result = one
-      if (k.lt(nMinusk)) {
+      if (k.gt(nMinusk)) {
         for (i = one; i.lte(nMinusk); i = i.plus(one)) {
           result = result.times(k.plus(i)).dividedBy(i)
         }
diff --git a/src/function/probability/combinationsWithRep.js b/src/function/probability/combinationsWithRep.js
--- a/src/function/probability/combinationsWithRep.js
+++ b/src/function/probability/combinationsWithRep.js
@@ -63,7 +63,7 @@ export const createCombinationsWithRep = /* #__PURE__ */ factory(name, dependenc
       }
\x20
       result = one
-      if (k.lt(nMinusOne)) {
+      if (k.gt(nMinusOne)) {
         for (i = one; i.lte(nMinusOne); i = i.plus(one)) {
           result = result.times(k.plus(i)).dividedBy(i)
         }
`,
  },
  {
    kind: "performance",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-matrix-dimensions",
    file: "src/function/probability/util/randomMatrix.js",
    line: 9,
    title: "Math.js copies the shape array at every level of a random matrix",
    summary:
      "The helper behind `random` and `randomInt` copies the shape, removes the leading dimension and passes the suffix to each child. Each row in a matrix receives its own identical copy of the column count.",
    workload:
      "Create `n` two by two matrices in one call. Supply a deterministic sequence to the same matrix helper. Count dimension entries copied into slices.",
    calculation:
      "The shape `[n, 2, 2]` contributes `3 + 2n + 2n` copied dimensions across the recursion. A depth index removes all the shape copies. Both paths request `4n` draws.",
    unit: "dimension entries copied",
    example: `import { randomMatrix } from "./package/src/function/probability/util/randomMatrix.js";

export const run = (n: number) => {
  let draw = 0;
  return randomMatrix([n, 2, 2], () => ++draw / (4 * n + 1));
};`,
    controls: `export const controls = () => [[], [3], [0, 2], [2, 0], [3, 2, 1]].map(shape => {
  let value = 0;
  return [randomMatrix(shape, () => ++value), shape, value];
});`,
    probes: [["size.slice(0)", "tallyItems(size.slice(0))"]],
    action: "DrawMatrix",
    setup: ["3", "0"],
    step: ["2 + 2", "0"],
    original: "3 + 4 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [19, 0],
      [23, 0],
      [27, 0],
      [31, 0],
      [35, 0],
      [39, 0],
      [43, 0],
      [51, 0],
      [67, 0],
      [99, 0],
      [131, 0],
      [195, 0],
      [259, 0],
    ],
    fix: "Pass a dimension index as the recursion descends. Read the current length without modifying the input. The same callback supplies the same number of values in row order.",
    patch: `diff --git a/src/function/probability/util/randomMatrix.js b/src/function/probability/util/randomMatrix.js
--- a/src/function/probability/util/randomMatrix.js
+++ b/src/function/probability/util/randomMatrix.js
@@ -4,16 +4,15 @@
  * @param {function} random
  * @returns {Array}
  */
-export function randomMatrix (size, random) {
+export function randomMatrix (size, random, depth = 0) {
   const data = []
-  size = size.slice(0)
-
-  if (size.length > 1) {
-    for (let i = 0, length = size.shift(); i < length; i++) {
-      data.push(randomMatrix(size, random))
+  const length = size[depth]
+  if (depth + 1 < size.length) {
+    for (let i = 0; i < length; i++) {
+      data.push(randomMatrix(size, random, depth + 1))
     }
   } else {
-    for (let i = 0, length = size.shift(); i < length; i++) {
+    for (let i = 0; i < length; i++) {
       data.push(random())
     }
   }
`,
  },
  {
    kind: "performance",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-singleton-partitions",
    file: "src/function/combinatorics/stirlingS2.js",
    line: 108,
    title: "Math.js fills a triangle of Stirling numbers for a known boundary value",
    summary:
      "Splitting `n` elements into `n` nonempty groups has exactly one solution. On a fresh call, `stirlingS2` still fills every earlier row of its recurrence table to return that one.",
    workload:
      "Create a fresh Stirling function for each size. Request `S(n, n)` and count multiplications in the recurrence. Row `m` has `m − 1` such entries below the diagonal. A warm lookup can reuse a previous result.",
    calculation:
      "The recurrence visits 0 through `n − 1` entries below the diagonal in successive rows. That sums to `n(n − 1)/2` multiplications. The only partition into `n` groups consists of singletons.",
    unit: "recurrence multiplications",
    example: `import math from "./package/src/defaultInstance.js";
import { createStirlingS2 } from "./package/src/function/combinatorics/stirlingS2.js";

export const run = (n: number) => {
  const partitions = createStirlingS2(math);
  return partitions(n, n);
};`,
    controls: `export const controls = () => {
  const partitions = createStirlingS2(math);
  return [partitions(0, 0), partitions(4, 2), partitions(3n, 3n),
    partitions(math.bignumber(5), 5).toString(), partitions(6, 4)];
};`,
    probes: [["multiplyScalar(make(i), prev[i])", "tallyWork(multiplyScalar(make(i), prev[i]))"]],
    action: "BuildPartitionRow",
    setup: ["0", "0"],
    step: ["i - 1", "0"],
    original: "(n * (n - 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [6, 0],
      [10, 0],
      [15, 0],
      [21, 0],
      [28, 0],
      [36, 0],
      [45, 0],
      [66, 0],
      [120, 0],
      [276, 0],
      [496, 0],
      [1128, 0],
      [2016, 0],
    ],
    fix: "Recognize the diagonal after validating the arguments and choosing the output type. Use the existing number constructor for the answer. Interior entries still use the recurrence.",
    patch: `diff --git a/src/function/combinatorics/stirlingS2.js b/src/function/combinatorics/stirlingS2.js
--- a/src/function/combinatorics/stirlingS2.js
+++ b/src/function/combinatorics/stirlingS2.js
@@ -98,6 +98,7 @@ export const createStirlingS2 = /* #__PURE__ */ factory(name, dependencies, (
       // outside the range of plain number, safe now to convert:
       n = number(n)
       k = number(k)
+      if (n === k) return make(1)
\x20
       /* See if we already have the value: */
       if (cache[n] && cache[n].length > k) {
`,
  },
  {
    kind: "performance",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-sorted-percentiles",
    file: "src/function/statistics/quantileSeq.js",
    line: 125,
    title: "math.js flattened a sorted sample again for each requested quantile",
    summary:
      "With the sorted flag set, `quantileSeq` needs only one or two entries per quantile. It still flattens the entire sample before each lookup.",
    workload:
      "Ask for `n` evenly spaced quantiles of a sorted column with `n` rows. Count sample entries copied by `flatten`.",
    calculation:
      "The function flattens `n` rows for each of `n` requests. Reusing one flat array reduces the number of entries copied from `n²` to `n`. Each fractional index still requires its own interpolation.",
    unit: "sample entries copied by `flatten`",
    example: `import math from "./package/src/defaultInstance.js";

export const run = (n: number) => {
  const column = Array.from({ length: n }, (_, index) => [index]);
  return math.quantileSeq(column, n, true);
};`,
    controls: `export const controls = () => [
  math.quantileSeq([1, 2, 3], [0, 0.5, 1], true),
  math.quantileSeq([1, 2, 3], 0.75, true),
  math.quantileSeq([[3, 1], [9, 2]], [0, 0.5, 1], false),
  math.quantileSeq([[3, 1], [9, 2]], 3),
];`,
    probes: [
      ["flatten(array)", "tallyItems(flatten(array))"],
      ["flatten(dataArr)", "tallyItems(flatten(dataArr))"],
    ],
    action: "GetQuantile",
    setup: ["0", "size"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [16, 4],
      [25, 5],
      [36, 6],
      [49, 7],
      [64, 8],
      [81, 9],
      [100, 10],
      [144, 12],
      [256, 16],
      [576, 24],
      [1024, 32],
      [2304, 48],
      [4096, 64],
    ],
    fix: "Flatten the sorted sample once per batch, whether the caller supplies a count or a list of probabilities. Keep a separate copy for each selection on unsorted data.",
    patch: `diff --git a/src/function/statistics/quantileSeq.js b/src/function/statistics/quantileSeq.js
--- a/src/function/statistics/quantileSeq.js
+++ b/src/function/statistics/quantileSeq.js
@@ -81,10 +81,11 @@ export const createQuantileSeq = /* #__PURE__ */ factory(name, dependencies, ({
\x20
       const nPlusOne = add(probOrN, 1)
       probArr = []
+      const flat = sorted ? flatten(dataArr) : undefined
\x20
       for (let i = 0; smaller(i, probOrN); i++) {
         const prob = divide(i + 1, nPlusOne)
-        probArr.push(_quantileSeq(dataArr, prob, sorted))
+        probArr.push(_quantileSeq(dataArr, prob, sorted, flat))
       }
\x20
       return isNumber(probOrN) ? probArr : bignumber(probArr)
@@ -106,8 +107,9 @@ export const createQuantileSeq = /* #__PURE__ */ factory(name, dependencies, ({
     // quantileSeq([a, b, c, d, ...], [prob1, prob2, ...][,sorted])
     const probOrNArr = probOrN.valueOf()
     const probArr = []
+    const flat = sorted && probOrNArr.length ? flatten(dataArr) : undefined
     for (let i = 0; i < probOrNArr.length; ++i) {
-      probArr.push(_quantileSeq(dataArr, probOrNArr[i], sorted))
+      probArr.push(_quantileSeq(dataArr, probOrNArr[i], sorted, flat))
     }
     return probArr
   }
@@ -121,8 +123,7 @@ export const createQuantileSeq = /* #__PURE__ */ factory(name, dependencies, ({
    * @return {Number, BigNumber, Unit} prob order quantile
    * @private
    */
-  function _quantileSeq (array, prob, sorted) {
-    const flat = flatten(array)
+  function _quantileSeq (array, prob, sorted, flat = flatten(array)) {
     const len = flat.length
     if (len === 0) {
       throw new Error('Cannot calculate quantile of an empty sequence')
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-diagonal-product",
    file: "src/pseudoInverse.js",
    line: 30,
    title: "ml-matrix multiplies by every zero in a diagonal matrix",
    summary:
      "`pseudoInverse` builds a dense matrix of reciprocal singular values. It uses a full matrix multiplication to scale the rows of the transposed left singular vectors. Only one entry per row can contribute.",
    workload:
      "Take the pseudoinverse of an `n` by `n` diagonal matrix. Count products in the two multiplications after the singular value decomposition. Scaling a whole row takes one product per entry.",
    calculation:
      "Two dense products cost `2n³` scalar multiplications. Direct row scaling costs `n²` and leaves one dense product of cost `n³`. The decomposition precedes both counts.",
    unit: "products after decomposition",
    example: `import { Matrix, pseudoInverse } from "./package/src/index.js";

export const run = (n: number) => {
  const diagonal = Array.from({ length: n }, (_, index) => index + 1);
  return pseudoInverse(Matrix.diag(diagonal)).to2DArray();
};`,
    controls: `export const controls = () => [
  [[1, 2], [3, 4], [5, 6]], [[1, 2, 3], [4, 5, 6]], [[1, 2], [2, 4]], [[0, 0], [0, 0]]
].map(values => pseudoInverse(values).to2DArray());`,
    probes: [
      ["this.get(i, k) * Bcolj[k]", "tallyWork(this.get(i, k) * Bcolj[k])", "src/matrix.js"],
      ["s[i] * scaled.get(i, j)", "tallyWork(s[i] * scaled.get(i, j))"],
    ],
    action: "ScaleRow",
    setup: ["0", "0"],
    step: ["2 * n * n", "n + n * n"],
    original: "2 * n * n * n",
    proposed: "n * n * n + n * n",
    minimum: 2,
    samples: [
      [128, 80],
      [250, 150],
      [432, 252],
      [686, 392],
      [1024, 576],
      [1458, 810],
      [2000, 1100],
      [3456, 1872],
      [8192, 4352],
      [27648, 14400],
      [65536, 33792],
      [221184, 112896],
      [524288, 266240],
    ],
    fix: "Scale each row of the transpose by its reciprocal singular value before the final product. Keep the cutoff for small singular values. This argument assumes finite factors.",
    patch: `diff --git a/src/pseudoInverse.js b/src/pseudoInverse.js
--- a/src/pseudoInverse.js
+++ b/src/pseudoInverse.js
@@ -27,5 +27,11 @@ export function pseudoInverse(matrix, threshold = Number.EPSILON) {
     }
   }
\x20
-  return V.mmul(Matrix.diag(s).mmul(U.transpose()));
+  const scaled = U.transpose();
+  for (let i = 0; i < s.length; i++) {
+    for (let j = 0; j < scaled.columns; j++) {
+      scaled.set(i, j, s[i] * scaled.get(i, j));
+    }
+  }
+  return V.mmul(scaled);
 }
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-dot-flatten",
    file: "src/matrix.js",
    line: 862,
    title: "ml-matrix flattens both operands of a dot product",
    summary:
      "`dot` copies both inputs into flat JavaScript arrays before it multiplies them. When the shapes agree, it can already read corresponding entries at the same coordinates.",
    workload:
      "Take the dot product of two row vectors with `n` entries each. Count numbers copied into temporary arrays before the first multiplication.",
    calculation:
      "Each input contributes `n` values to its own temporary array. Matching shapes allow paired reads in row order. Both versions still perform `n` multiplications.",
    unit: "entries copied into flat arrays",
    example: `import { Matrix } from "./package/src/index.js";

export const run = (n: number) => {
  const left = Matrix.rowVector(Array.from({ length: n }, (_, index) => index));
  return left.dot(Matrix.ones(1, n));
};`,
    controls: `export const controls = () => {
  const matrix = new Matrix([[0.1, 2], [3, -4]]);
  return [matrix.dot(matrix), matrix.dot(Matrix.columnVector([4, 3, 2, 1])), matrix.dot([1, 2, 3, 4])];
};`,
    probes: [["array.push(this.get(i, j))", "tallyWork(array.push(this.get(i, j)))"]],
    action: "ReadVectorPair",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Traverse matching shapes directly in row order. Keep the flat path for plain arrays and matrices whose shapes differ but have the same number of entries.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -859,6 +859,16 @@ export class AbstractMatrix {
   }
\x20
   dot(vector2) {
+    if (AbstractMatrix.isMatrix(vector2) &&
+        this.rows === vector2.rows && this.columns === vector2.columns) {
+      let result = 0;
+      for (let i = 0; i < this.rows; i++) {
+        for (let j = 0; j < this.columns; j++) {
+          result += this.get(i, j) * vector2.get(i, j);
+        }
+      }
+      return result;
+    }
     if (AbstractMatrix.isMatrix(vector2)) vector2 = vector2.to1DArray();
     let vector1 = this.to1DArray();
     if (vector1.length !== vector2.length) {
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-mask-columns",
    file: "src/symmetricMatrix.js",
    line: 148,
    title: "ml-matrix rebuilt every remaining row after each deletion",
    summary:
      "`SymmetricMatrix.applyMask` removes each rejected row and column separately. A column removal allocates a shorter typed array for every remaining row, including rows the next removal will discard.",
    workload:
      "Start with `n + 1` rows and keep the first. Count row arrays allocated for the input and during masking.",
    calculation:
      "Both versions allocate `n + 1` input rows. The successive deletions allocate `n(n + 1)/2` more rows. Selecting the survivor directly allocates one more.",
    unit: "row arrays allocated",
    example: `import { SymmetricMatrix } from "./package/src/index.js";

export const run = (n: number) => {
  const matrix = SymmetricMatrix.ones(n + 1);
  const mask = Array.from({ length: n + 1 }, (_, index) => index === 0);
  return matrix.applyMask(mask).to2DArray();
};`,
    controls: `export const controls = () => [[0, 1, 1], [1, 0, 1], [1, 1, 1], [0, 0, 0]].map(mask => {
  const matrix = new SymmetricMatrix([[1, 2, 3], [2, 4, 5], [3, 5, 6]]);
  return [matrix.applyMask(mask) === matrix, matrix.to2DArray()];
});`,
    probes: [
      ["new Float64Array(nColumns)", "tallyWork(new Float64Array(nColumns))", "src/matrix.js"],
      [
        "new Float64Array(this.columns - 1)",
        "tallyWork(new Float64Array(this.columns - 1))",
        "src/matrix.js",
      ],
    ],
    action: "RemoveSide",
    setup: ["size + 1", "size + 1"],
    step: ["n - i + 1", "IF i = n THEN 1 ELSE 0"],
    original: "n + 1 + (n * (n + 1)) \\div 2",
    proposed: "n + 2",
    minimum: 2,
    samples: [
      [15, 6],
      [21, 7],
      [28, 8],
      [36, 9],
      [45, 10],
      [55, 11],
      [66, 12],
      [91, 14],
      [153, 18],
      [325, 26],
      [561, 34],
      [1225, 50],
      [2145, 66],
    ],
    fix: "Collect the retained indices once. Select those rows and columns into a new matrix and replace the storage inside the original `SymmetricMatrix`. Leave the storage untouched if every mask entry is true.",
    patch: `diff --git a/src/symmetricMatrix.js b/src/symmetricMatrix.js
--- a/src/symmetricMatrix.js
+++ b/src/symmetricMatrix.js
@@ -133,19 +133,12 @@ export class SymmetricMatrix extends AbstractMatrix {
       throw new RangeError('Mask size do not match with matrix size');
     }
\x20
-    // prepare sides to remove from matrix from mask
-    /** @type {number[]} */
-    const sidesToRemove = [];
-    for (const [index, passthroughs] of mask.entries()) {
-      if (passthroughs) continue;
-      sidesToRemove.push(index);
+    const indices = [];
+    for (const [index, keep] of mask.entries()) {
+      if (keep) indices.push(index);
     }
-    // to remove from highest to lowest for no mutation shifting
-    sidesToRemove.reverse();
-
-    // remove sides
-    for (const sideIndex of sidesToRemove) {
-      this.removeCross(sideIndex);
+    if (indices.length !== this.diagonalSize) {
+      this.#matrix = this.#matrix.selection(indices, indices);
     }
\x20
     return this;
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-nipals-score",
    file: "src/dc/nipals.js",
    line: 47,
    title: "ml-matrix copies a score vector before replacing it",
    summary:
      "The NIPALS loop stores a copy of the current score vector for its next convergence check. Each iteration produces a fresh score vector. The loop never mutates the previous one.",
    workload:
      "Run two iterations on `n` observations. Count entries copied by `t.clone()` inside the loop.",
    calculation:
      "Each score vector has `n` entries. Keeping the previous score by reference saves the two snapshots. One private vector of length `n` remains for subtraction.",
    unit: "score entries copied",
    example: `import { NIPALS } from "./package/src/index.js";

export const run = (n: number) => {
  const data = Array.from({ length: n }, (_, index) => [index + 1, index % 3 + 1]);
  const fit = new NIPALS(data, { maxIterations: 2 });
  return [fit.t.to2DArray(), fit.w.to2DArray(), fit.xResidual.to2DArray()];
};`,
    controls: `export const controls = () => {
  const fit = new NIPALS([[1, 2], [2, 3], [4, 5]], { Y: [3, 4, 7] });
  return [fit.t.to2DArray(), fit.s.to2DArray(), fit.yResidual.to2DArray()];
};`,
    probes: [["t.clone()", "tallyWork(t.clone(), t.size)"]],
    action: "SaveScore",
    setup: ["0", "0"],
    step: ["2 + 1", "1"],
    original: "3 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [12, 4],
      [15, 5],
      [18, 6],
      [21, 7],
      [24, 8],
      [27, 9],
      [30, 10],
      [36, 12],
      [48, 16],
      [72, 24],
      [96, 32],
      [144, 48],
      [192, 64],
    ],
    fix: "Retain the current vector itself between iterations. Keep the copy used for subtraction, which mutates its receiver.",
    patch: `diff --git a/src/dc/nipals.js b/src/dc/nipals.js
--- a/src/dc/nipals.js
+++ b/src/dc/nipals.js
@@ -44,7 +44,7 @@ export default class nipals {
       if (counter > 0) {
         diff = t.clone().sub(tOld).pow(2).sum();
       }
-      tOld = t.clone();
+      tOld = t;
\x20
       if (Y) {
         q = Y.transpose().mmul(t).div(t.transpose().mmul(t).get(0, 0));
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-power-square",
    file: "src/matrix.js",
    line: 1016,
    title: "ml-matrix squares the base after the last exponent bit",
    summary:
      "`mpow` computes powers by repeated squaring. On its final iteration it multiplies the result by the current base, then squares that base once more. The loop exits without reading the square.",
    workload:
      "Cube a dense `n` by `n` matrix. Count scalar products in `mmul`. Each matrix multiplication uses `n³` products. The last square costs as much as any of the other three multiplies.",
    calculation:
      "Cubing uses the base, squares it and uses that square. The original squares the base again after consuming the final exponent bit. Skipping this fourth product saves `n³` multiplications.",
    unit: "scalar multiplications",
    example: `import { Matrix } from "./package/src/index.js";

export const run = (n: number) => Matrix.ones(n, n).mpow(3).to2DArray();`,
    controls: `export const controls = () => [0, 1, 2, 4, 5, 9, 10].map(power =>
  new Matrix([[2, 1], [1, 0]]).mpow(power).to2DArray());`,
    probes: [["this.get(i, k) * Bcolj[k]", "tallyWork(this.get(i, k) * Bcolj[k])"]],
    action: "ComputeRow",
    setup: ["0", "0"],
    step: ["4 * n * n", "3 * n * n"],
    original: "4 * n * n * n",
    proposed: "3 * n * n * n",
    minimum: 2,
    samples: [
      [256, 192],
      [500, 375],
      [864, 648],
      [1372, 1029],
      [2048, 1536],
      [2916, 2187],
      [4000, 3000],
      [6912, 5184],
      [16384, 12288],
      [55296, 41472],
      [131072, 98304],
      [442368, 331776],
      [1048576, 786432],
    ],
    fix: "Only square the base when another exponent bit remains. The result still accumulates the same factors in the same order. An exponent of zero still returns the identity.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -1013,7 +1013,7 @@ export class AbstractMatrix {
       if ((e & 1) !== 0) {
         result = result.mmul(bb);
       }
-      bb = bb.mmul(bb);
+      if (e >= 2) bb = bb.mmul(bb);
     }
     return result;
   }
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-self-correlation",
    file: "src/correlation.js",
    line: 17,
    title: "ml-matrix normalizes both copies of the same correlation input",
    summary:
      "Calling `correlation(data)` makes the second argument default to `data`. The function copies both arguments before it notices they represent the same data. It then centers, scales and computes standard deviations twice.",
    workload:
      "Compute the correlation of two columns with `n` rows. Count subtractions of column means during centering. Both columns go through the same centering loop twice.",
    calculation:
      "There are `2n` observations to center across the two columns. Reusing the centered matrix removes the second set of `2n` subtractions. The final correlation product stays the same.",
    unit: "centering subtractions",
    example: `import { correlation } from "./package/src/index.js";

export const run = (n: number) => {
  const data = Array.from({ length: n }, (_, index) => [index, (index + 1) ** 2]);
  return correlation(data).to2DArray();
};`,
    controls: `export const controls = () => {
  const data = [[2, 4], [1, 5], [3, 6]];
  return [correlation(data, { scale: false }).to2DArray(),
    correlation(data, [[1], [2], [3]]).to2DArray(), correlation(data, data).to2DArray(), data];
};`,
    probes: [
      [
        "matrix.set(i, j, matrix.get(i, j) - mean[j])",
        "tallyWork(matrix.set(i, j, matrix.get(i, j) - mean[j]))",
        "src/stat.js",
      ],
    ],
    action: "CenterRow",
    setup: ["0", "0"],
    step: ["2 * 2", "2"],
    original: "4 * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [16, 8],
      [20, 10],
      [24, 12],
      [28, 14],
      [32, 16],
      [36, 18],
      [40, 20],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
      [192, 96],
      [256, 128],
    ],
    fix: "Test for identical inputs before copying. Reuse the private copy and its standard deviations in the existing single-input branch. Continue to process two distinct matrices separately.",
    patch: `diff --git a/src/correlation.js b/src/correlation.js
--- a/src/correlation.js
+++ b/src/correlation.js
@@ -3,9 +3,11 @@ import { isAnyArray } from 'is-any-array';
 import Matrix from './matrix';
\x20
 export function correlation(xMatrix, yMatrix = xMatrix, options = {}) {
+  let yIsSame = xMatrix === yMatrix;
   xMatrix = new Matrix(xMatrix);
-  let yIsSame = false;
-  if (
+  if (yIsSame) {
+    yMatrix = xMatrix;
+  } else if (
     typeof yMatrix === 'object' &&
     !Matrix.isMatrix(yMatrix) &&
     !isAnyArray(yMatrix)
`,
  },
  {
    kind: "performance",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-select-bits",
    file: "bit-set.js",
    line: 213,
    title: "Mnemonist tests individual bits in words it can skip",
    summary:
      "Finding the position of the requested set bit scans each nonempty word one bit at a time. Many words contain too few set bits to reach that position. The library already has a function that counts the set bits in a whole word.",
    workload:
      "Set the first bit of each of `n` consecutive words and select the last set bit. Count single bit tests in `select`.",
    calculation:
      "The original tests `32(n − 1) + 1` individual bits. Counting the set bits in each earlier word leaves a single individual bit test in the final word. The model counts those tests separately from word operations.",
    unit: "individual bit tests",
    example: `import BitSet from "./package/bit-set.js";
import BitVector from "./package/bit-vector.js";

export const run = (n: number) => {
  const bits = new BitSet(32 * n);
  for (let word = 0; word < n; word++) bits.set(32 * word);
  return bits.select(n);
};`,
    controls: `export const controls = () => [BitSet, BitVector].map(Structure => {
  const bits = new Structure(99);
  for (const index of [1, 2, 31, 32, 42, 63, 64, 96, 98]) bits.set(index);
  return Array.from({ length: 11 }, (_, index) => bits.select(index));
});`,
    probes: [
      ["(byte >> j) & 1", "tallyWork((byte >> j) & 1)"],
      ["(byte >> j) & 1", "tallyWork((byte >> j) & 1)", "bit-vector.js"],
    ],
    action: "CheckBitWord",
    setup: ["0", "0"],
    step: ["IF i < n THEN 32 ELSE 1", "IF i = n THEN 1 ELSE 0"],
    original: "32 * (n - 1) + 1",
    proposed: "1",
    minimum: 2,
    samples: [
      [97, 1],
      [129, 1],
      [161, 1],
      [193, 1],
      [225, 1],
      [257, 1],
      [289, 1],
      [353, 1],
      [481, 1],
      [737, 1],
      [993, 1],
      [1505, 1],
      [2017, 1],
    ],
    fix: "Count the set bits in each full word before the last. If the target lies beyond the word, advance by 32 positions. This trades 32 bit tests for one population count per skipped word. Keep the existing scan for the word containing the target and for partial words.",
    patch: `diff --git a/bit-set.js b/bit-set.js
--- a/bit-set.js
+++ b/bit-set.js
@@ -208,7 +208,14 @@ BitSet.prototype.select = function(r) {
     if (i === l - 1)
       b = this.length % 32 || 32;
\x20
-    // TODO: popcount should speed things up here
+    if (i < l - 1) {
+      var count = bitwise.table8Popcount(byte);
+      if (c + count < r) {
+        c += count;
+        p += 32;
+        continue;
+      }
+    }
\x20
     for (var j = 0; j < b; j++, p++) {
       c += (byte >> j) & 1;
diff --git a/bit-vector.js b/bit-vector.js
--- a/bit-vector.js
+++ b/bit-vector.js
@@ -379,7 +379,14 @@ BitVector.prototype.select = function(r) {
     if (i === l - 1)
       b = this.length % 32 || 32;
\x20
-    // TODO: popcount should speed things up here
+    if (i < l - 1) {
+      var count = bitwise.table8Popcount(byte);
+      if (c + count < r) {
+        c += count;
+        p += 32;
+        continue;
+      }
+    }
\x20
     for (var j = 0; j < b; j++, p++) {
       c += (byte >> j) & 1;
`,
  },
  {
    kind: "performance",
    name: "moment",
    project: "Moment.js",
    slug: "moment-era-midnight",
    file: "src/lib/units/era.js",
    line: 145,
    title: "Moment computes the same midnight for each era it tests",
    summary:
      "Moment clones a date and rounds it to the beginning of the day inside its era lookup loop. The date stays the same as the loop moves between eras.",
    workload:
      "Define `n` consecutive one-day eras and request the name for the last day. Count the calls that truncate the date during the lookup.",
    calculation:
      "The lookup examines every era because the last era matches. The date stays fixed throughout, so a single conversion can supply all `n` comparisons.",
    unit: "midnight conversions",
    example: `import moment from "./package/src/moment.js";

export const run = (n: number) => {
  const eras = Array.from({ length: n }, (_, index) => ({
    name: "Era " + index, abbr: "E" + index, narrow: String(index), offset: 1,
    since: Date.UTC(2020, 0, index + 1), until: Date.UTC(2020, 0, index + 2) - 1
  }));
  moment.defineLocale("periods", { eras });
  const label = moment.utc(Date.UTC(2020, 0, n, 12)).eraName();
  moment.locale("en");
  moment.defineLocale("periods", null);
  return label;
};`,
    controls: `export const controls = () => ["2025-01-01", "0001-01-01", "0000-01-01"].map(text => {
  const date = moment.utc(text);
  return [date.eraName(), date.eraAbbr(), date.eraNarrow(), date.eraYear()];
});`,
    probes: [
      ["this.clone().startOf('day').valueOf()", "tallyWork(this.clone().startOf('day').valueOf())"],
    ],
    action: "CheckEra",
    setup: ["0", "1"],
    step: ["1", "0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Move the conversion before the loop in the name, abbreviation, narrow label and year lookups. All four functions test the same timestamp against each era's boundaries.",
    patch: `diff --git a/src/lib/units/era.js b/src/lib/units/era.js
--- a/src/lib/units/era.js
+++ b/src/lib/units/era.js
@@ -138,12 +138,9 @@ export function localeErasConvertYear(era, year) {
 export function getEraName() {
     var i,
         l,
-        val,
-        eras = this.localeData().eras();
-    for (i = 0, l = eras.length; i < l; ++i) {
-        // truncate time
+        eras = this.localeData().eras(),
         val = this.clone().startOf('day').valueOf();
-
+    for (i = 0, l = eras.length; i < l; ++i) {
         if (eras[i].since <= val && val <= eras[i].until) {
             return eras[i].name;
         }
@@ -158,12 +155,9 @@ export function getEraName() {
 export function getEraNarrow() {
     var i,
         l,
-        val,
-        eras = this.localeData().eras();
-    for (i = 0, l = eras.length; i < l; ++i) {
-        // truncate time
+        eras = this.localeData().eras(),
         val = this.clone().startOf('day').valueOf();
-
+    for (i = 0, l = eras.length; i < l; ++i) {
         if (eras[i].since <= val && val <= eras[i].until) {
             return eras[i].narrow;
         }
@@ -178,12 +172,9 @@ export function getEraNarrow() {
 export function getEraAbbr() {
     var i,
         l,
-        val,
-        eras = this.localeData().eras();
-    for (i = 0, l = eras.length; i < l; ++i) {
-        // truncate time
+        eras = this.localeData().eras(),
         val = this.clone().startOf('day').valueOf();
-
+    for (i = 0, l = eras.length; i < l; ++i) {
         if (eras[i].since <= val && val <= eras[i].until) {
             return eras[i].abbr;
         }
@@ -199,14 +190,11 @@ export function getEraYear() {
     var i,
         l,
         dir,
-        val,
-        eras = this.localeData().eras();
+        eras = this.localeData().eras(),
+        val = this.clone().startOf('day').valueOf();
     for (i = 0, l = eras.length; i < l; ++i) {
         dir = eras[i].since <= eras[i].until ? +1 : -1;
\x20
-        // truncate time
-        val = this.clone().startOf('day').valueOf();
-
         if (
             (eras[i].since <= val && val <= eras[i].until) ||
             (eras[i].until <= val && val <= eras[i].since)
`,
  },
  {
    kind: "performance",
    name: "moment",
    project: "Moment.js",
    slug: "moment-perfect-format",
    file: "src/lib/create/from-string-and-array.js",
    line: 34,
    title: "Moment tries every remaining format after a perfect match",
    summary:
      "Moment scores candidate date formats by unused tokens and leftover characters. Both penalties are nonnegative. Once a valid format scores zero, no later candidate can beat it.",
    workload:
      "Parse one ISO date with `n` candidate formats. The first format consumes the entire date. Count calls to the single-format parser, including candidates the scoring loop later discards.",
    calculation:
      "The score adds penalties for unconsumed characters and unused tokens. Neither penalty can be negative. The first valid candidate scores zero, so the remaining `n − 1` parses cannot improve the result.",
    unit: "candidate parses",
    example: `import moment from "./package/src/moment.js";

export const run = (n: number) => {
  const formats = Array.from({ length: n }, (_, index) =>
    index === 0 ? "YYYY-MM-DD" : "[batch " + index + "] YYYY-MM-DD"
  );
  const result = moment("2025-06-04", formats, true);
  return [result.format("YYYY-MM-DD"), result.creationData().format, result.parsingFlags().score];
};`,
    controls: `export const controls = () => ["2023-02-29", "10/06/2024", "2025-08-03"].map(text => {
  const date = moment(text, ["YYYY-MM-DD", "DD/MM/YYYY", "YYYY-DD-MM"], true);
  return [date.isValid(), date.creationData().format, date.valueOf()];
});`,
    probes: [
      ["configFromStringAndFormat(tempConfig)", "tallyWork(configFromStringAndFormat(tempConfig))"],
    ],
    action: "TryFormat",
    setup: ["0", "0"],
    step: ["1", "IF i = 1 THEN 1 ELSE 0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Stop on a valid zero score. Keep looking after an invalid parse, even if its score is zero. The original comparison already favors the first equally good valid format.",
    patch: `diff --git a/src/lib/create/from-string-and-array.js b/src/lib/create/from-string-and-array.js
--- a/src/lib/create/from-string-and-array.js
+++ b/src/lib/create/from-string-and-array.js
@@ -63,6 +63,7 @@ export function configFromStringAndArray(config) {
                 bestMoment = tempConfig;
             }
         }
+        if (validFormatFound && currentScore === 0) break;
     }
\x20
     extend(config, bestMoment || tempConfig);
`,
  },
  {
    kind: "performance",
    name: "p-queue",
    project: "p-queue",
    slug: "p-queue-urgent-prepend",
    file: "source/priority-queue.ts",
    line: 86,
    title: "p-queue moves the queue twice to refill the first slot",
    summary:
      "After a dequeue, the priority queue leaves a free slot before the first live job. When a new job outranks every waiting job, the queue first compacts the list, then shifts every job back to insert at the front.",
    workload:
      "Start with `n + 1` ordinary jobs. Repeat `n` times, removing the front job and adding one urgent job. Count writes to numbered queue slots, including setup. Each compaction moves `n` live jobs and each insertion moves them back.",
    calculation:
      "Filling the queue costs `n + 1` writes. Each replacement costs `2n + 2` writes when the queue moves twice. Reusing the slot takes two writes, one to clear it and one to refill it.",
    unit: "queue slot writes",
    example: `import PriorityQueue from "./package/source/priority-queue.ts";

export const run = async (n: number) => {
  const queue = new PriorityQueue();
  for (let index = 0; index <= n; index++) queue.enqueue(async () => index);
  const started = [];
  for (let index = 0; index < n; index++) {
    started.push(await queue.dequeue()?.());
    queue.enqueue(async () => n + index + 1, { priority: 10 });
  }
  const jobs = [...queue.filter({ priority: 10 }), ...queue.filter({ priority: 0 })];
  return [started, await Promise.all(jobs.map(run => run()))];
};`,
    controls: `export const controls = async () => {
  const queue = new PriorityQueue();
  [4, 2, 2, 0].forEach((priority, index) => queue.enqueue(async () => index, { priority }));
  queue.dequeue();
  queue.enqueue(async () => 12, { priority: 2 });
  queue.enqueue(async () => 13, { priority: 3 });
  const order = [];
  while (queue.size > 0) order.push(await queue.dequeue()?.());
  return order;
};`,
    probes: [
      [
        "\treadonly #queue: Array<PriorityQueueOptions & {run: RunFunction} | undefined> = [];",
        '\treadonly #queue: Array<PriorityQueueOptions & {run: RunFunction} | undefined> = new Proxy([], {\n\t\tset(target, key, value, receiver) {\n\t\t\tif (key !== "length") tallyWork(0);\n\t\t\treturn Reflect.set(target, key, value, receiver);\n\t\t}\n\t});',
      ],
    ],
    action: "ReplaceJob",
    setup: ["size + 1", "size + 1"],
    step: ["2 * (n + 1)", "2"],
    original: "2 * n * n + 3 * n + 1",
    proposed: "3 * n + 1",
    minimum: 2,
    samples: [
      [45, 13],
      [66, 16],
      [91, 19],
      [120, 22],
      [153, 25],
      [190, 28],
      [231, 31],
      [325, 37],
      [561, 49],
      [1225, 73],
      [2145, 97],
      [4753, 145],
      [8385, 193],
    ],
    fix: "Put a strictly higher priority job into the free slot and move the head back. Equal priorities still use the normal insertion order. The model counts indexed writes, independent of how the engine moves a continuous block.",
    patch: `diff --git a/source/priority-queue.ts b/source/priority-queue.ts
--- a/source/priority-queue.ts
+++ b/source/priority-queue.ts
@@ -82,6 +82,12 @@ export default class PriorityQueue implements Queue<RunFunction, PriorityQueueOp
\x20			return;
\x20		}
\x20
+		const first = this.#queue[this.#head];
+		if (this.#head > 0 && first?.priority !== undefined && priority > first.priority) {
+			this.#queue[--this.#head] = element;
+			return;
+		}
+
\x20		// Binary insertion must run on the live sorted range only.
\x20		this.#compact();
\x20		// Equal priorities compare as \`0\` first, because \`Infinity - Infinity\` is \`NaN\`.
`,
  },
  {
    kind: "performance",
    name: "radash",
    project: "Radash",
    slug: "radash-assign-copies",
    file: "src/object.ts",
    line: 280,
    title: "Radash rebuilt the result of assign for every field",
    summary:
      "For each field, `assign` copies every field it has merged so far into a new record. Even a flat set of options takes quadratic work.",
    workload:
      "Start with an empty record and apply `n` numeric options. Count the fields written to output records during the reduction. The last step alone writes all `n` fields.",
    calculation:
      "The reduction writes `1 + 2 + … + n` fields, or `n(n + 1)/2` in total. Collecting entries first lets the function write each of the `n` output fields once.",
    unit: "output fields written",
    example: `import { assign } from "./package/src/object.ts";

export const run = (n: number) => {
  const options = Array.from({ length: n }, (_, index) => [\`option\${index}\`, index]);
  return assign({}, Object.fromEntries(options));
};`,
    controls: `export const controls = () => assign({ options: { a: 1, b: 2 } }, { options: { b: 3 } });`,
    probes: [
      ["...acc,", "...tallyWork(acc, Object.keys(acc).length + 1),"],
      ["      key,\n      isObject(", "      tallyWork(key),\n      isObject("],
    ],
    action: "AssignField",
    setup: ["0", "0"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Resolve each entry once and build the result with `Object.fromEntries`. Keep the recursive call for nested options.",
    patch: `diff --git a/src/object.ts b/src/object.ts
--- a/src/object.ts
+++ b/src/object.ts
@@ -274,19 +274,12 @@ export const assign = <X extends Record<string | symbol | number, any>>(
 ): X => {
   if (!initial || !override) return initial ?? override ?? {}
\x20
-  return Object.entries({ ...initial, ...override }).reduce(
-    (acc, [key, value]) => {
-      return {
-        ...acc,
-        [key]: (() => {
-          if (isObject(initial[key])) return assign(initial[key], value)
-          // if (isArray(value)) return value.map(x => assign)
-          return value
-        })()
-      }
-    },
-    {} as X
-  )
+  return Object.fromEntries(
+    Object.entries({ ...initial, ...override }).map(([key, value]) => [
+      key,
+      isObject(initial[key]) ? assign(initial[key], value) : value
+    ])
+  ) as X
 }
\x20
 /**
`,
  },
  {
    kind: "performance",
    name: "radash",
    project: "Radash",
    slug: "radash-merge-search",
    file: "src/array.ts",
    line: 425,
    title: "Radash rescans the second list for each merge key",
    summary:
      "`merge` searches the list of replacements from the start for each row. Merging two disjoint sets of IDs compares every pair.",
    workload: "Merge two lists of `n` records with disjoint IDs. Count key extractions.",
    calculation:
      "The nested search compares `n²` pairs, with two key extractions per pair. Building the index extracts `n` keys. Querying it extracts another `n`.",
    unit: "key extractions",
    example: `import { merge } from "./package/src/array.ts";

export const run = (n: number) => {
  const rows = Array.from({ length: n }, (_, id) => ({ id }));
  const updates = rows.map(row => ({ id: row.id + n }));
  return merge(rows, updates, row => row.id);
};`,
    controls: `export const controls = () => merge([{ id: 1 }, { id: NaN }, { id: 2 }], [{ id: 1, rev: 2 }, { id: 1, rev: 3 }, { id: NaN, rev: 4 }], row => row.id);`,
    probes: [
      ["matcher(r)", "tallyWork(matcher(r))"],
      ["matcher(o)", "tallyWork(matcher(o))"],
      ["matcher(item)", "tallyWork(matcher(item))"],
    ],
    action: "MatchRecord",
    setup: ["0", "size"],
    step: ["2 * n", "1"],
    original: "2 * n * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [32, 8],
      [50, 10],
      [72, 12],
      [98, 14],
      [128, 16],
      [162, 18],
      [200, 20],
      [288, 24],
      [512, 32],
      [1152, 48],
      [2048, 64],
      [4608, 96],
      [8192, 128],
    ],
    fix: "Index the first replacement for each key. Keep the first duplicate and skip `NaN` because the original comparison uses strict equality. This trades extra storage for fewer calls and assumes a pure selector.",
    patch: `diff --git a/src/array.ts b/src/array.ts
--- a/src/array.ts
+++ b/src/array.ts
@@ -421,10 +421,14 @@ export const merge = <T>(
   if (!others) return root
   if (!root) return []
   if (!matcher) return root
-  return root.reduce((acc, r) => {
-    const matched = others.find(o => matcher(r) === matcher(o))
-    if (matched) acc.push(matched)
-    else acc.push(r)
+  if (!root.length || !others.length) return root.filter(() => true)
+  const first = new Map<unknown, T>()
+  for (const item of others) {
+    const key = matcher(item)
+    if (!Number.isNaN(key) && !first.has(key)) first.set(key, item)
+  }
+  return root.reduce((acc, item) => {
+    acc.push(first.get(matcher(item)) || item)
     return acc
   }, [] as T[])
 }
`,
  },
  {
    kind: "performance",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-intersection-buffer",
    file: "source/intersection.js",
    line: 31,
    title: "Ramda stores every match before removing duplicates",
    summary:
      "`intersection` builds an array of all matching items and passes it to `uniq`. When a category repeats, the temporary array can be much larger than the result.",
    workload:
      "Intersect a single category with `n` rows in that category. Count entries in the intermediate match array and the final array. Only one distinct value survives.",
    calculation:
      "All `n` candidates match, so filtering writes `n` entries before deduplication writes one. Checking uniqueness while collecting matches writes only the first one.",
    unit: "match entries written",
    example: `import intersection from "./package/source/intersection.js";

export const run = (n: number) => intersection(["paid"], Array(n).fill("paid"));`,
    controls: `export const controls = () => intersection([0, -0, NaN, { a: 1 }], [{ a: 1 }, 0, NaN, NaN, -0, 2]);`,
    probes: [
      [
        "uniq(_filter(toKeep.has.bind(toKeep), list2))",
        "tallyItems(uniq(tallyItems(_filter(toKeep.has.bind(toKeep), list2))))",
      ],
      ["result.push(item)", "tallyWork(result.push(item))"],
    ],
    action: "CollectMatch",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN 2 ELSE 1", "IF i = 1 THEN 1 ELSE 0"],
    original: "n + 1",
    proposed: "1",
    minimum: 2,
    samples: [
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [11, 1],
      [13, 1],
      [17, 1],
      [25, 1],
      [33, 1],
      [49, 1],
      [65, 1],
    ],
    fix: "Test membership and uniqueness in one loop. Use Ramda's own sets to preserve its equality rules and keep the order of the second list.",
    patch: `diff --git a/source/intersection.js b/source/intersection.js
--- a/source/intersection.js
+++ b/source/intersection.js
@@ -1,7 +1,5 @@
 import _curry2 from './internal/_curry2.js';
-import _filter from './internal/_filter.js';
 import _Set from './internal/_Set.js';
-import uniq from './uniq.js';
\x20
\x20
 /**
@@ -28,6 +26,14 @@ var intersection = _curry2(function intersection(list1, list2) {
     toKeep.add(list1[i]);
   }
\x20
-  return uniq(_filter(toKeep.has.bind(toKeep), list2));
+  var seen = new _Set();
+  var result = [];
+  for (var index = 0; index < list2.length; index += 1) {
+    var item = list2[index];
+    if (toKeep.has(item) && seen.add(item)) {
+      result.push(item);
+    }
+  }
+  return result;
 });
 export default intersection;
`,
  },
  {
    kind: "performance",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-partition-predicates",
    file: "source/partition.js",
    line: 30,
    title: "Ramda runs the partition predicate twice per element",
    summary:
      "`partition` runs `filter` and `reject` independently. Both calls classify every array element, even though the first pass already decides which group gets each value.",
    workload:
      "Separate `n` readings into even and odd groups with a pure predicate. Count calls to that predicate across both groups.",
    calculation:
      "The two groups use complementary tests. Running each test separately costs `2n` calls. Sending each reading to a group after its first test takes `n` calls.",
    unit: "predicate calls",
    example: `import partition from "./package/source/partition.js";

export const run = (n: number) => partition(value => value % 2 === 0, Array.from({ length: n }, (_, index) => index));`,
    controls: `export const controls = () => [partition(Boolean, { a: 1, b: 0 }), partition(Boolean)([0, , 1, false, true]), partition(Boolean, [])];`,
    probes: [["value % 2 === 0", "tallyWork(value % 2 === 0)", "workload.ts"]],
    action: "ClassifyItem",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Visit arrays once and append each item to its group. Keep the existing filter and reject dispatch for other inputs. Code that relies on predicate side effects would see fewer calls.",
    patch: `diff --git a/source/partition.js b/source/partition.js
--- a/source/partition.js
+++ b/source/partition.js
@@ -1,3 +1,5 @@
+import _curry2 from './internal/_curry2.js';
+import _isArray from './internal/_isArray.js';
 import filter from './filter.js';
 import juxt from './juxt.js';
 import reject from './reject.js';
@@ -27,5 +29,14 @@ import reject from './reject.js';
  *      R.partition(R.includes('s'), { a: 'sss', b: 'ttt', foo: 'bars' });
  *      // => [ { a: 'sss', foo: 'bars' }, { b: 'ttt' }  ]
  */
-var partition = juxt([filter, reject]);
+var partitionOther = juxt([filter, reject]);
+var partition = _curry2(function(pred, list) {
+  if (!_isArray(list)) {return partitionOther(pred, list);}
+  var groups = [[], []];
+  for (var idx = 0, len = list.length; idx < len; idx += 1) {
+    var item = list[idx];
+    groups[pred(item) ? 0 : 1].push(item);
+  }
+  return groups;
+});
 export default partition;
`,
  },
  {
    kind: "performance",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-swap-copies",
    file: "source/swap.js",
    line: 35,
    title: "Ramda joins five arrays to swap two elements",
    summary:
      "`swap` clones the input and then reconstructs the list with five calls to `concat`. A pair of assignments to the clone suffices.",
    workload:
      "Exchange the first and last elements of a list of length `n`. Count slots in the initial copy and each concatenation result. The five results have lengths 0, 1, `n - 1`, `n` and `n`.",
    calculation:
      "The five concatenations write `3n` slots in addition to the `n` for the initial copy. Swapping in that copy leaves only `n` copied slots. The two element assignments are separate from copying.",
    unit: "copy and concatenation slots",
    example: `import swap from "./package/source/swap.js";

export const run = (n: number) => swap(0, -1, Array.from({ length: n }, (_, index) => index));`,
    controls: `export const controls = () => [swap(0, 1, [1, , 3]), swap(-1, 1, 'abcd'), swap(1, 2, [1, 2]), swap(-1, 0, [2, 3, 4])];`,
    probes: [
      ["list.slice()", "tallyItems(list.slice())"],
      [
        "[]\n    .concat(result.slice(0, positiveMin))\n    .concat([result[positiveMax]])\n    .concat(result.slice(positiveMin + 1, positiveMax))\n    .concat([result[positiveMin]])\n    .concat(result.slice(positiveMax + 1, length))",
        "tallyItems(tallyItems(tallyItems(tallyItems(tallyItems([].concat(result.slice(0, positiveMin))).concat([result[positiveMax]])).concat(result.slice(positiveMin + 1, positiveMax))).concat([result[positiveMin]])).concat(result.slice(positiveMax + 1, length)))",
      ],
    ],
    action: "CopySlot",
    setup: ["size", "size"],
    step: ["IF i = 1 THEN 4 ELSE IF i = n THEN 2 ELSE 3", "0"],
    original: "4 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [16, 4],
      [20, 5],
      [24, 6],
      [28, 7],
      [32, 8],
      [36, 9],
      [40, 10],
      [48, 12],
      [64, 16],
      [96, 24],
      [128, 32],
      [192, 48],
      [256, 64],
    ],
    fix: "Swap the two values in the private array. Leave the existing string path and unusual indices alone.",
    patch: `diff --git a/source/swap.js b/source/swap.js
--- a/source/swap.js
+++ b/source/swap.js
@@ -31,6 +31,14 @@ var swapList = function(indexA, indexB, list) {
   if (positiveIndexB < 0 || positiveIndexB > length) {return result;}
   if (positiveIndexA === positiveIndexB) {return result;}
\x20
+  if (_isArray(result) && positiveMax < length &&
+      positiveMin % 1 === 0 && positiveMax % 1 === 0) {
+    var first = result[positiveMin];
+    result[positiveMin] = result[positiveMax];
+    result[positiveMax] = first;
+    return result;
+  }
+
   result = []
     .concat(result.slice(0, positiveMin))
     .concat([result[positiveMax]])
`,
  },
  {
    kind: "performance",
    name: "@reduxjs/toolkit",
    project: "Redux Toolkit",
    slug: "reduxjs-toolkit-batch-inserts",
    file: "packages/toolkit/src/entities/sorted_state_adapter.ts",
    line: 246,
    title: "Redux Toolkit shifts sorted entities for every incoming item",
    summary:
      "Adding a batch to a nonempty sorted collection calls `insert` for every item. Binary search finds the insertion point, but each splice still shifts everything that follows it.",
    workload:
      "Start with `n` entities. Add `n` lower scores from highest to lowest. Count writes to numbered slots in the temporary array, including the initial copy, insertions and the final sort. Every insertion goes to the front.",
    calculation:
      "Copying the old rows costs `n` writes. Front insertions then write `n + 1` through `2n` slots. The patch writes `2n` slots while collecting rows and `2n` when sorting them.",
    unit: "temporary array writes",
    example: `import { createSortedStateAdapter } from "./package/packages/toolkit/src/entities/sorted_state_adapter.ts";

const adapter = createSortedStateAdapter(
  (item: { id: number, score: number }) => item.id,
  (left, right) => left.score - right.score,
);
const populate = (ids: number[]) => ({
  ids,
  entities: Object.fromEntries(ids.map(id => [id, { id, score: id }])),
});

export const run = (n: number) => {
  const state = populate(Array.from({ length: n }, (_, index) => n + index));
  const earlier = Array.from({ length: n }, (_, index) => ({
    id: n - index - 1, score: n - index - 1,
  }));
  return adapter.addMany(state, earlier);
};`,
    controls: `export const controls = () => {
  const first = { id: 4, score: 2 };
  const incoming = [first, { id: 5, score: 1 }, { id: 6, score: 1 }];
  return [adapter.addMany(populate([]), incoming),
    adapter.setMany(populate([1, 2]), incoming),
    adapter.addMany(populate([1, 2, 3]), [first]),
    adapter.addMany(populate([1]), [...incoming, first])];
};`,
    probes: [
      [
        "    let sortedEntities: T[] = []",
        "    let sortedEntities: T[] = new Proxy([], {\n      set(target, key, value, receiver) {\n        if (key !== 'length') tallyWork(0)\n        return Reflect.set(target, key, value, receiver)\n      }\n    })",
      ],
    ],
    action: "InsertEntity",
    setup: ["size", "size"],
    step: ["n + i", "IF i = n THEN 1 + 2 * n ELSE 1"],
    original: "n * (n + 2) + (n * (n - 1)) \\div 2",
    proposed: "4 * n",
    minimum: 2,
    samples: [
      [30, 16],
      [45, 20],
      [63, 24],
      [84, 28],
      [108, 32],
      [135, 36],
      [165, 40],
      [234, 48],
      [408, 64],
      [900, 96],
      [1584, 128],
      [3528, 192],
      [6240, 256],
    ],
    fix: "Append and sort once when a batch is at least as large as the existing collection. A stable sort keeps existing items before incoming ties. Keep binary insertion for individual items and small batches.",
    patch: `diff --git a/packages/toolkit/src/entities/sorted_state_adapter.ts b/packages/toolkit/src/entities/sorted_state_adapter.ts
--- a/packages/toolkit/src/entities/sorted_state_adapter.ts
+++ b/packages/toolkit/src/entities/sorted_state_adapter.ts
@@ -236,12 +236,15 @@ export function createSortedStateAdapter<T, Id extends EntityId>(
       }
     }
     const wasPreviouslyEmpty = sortedEntities.length === 0
+    const sortBatch = addedItems.length > 1 && addedItems.length >= sortedEntities.length
\x20
     // Insert/overwrite all new/updated
     for (const item of addedItems) {
       stateEntities[selectId(item)] = item
\x20
-      if (!wasPreviouslyEmpty) {
+      if (sortBatch && !wasPreviouslyEmpty) {
+        sortedEntities.push(item)
+      } else if (!wasPreviouslyEmpty) {
         // Binary search insertion generally requires fewer comparisons
         insert(sortedEntities, item, comparer)
       }
@@ -250,7 +253,7 @@ export function createSortedStateAdapter<T, Id extends EntityId>(
     if (wasPreviouslyEmpty) {
       // All we have is the incoming values, sort them
       sortedEntities = addedItems.slice().sort(comparer)
-    } else if (appliedUpdates) {
+    } else if (appliedUpdates || sortBatch) {
       // We should have a _mostly_-sorted array already
       sortedEntities.sort(comparer)
     }
`,
  },
  {
    kind: "performance",
    name: "@reduxjs/toolkit",
    project: "Redux Toolkit",
    slug: "reduxjs-toolkit-rename-positions",
    file: "packages/toolkit/src/entities/sorted_state_adapter.ts",
    line: 168,
    title: "Renaming sorted entities searches the ID list for every change",
    summary:
      "Each ID change in `updateMany` searches the array from the start. The reducer already knows which changes belong to each entity. It still scans the same ID prefixes over and over.",
    workload:
      "Rename `n` distinct entities in the order of their old IDs. Count numbered ID reads to locate the old positions.",
    calculation:
      "The searches read `n(n + 1)/2` ID slots in total. A pass through the IDs builds the position map in `n` reads. Later lookups use that map.",
    unit: "ID reads to find positions",
    example: `import { createSortedStateAdapter } from "./package/packages/toolkit/src/entities/sorted_state_adapter.ts";

const adapter = createSortedStateAdapter(
  (item: { id: number, score: number }) => item.id,
  (left, right) => left.score - right.score,
);
const populate = (ids: number[]) => ({
  ids,
  entities: Object.fromEntries(ids.map(id => [id, { id, score: id }])),
});

export const run = (n: number) => {
  const ids = Array.from({ length: n }, (_, index) => index);
  const updates = ids.map(id => ({ id, changes: { id: id + n } }));
  return adapter.updateMany(populate(ids), updates);
};`,
    controls: `export const controls = () => Array.of<[number, number][]>(
  [[1, 9]], [[1, 2], [2, 3]], [[3, 2], [2, 1]], [[1, 4], [1, 5]], [[8, 2]], [],
).map(changes => adapter.updateMany(populate([1, 2, 3]),
  changes.map(([id, next]) => ({ id, changes: { id: next } }))));`,
    probes: [
      [
        "(state.ids as Id[]).indexOf",
        'new Proxy((state.ids as Id[]), {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n}).indexOf',
      ],
      ["ids[index]", "tallyWork(ids[index])"],
    ],
    action: "RenameEntity",
    setup: ["0", "size"],
    step: ["i", "0"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Build a table of the first position of each ID on the first rename in a batch. When IDs collide, keep the earlier position so the next lookup still finds the first occurrence. Keep the direct search for a single update.",
    patch: `diff --git a/packages/toolkit/src/entities/sorted_state_adapter.ts b/packages/toolkit/src/entities/sorted_state_adapter.ts
--- a/packages/toolkit/src/entities/sorted_state_adapter.ts
+++ b/packages/toolkit/src/entities/sorted_state_adapter.ts
@@ -128,6 +128,7 @@ export function createSortedStateAdapter<T, Id extends EntityId>(
   ): void {
     let appliedUpdates = false
     let replacedIds = false
+    let positions: Map<Id, number> | undefined
\x20
     // Pre-merge all updates that target the same entity ID so that later
     // changes always win for every field—including \`id\`.  Without this step,
@@ -165,8 +166,20 @@ export function createSortedStateAdapter<T, Id extends EntityId>(
         // This makes things trickier - go ahead and swap the IDs in state now.
         replacedIds = true
         delete (state.entities as Record<Id, T>)[update.id]
-        const oldIndex = (state.ids as Id[]).indexOf(update.id)
+        const ids = state.ids as Id[]
+        if (!positions && updates.length > 1) {
+          positions = new Map()
+          for (let index = ids.length - 1; index >= 0; index--) {
+            positions.set(ids[index], index)
+          }
+        }
+        const oldIndex = positions && !Number.isNaN(update.id)
+          ? positions.get(update.id) ?? -1
+          : ids.indexOf(update.id)
         state.ids[oldIndex] = newId
+        if (positions && oldIndex >= 0) {
+          positions.set(newId, Math.min(oldIndex, positions.get(newId) ?? oldIndex))
+        }
         ;(state.entities as Record<Id, T>)[newId] = entity
       }
     }
`,
  },
  {
    kind: "performance",
    name: "remeda",
    project: "Remeda",
    slug: "remeda-ordered-selection",
    file: "packages/remeda/src/nthBy.ts",
    line: 116,
    title: "Remeda partitions `2n + 1` increasing scores `n + 1` times to find the median",
    summary:
      "Remeda's `nthBy` always picks the last element as the pivot. For increasing keys that pivot is the maximum. Each partition removes one element and leaves the remaining list in the same order.",
    workload: "Select the middle of `2n + 1` increasing scores. Count comparisons.",
    calculation:
      "The partition sizes give comparison counts `2n, 2n − 1, …, n`. Their sum is `3n(n + 1)/2`. A strict ordering check compares the `2n` neighboring pairs once.",
    unit: "score comparisons",
    example: `import { nthBy } from "./package/packages/remeda/src/nthBy.ts";

export const run = (n: number) => {
  const scores = Array.from({ length: 2 * n + 1 }, (_, rank) => rank);
  return nthBy(scores, n, score => score);
};`,
    controls: `export const controls = () => [
  [], [1], [1, 1, 2, 1], [1, 2, 5, 3], [3, 2, 1],
].map(values => [-2, -1, 0, 1, 3].map(index => [
  nthBy(values, index, value => value),
  nthBy(values, index, [value => value, "desc"]),
]));`,
    probes: [
      ["compareFn(data[j]!, pivot)", "tallyWork(compareFn(data[j]!, pivot))"],
      ["compareFn(prev, value)", "tallyWork(compareFn(prev, value))"],
    ],
    action: "PartitionScores",
    setup: ["2 * size", "2 * size"],
    step: ["2 * n - i", "0"],
    original: "(3 * n * (n + 1)) \\div 2",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [30, 8],
      [45, 10],
      [63, 12],
      [84, 14],
      [108, 16],
      [135, 18],
      [165, 20],
      [234, 24],
      [408, 32],
      [900, 48],
      [1584, 64],
      [3528, 96],
      [6240, 128],
    ],
    fix: "Check for strictly increasing keys before copying and partitioning. Stop at the first tie or inversion and use the original selection algorithm. This assumes a pure ordering rule.\n\nFor `n = 2000`, selecting the median of `2n + 1` descending scores still takes 8,002,001 comparisons. Sorted scores `floor(i/2)` for `i` from 0 through `2n` take 3,004,001 comparisons. Both totals include the failed ordering check on the first pair.",
    patch: `diff --git a/packages/remeda/src/nthBy.ts b/packages/remeda/src/nthBy.ts
--- a/packages/remeda/src/nthBy.ts
+++ b/packages/remeda/src/nthBy.ts
@@ -59,6 +59,15 @@ function nthByImplementation<T>(
 ): T | undefined {
   // Negative indices count back from the end, like \`Array.prototype.at\`.
   const absoluteIndex = index >= 0 ? index : data.length + index;
+  if (absoluteIndex >= 0 && absoluteIndex < data.length) {
+    let position = 1;
+    for (; position < data.length; position++) {
+      const prev = data[position - 1];
+      const value = data[position];
+      if (prev === undefined || value === undefined || compareFn(prev, value) >= 0) break;
+    }
+    if (position === data.length) return data[absoluteIndex];
+  }
   return absoluteIndex < 0 || absoluteIndex >= data.length
     ? // QuickSelect only works on indices within the array.
       undefined
`,
  },
  {
    kind: "performance",
    name: "remeda",
    project: "Remeda",
    slug: "remeda-primitive-set-matching",
    file: "packages/remeda/src/internal/isDeepEqual.ts",
    line: 141,
    title: "Remeda scanned an array for every integer in a set comparison",
    summary:
      "Remeda's `isDeepEqual` copies the second set into an array and searches it for each element of the first set. For numbers, `Set.has` uses the same equality rules as `isDeepEqual`.",
    workload:
      "Compare two sets containing the same `n` integers in opposite insertion orders. Count candidate comparisons and direct membership tests. Each search finds the last remaining candidate.",
    calculation:
      "Each match removes one candidate. The original compares `n + (n − 1) + … + 1` pairs, or `n(n + 1)/2`. The patch makes `n` membership tests, counting each `Set.has` call as one operation.",
    unit: "candidate comparisons or membership tests",
    example: `import { isDeepEqual } from "./package/packages/remeda/src/isDeepEqual.ts";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  const forward = new Set(values);
  return isDeepEqual(forward, new Set(values.reverse()));
};`,
    controls: `export const controls = () => [
  isDeepEqual(new Set([NaN, -0, null]), new Set([null, 0, NaN])),
  isDeepEqual(new Set([1, 2]), new Set([1, 3])),
  isDeepEqual(new Set([1, {}, {}]), new Set([{}, {}, 1])),
  isDeepEqual(new Set([{}, {}]), new Set([{}, { x: 1 }])),
];`,
    probes: [
      ["isDeepEqual(dataItem, otherItem)", "tallyWork(isDeepEqual(dataItem, otherItem))"],
      ["other.has(item)", "tallyWork(other.has(item))"],
    ],
    action: "MatchInteger",
    setup: ["0", "0"],
    step: ["n - i + 1", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "For native sets without own properties, check primitives and functions with `Set.has`. At the first object, restart the original search so each member can match only once. Keep that search for subclasses and sets with custom properties.",
    patch: `diff --git a/packages/remeda/src/internal/isDeepEqual.ts b/packages/remeda/src/internal/isDeepEqual.ts
--- a/packages/remeda/src/internal/isDeepEqual.ts
+++ b/packages/remeda/src/internal/isDeepEqual.ts
@@ -131,6 +131,29 @@
     return false;
   }
\x20
+  if (
+    Object.getPrototypeOf(data) === Set.prototype &&
+    Reflect.ownKeys(data).length === 0 &&
+    Reflect.ownKeys(other).length === 0 &&
+    data[Symbol.iterator] === Set.prototype[Symbol.iterator] &&
+    other[Symbol.iterator] === Set.prototype[Symbol.iterator] &&
+    other.has === Set.prototype.has
+  ) {
+    let hasObject = false;
+    for (const item of data) {
+      if (typeof item === "object" && item !== null) {
+        hasObject = true;
+        break;
+      }
+      if (!other.has(item)) {
+        return false;
+      }
+    }
+    if (!hasObject) {
+      return true;
+    }
+  }
+
   // To ensure we only count each item once we need to "remember" which items of
   // the other set we've already matched against. We do this by creating a copy
   // of the other set and removing items from it as we find them in the data
`,
  },
  {
    kind: "performance",
    name: "reselect",
    project: "Reselect",
    slug: "reselect-promotion-writes",
    file: "src/lruMemoize.ts",
    line: 86,
    title: "Reselect moves the entire LRU list to promote the second entry",
    summary:
      "A hit in `lruMemoize` moves an entry to the front. Removing the second item with `splice` and reinserting it with `unshift` also moves every older entry twice. Their order never changes.",
    workload:
      "Fill a cache of `n` entries and alternate between the two most recent keys for `16n` calls. Count numbered array writes, including the common cost of filling the cache.",
    calculation:
      "The common fill costs `n(n + 1)/2` writes. Removing the second entry moves `n − 2` slots. Prepending writes another `n`. Each of the `16n` promotions can instead swap two entries.",
    unit: "LRU array slot writes",
    example: `import { lruMemoize } from "./package/src/lruMemoize.ts";

export const run = (n: number) => {
  const select = lruMemoize((key: number) => key * 2, { maxSize: n });
  for (let index = 0; index < n; index++) select(index);
  const hits = Array.from({ length: 16 * n }, (_, index) => select(n - 2 + index % 2));
  return [hits, select.resultsCount()];
};`,
    controls: `export const controls = () => {
  const select = lruMemoize((value: number) => ({ value }), { maxSize: 3 });
  const order = [0, 1, 2, 0, 3, 2, 4, 4, 0].map(key => [select(key).value, select.resultsCount()]);
  select.clearCache();
  return [order, select(1).value, select.resultsCount()];
};`,
    probes: [
      [
        "  let entries: Entry[] = []",
        '  let entries: Entry[] = new Proxy([], {\n    set(target, key, value, receiver) {\n      if (key !== "length") tallyWork(0)\n      return Reflect.set(target, key, value, receiver)\n    }\n  })',
      ],
    ],
    action: "PromoteKeys",
    setup: ["(size * (size + 1)) \\div 2", "(size * (size + 1)) \\div 2"],
    step: ["16 * (2 * n - 2)", "16 * 2"],
    original: "(n * (n + 1)) \\div 2 + 16 * n * (2 * n - 2)",
    proposed: "(n * (n + 1)) \\div 2 + 32 * n",
    minimum: 3,
    samples: [
      [394, 138],
      [655, 175],
      [981, 213],
      [1372, 252],
      [1828, 292],
      [2349, 333],
      [2935, 375],
      [4302, 462],
      [7816, 648],
      [17964, 1068],
      [32272, 1552],
      [73368, 2712],
      [131104, 4128],
    ],
    fix: "Move only the entries in front of the hit. Promoting the second entry becomes a swap. Older entries keep their positions, so eviction order stays the same.",
    patch: `diff --git a/src/lruMemoize.ts b/src/lruMemoize.ts
--- a/src/lruMemoize.ts
+++ b/src/lruMemoize.ts
@@ -83,8 +83,10 @@ function createLruCache(maxSize: number, equals: EqualityFn): Cache {
\x20
       // Cached entry not at top of cache, move it to the top
       if (cacheIndex > 0) {
-        entries.splice(cacheIndex, 1)
-        entries.unshift(entry)
+        for (let index = cacheIndex; index > 0; index--) {
+          entries[index] = entries[index - 1]
+        }
+        entries[0] = entry
       }
\x20
       return entry.value
`,
  },
  {
    kind: "performance",
    name: "rxjs",
    project: "RxJS",
    slug: "rxjs-completed-queue",
    file: "src/internal/operators/sequenceEqual.ts",
    line: 101,
    title: "RxJS drains a completed comparison queue from the front",
    summary:
      "When `sequenceEqual` compares two synchronous sequences, the first source finishes before the second starts. Its queue can no longer grow, but each comparison still shifts the remaining entries.",
    workload:
      "Compare two identical ranges of `2n` values. Count reads of numbered buffer slots, including the returned element of each shift.",
    calculation:
      "The shifts read `2n` slots, then `2n − 1`, down to one. That adds up to `2n² + n`. Reversing reads `2n` slots and taking from the end reads another `2n`.",
    unit: "queue slot reads",
    example: `import { range, sequenceEqual } from "./package/src/index.ts";

export const run = (n: number) => {
  const seen: boolean[] = [];
  range(0, 2 * n).pipe(sequenceEqual(range(0, 2 * n))).subscribe(value => seen.push(value));
  return seen;
};`,
    controls: `export const controls = () => [[0, 1, 2], [0], [], [0, 1, 3], [0, 1, 2, 3]].map(values => {
  const seen: boolean[] = [];
  range(0, 3).pipe(sequenceEqual(values)).subscribe(value => seen.push(value));
  return seen;
});`,
    probes: [
      [
        "    buffer: [],",
        '    buffer: new Proxy([], {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n}),',
      ],
    ],
    action: "ComparePair",
    setup: ["0", "2 * size"],
    step: ["4 * (n - i) + 3", "2"],
    original: "2 * n * n + n",
    proposed: "4 * n",
    minimum: 2,
    samples: [
      [36, 16],
      [55, 20],
      [78, 24],
      [105, 28],
      [136, 32],
      [171, 36],
      [210, 40],
      [300, 48],
      [528, 64],
      [1176, 96],
      [2080, 128],
      [4656, 192],
      [8256, 256],
    ],
    fix: "Reverse a queue when its source completes. Read and remove the oldest remaining value at the end. Keep the existing arrival order while both sources can still emit. A mismatch near the start can still pay for the reversal.",
    patch: `diff --git a/src/internal/operators/sequenceEqual.ts b/src/internal/operators/sequenceEqual.ts
--- a/src/internal/operators/sequenceEqual.ts
+++ b/src/internal/operators/sequenceEqual.ts
@@ -98,12 +98,16 @@ export function sequenceEqual<T>(
             // If the other stream *does* have values in its buffer,
             // pull the oldest one off so we can compare it to what we
             // just got. If it wasn't a match, emit \`false\` and complete.
-            !comparator(a, buffer.shift()!) && emit(false);
+            const oldest = buffer[complete ? buffer.length - 1 : 0];
+            if (complete) buffer.length--;
+            else buffer.shift();
+            !comparator(a, oldest) && emit(false);
           }
         },
         () => {
           // Or observable completed
           selfState.complete = true;
+          selfState.buffer.reverse();
           const { complete, buffer } = otherState;
           // If the other observable is also complete, and there's
           // still stuff left in their buffer, it doesn't match, if their
`,
  },
  {
    kind: "performance",
    name: "rxjs",
    project: "RxJS",
    slug: "rxjs-latest-flags",
    file: "src/internal/operators/withLatestFrom.ts",
    line: 90,
    title: "RxJS rereads the ready flags for every new input",
    summary:
      "`withLatestFrom` marks a flag when a source produces its first value. It then asks `every` to scan the flags from the beginning. Previously ready sources never become unready.",
    workload: "Subscribe to `n` sources that each emit once, in order. Count flag reads.",
    calculation:
      "The scans read `1 + 2 + … + n` ready flags and `n − 1` unset flags. A counter leaves only the `n` checks for first emissions.",
    unit: "readiness flag reads",
    example: `import { of, withLatestFrom } from "./package/src/index.ts";

export const run = (n: number) => {
  const inputs = Array.from({ length: n }, (_, index) => of(index));
  const seen: number[][] = [];
  of(1).pipe(withLatestFrom(...inputs)).subscribe(values => seen.push(values));
  return seen;
};`,
    controls: `export const controls = () => {
  const seen: number[][] = [];
  of(0, 1).pipe(withLatestFrom(of(2, 3), of(4))).subscribe(values => seen.push(values));
  of(2).pipe(withLatestFrom(of<number>())).subscribe(values => seen.push(values));
  return seen;
};`,
    probes: [
      [
        "inputs.map(() => false)",
        'new Proxy(inputs.map(() => false), {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n})',
      ],
    ],
    action: "ReceiveFirstValue",
    setup: ["0", "0"],
    step: ["IF i = n THEN i + 1 ELSE i + 2", "1"],
    original: "(n * (n + 1)) \\div 2 + 2 * n - 1",
    proposed: "n",
    minimum: 2,
    samples: [
      [17, 4],
      [24, 5],
      [32, 6],
      [41, 7],
      [51, 8],
      [62, 9],
      [74, 10],
      [101, 12],
      [167, 16],
      [347, 24],
      [591, 32],
      [1271, 48],
      [2207, 64],
    ],
    fix: "Start a counter at the number of inputs. Decrement it once when a source first emits, and release the flags at zero. Repeated values from one input still replace its latest value.",
    patch: `diff --git a/src/internal/operators/withLatestFrom.ts b/src/internal/operators/withLatestFrom.ts
--- a/src/internal/operators/withLatestFrom.ts
+++ b/src/internal/operators/withLatestFrom.ts
@@ -2,7 +2,6 @@ import { OperatorFunction, ObservableInputTuple } from '../types';
 import { operate } from '../util/lift';
 import { createOperatorSubscriber } from './OperatorSubscriber';
 import { innerFrom } from '../observable/innerFrom';
-import { identity } from '../util/identity';
 import { noop } from '../util/noop';
 import { popResultSelector } from '../util/args';
\x20
@@ -63,8 +62,7 @@ export function withLatestFrom<T, R>(...inputs: any[]): OperatorFunction<T, R |
     const len = inputs.length;
     const otherValues = new Array(len);
     // An array of whether or not the other sources have emitted. Matched with them by index.
-    // TODO: At somepoint, we should investigate the performance implications here, and look
-    // into using a \`Set()\` and checking the \`size\` to see if we're ready.
+    let remaining = len;
     let hasValue = inputs.map(() => false);
     // Flipped true when we have at least one value from all other sources and
     // we are ready to start emitting values.
@@ -83,11 +81,10 @@ export function withLatestFrom<T, R>(...inputs: any[]): OperatorFunction<T, R |
             if (!ready && !hasValue[i]) {
               // If we're not ready yet, flag to show this observable has emitted.
               hasValue[i] = true;
-              // Intentionally terse code.
-              // If all of our other observables have emitted, set \`ready\` to \`true\`,
-              // so we know we can start emitting values, then clean up the \`hasValue\` array,
-              // because we don't need it anymore.
-              (ready = hasValue.every(identity)) && (hasValue = null!);
+              if (--remaining === 0) {
+                ready = true;
+                hasValue = [];
+              }
             }
           },
           // Completing one of the other sources has
`,
  },
  {
    kind: "performance",
    name: "rxjs",
    project: "RxJS",
    slug: "rxjs-take-last-window",
    file: "src/internal/operators/takeLast.ts",
    line: 62,
    title: "RxJS moves a full window for each new value in takeLast",
    summary:
      "`takeLast` appends an incoming value, then removes the oldest with `shift`. Once the window fills up, that operation moves every remaining entry down one position.",
    workload:
      "Keep the last `n` of `2n` successive numbers. Count writes to numbered array slots. A JavaScript engine can optimize the underlying memory moves.",
    calculation:
      "Appending writes `2n` slots. Each of the last `n` arrivals also moves `n` values, adding `n²` writes. The ring writes one slot per arrival.",
    unit: "buffer slot writes",
    example: `import { range, takeLast } from "./package/src/index.ts";

export const run = (n: number) => {
  const seen: number[] = [];
  range(0, 2 * n).pipe(takeLast(n)).subscribe(value => seen.push(value));
  return seen;
};`,
    controls: `export const controls = () => [0, 0.5, 1, 2, 3.8, 7, 10, Infinity, NaN].map(count => {
  const seen: number[] = [];
  range(0, 7).pipe(takeLast(count)).subscribe(value => seen.push(value));
  return seen;
});`,
    probes: [
      [
        "let buffer: T[] = [];",
        'let buffer: T[] = new Proxy([], {\n          set(target, property, value, receiver) {\n            if (property !== "length") tallyWork(0);\n            return Reflect.set(target, property, value, receiver);\n          }\n        });',
      ],
    ],
    action: "SlideWindow",
    setup: ["size", "size"],
    step: ["1 + n", "1"],
    original: "n * n + 2 * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [24, 8],
      [35, 10],
      [48, 12],
      [63, 14],
      [80, 16],
      [99, 18],
      [120, 20],
      [168, 24],
      [288, 32],
      [624, 48],
      [1088, 64],
      [2400, 96],
      [4224, 128],
    ],
    fix: "Use a circular buffer. Replace the oldest entry in place, then read around the ring once on completion. Keep the window empty for counts between zero and one.",
    patch: `diff --git a/src/internal/operators/takeLast.ts b/src/internal/operators/takeLast.ts
--- a/src/internal/operators/takeLast.ts
+++ b/src/internal/operators/takeLast.ts
@@ -51,21 +51,25 @@ export function takeLast<T>(count: number): MonoTypeOperatorFunction<T> {
         // last N values, we can't emit until we're sure we're not getting
         // any more values.
         let buffer: T[] = [];
+        const limit = Number.isNaN(count) ? Infinity : Math.floor(count);
+        let head = 0;
         source.subscribe(
           createOperatorSubscriber(
             subscriber,
             (value) => {
-              // Add the most recent value onto the end of our buffer.
-              buffer.push(value);
-              // If our buffer is now larger than the number of values we
-              // want to take, we remove the oldest value from the buffer.
-              count < buffer.length && buffer.shift();
+              if (buffer.length < limit) {
+                buffer.push(value);
+              } else if (limit > 0) {
+                buffer[head] = value;
+                head = (head + 1) % limit;
+              }
             },
             () => {
               // The source completed, we now know what are last values
               // are, emit them in the order they were received.
-              for (const value of buffer) {
-                subscriber.next(value);
+              const values = buffer;
+              for (let index = 0; index < values.length && !subscriber.closed; index++) {
+                subscriber.next(values[(head + index) % values.length]);
               }
               subscriber.complete();
             },
`,
  },
  {
    kind: "performance",
    name: "rxjs",
    project: "RxJS",
    slug: "rxjs-virtual-queue",
    file: "src/internal/scheduler/VirtualTimeScheduler.ts",
    line: 99,
    title: "RxJS sorted the entire scheduler queue after each insertion in frame order",
    summary:
      "`VirtualTimeScheduler` sorts the queue after appending each action, even when the queue is already in order by frame and insertion index.",
    workload:
      "In RxJS 7.8.2, schedule `n` actions for increasing frames before flushing the scheduler. Count the number of queue entries passed to `sort` across all insertions. The patch still compares each new action with its predecessor.",
    calculation:
      "The original passes `1 + 2 + … + n = n(n + 1)/2` entries to `sort` in total. Each new frame follows the previous one, so the patch passes zero entries to `sort` on this schedule.",
    unit: "entries passed to sort",
    example: `import { VirtualTimeScheduler } from "./package/src/index.ts";

export const run = (n: number) => {
  const scheduler = new VirtualTimeScheduler();
  const seen: number[] = [];
  for (let frame = 1; frame <= n; frame++) {
    scheduler.schedule(() => seen.push(frame), frame);
  }
  scheduler.flush();
  return seen;
};`,
    controls: `export const controls = () => {
  const scheduler = new VirtualTimeScheduler();
  const seen: number[] = [];
  [7, 4, 4, 10, 3].forEach((delay, index) => scheduler.schedule(() => seen.push(index), delay));
  scheduler.flush();
  return seen;
};`,
    probes: [
      [
        "(actions as Array<VirtualAction<T>>).sort(VirtualAction.sortActions)",
        "tallyItems((actions as Array<VirtualAction<T>>).sort(VirtualAction.sortActions))",
      ],
      [
        "actions.sort(VirtualAction.sortActions)",
        "tallyItems(actions.sort(VirtualAction.sortActions))",
      ],
    ],
    action: "ScheduleAction",
    setup: ["0", "0"],
    step: ["i", "0"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [10, 0],
      [15, 0],
      [21, 0],
      [28, 0],
      [36, 0],
      [45, 0],
      [55, 0],
      [78, 0],
      [136, 0],
      [300, 0],
      [528, 0],
      [1176, 0],
      [2080, 0],
    ],
    fix: "Check the last action before appending. Sort only if the new action belongs earlier. Compare both time and index so actions on the same frame retain their order.\n\nThe patch also applies to the [RxJS 7.x scheduler at 584a108](https://github.com/reactivex/rxjs/blob/584a10897e7f8830aac270fbfd634ba2949617cc/src/internal/scheduler/VirtualTimeScheduler.ts#L94-L104). The [RxJS 9 entry point](https://github.com/ReactiveX/rxjs/blob/aa809af2ec0a51475253c9be17aeb42e1206215e/packages/rxjs/src/index.ts) no longer exports `VirtualTimeScheduler`. This performance result covers 7.x only.",
    patch: `diff --git a/src/internal/scheduler/VirtualTimeScheduler.ts b/src/internal/scheduler/VirtualTimeScheduler.ts
--- a/src/internal/scheduler/VirtualTimeScheduler.ts
+++ b/src/internal/scheduler/VirtualTimeScheduler.ts
@@ -94,9 +94,12 @@ export class VirtualAction<T> extends AsyncAction<T> {
\x20
   protected requestAsyncId(scheduler: VirtualTimeScheduler, id?: any, delay: number = 0): TimerHandle {
     this.delay = scheduler.frame + delay;
-    const { actions } = scheduler;
+    const actions = scheduler.actions as Array<VirtualAction<T>>;
+    const last = actions[actions.length - 1];
     actions.push(this);
-    (actions as Array<VirtualAction<T>>).sort(VirtualAction.sortActions);
+    if (last && VirtualAction.sortActions(last, this) > 0) {
+      actions.sort(VirtualAction.sortActions);
+    }
     return 1;
   }
\x20
`,
  },
  {
    kind: "performance",
    name: "semver",
    project: "semver",
    slug: "semver-range-setup",
    file: "ranges/simplify.js",
    line: 14,
    title: "semver reconstructs the same range for every release",
    summary:
      "`simplifyRange` sorts the releases and calls `satisfies` for each one. That helper constructs a new range each time, repeating the setup even if its component comparators have already been parsed.",
    workload:
      "Simplify one range against `n` releases. Count calls to the `Range` constructor, excluding the separate work of sorting and parsing the version strings.",
    calculation:
      "Each release submits the same range for construction, for `n` calls. Moving construction outside the loop leaves one call. Both versions still test every release.",
    unit: "range constructions",
    example: `import simplifyRange from "./package/ranges/simplify.js";

export const run = (n: number) => {
  const versions = Array.from({ length: n }, (_, index) => "1." + index + ".0");
  return simplifyRange(versions, ">=1.2.0 <2.0.0");
};`,
    controls: `export const controls = () => ["1.x", "1.1.0 || 2.x", "bad", "*"].map(range => {
  const versions = ["2.1.0", "1.1.0", "1.0.1", "1.3.0-beta"];
  return [simplifyRange(versions, range), versions];
});`,
    probes: [
      [
        "  constructor (range, options) {",
        "  constructor (range, options) { tallyWork(0); ",
        "classes/range.js",
      ],
    ],
    action: "TestVersion",
    setup: ["0", "1"],
    step: ["1", "0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Build the range once after sorting and call its test method for each release. Keep the existing behavior for invalid ranges, which match no releases.",
    patch: `diff --git a/ranges/simplify.js b/ranges/simplify.js
--- a/ranges/simplify.js
+++ b/ranges/simplify.js
@@ -3,15 +3,21 @@
 // given a set of versions and a range, create a "simplified" range
 // that includes the same versions that the original range does
 // If the original range is shorter than the simplified one, return that.
-const satisfies = require('../functions/satisfies.js')
+const Range = require('../classes/range.js')
 const compare = require('../functions/compare.js')
 module.exports = (versions, range, options) => {
   const set = []
   let first = null
   let prev = null
   const v = versions.sort((a, b) => compare(a, b, options))
+  let compiled
+  try {
+    compiled = new Range(range, options)
+  } catch (error) {
+    compiled = null
+  }
   for (const version of v) {
-    const included = satisfies(version, range, options)
+    const included = compiled && compiled.test(version)
     if (included) {
       prev = version
       if (!first) {
`,
  },
  {
    kind: "performance",
    name: "semver",
    project: "semver",
    slug: "semver-winning-versions",
    file: "ranges/max-satisfying.js",
    line: 16,
    title: "semver parses each new leading version up to three times",
    summary:
      "`maxSatisfying` parses a version to test the range, parses it again to compare it with the leader, then parses it a third time if it wins. The minimum search does the same.",
    workload:
      "Search `n` distinct, ascending patch versions with the wildcard range. Every version qualifies.",
    calculation:
      "Testing and saving each winner costs `2n` parses. Comparing each new winner with its predecessor costs another `n − 1`. Passing the parsed object through all three steps leaves one parse per version.",
    unit: "version string parses",
    example: `import maxSatisfying from "./package/ranges/max-satisfying.js";
import minSatisfying from "./package/ranges/min-satisfying.js";

export const run = (n: number) => {
  const versions = Array.from({ length: n }, (_, index) => "2.0." + index);
  return maxSatisfying(versions, "*");
};`,
    controls: `export const controls = () => {
  const versions = ["v1.0.0", "1.0.1-alpha", "1.2.0+ci", "not a version", "2.0.0"];
  return [maxSatisfying(versions, "^1"), minSatisfying(versions, "^1"),
    maxSatisfying([], "*"), minSatisfying(versions, ">=4")];
};`,
    probes: [
      [
        "version.trim().match(options.loose ? re[t.LOOSE] : re[t.FULL])",
        "tallyWork(version.trim().match(options.loose ? re[t.LOOSE] : re[t.FULL]))",
        "classes/semver.js",
      ],
    ],
    action: "PickWinner",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN 2 ELSE 3", "1"],
    original: "3 * n - 1",
    proposed: "n",
    minimum: 2,
    samples: [
      [11, 4],
      [14, 5],
      [17, 6],
      [20, 7],
      [23, 8],
      [26, 9],
      [29, 10],
      [35, 12],
      [47, 16],
      [71, 24],
      [95, 32],
      [143, 48],
      [191, 64],
    ],
    fix: "Parse each string once and pass its version object to the range and comparison methods. Keep the original input as the answer, including its formatting and build metadata. Apply the same change to the minimum search.",
    patch: `diff --git a/ranges/max-satisfying.js b/ranges/max-satisfying.js
--- a/ranges/max-satisfying.js
+++ b/ranges/max-satisfying.js
@@ -1,6 +1,7 @@
 'use strict'
\x20
 const SemVer = require('../classes/semver')
+const parse = require('../functions/parse')
 const Range = require('../classes/range')
\x20
 const maxSatisfying = (versions, range, options) => {
@@ -13,12 +14,13 @@ const maxSatisfying = (versions, range, options) => {
     return null
   }
   versions.forEach((v) => {
-    if (rangeObj.test(v)) {
+    const candidate = typeof v === 'string' ? parse(v, options) : v
+    if (rangeObj.test(candidate)) {
       // satisfies(v, range, options)
-      if (!max || maxSV.compare(v) === -1) {
+      if (!max || maxSV.compare(candidate) === -1) {
         // compare(max, v, true)
         max = v
-        maxSV = new SemVer(max, options)
+        maxSV = new SemVer(candidate, options)
       }
     }
   })
diff --git a/ranges/min-satisfying.js b/ranges/min-satisfying.js
--- a/ranges/min-satisfying.js
+++ b/ranges/min-satisfying.js
@@ -1,6 +1,7 @@
 'use strict'
\x20
 const SemVer = require('../classes/semver')
+const parse = require('../functions/parse')
 const Range = require('../classes/range')
 const minSatisfying = (versions, range, options) => {
   let min = null
@@ -12,12 +13,13 @@ const minSatisfying = (versions, range, options) => {
     return null
   }
   versions.forEach((v) => {
-    if (rangeObj.test(v)) {
+    const candidate = typeof v === 'string' ? parse(v, options) : v
+    if (rangeObj.test(candidate)) {
       // satisfies(v, range, options)
-      if (!min || minSV.compare(v) === 1) {
+      if (!min || minSV.compare(candidate) === 1) {
         // compare(min, v, true)
         min = v
-        minSV = new SemVer(min, options)
+        minSV = new SemVer(candidate, options)
       }
     }
   })
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-exact-centroid",
    file: "src/k_means_cluster.js",
    line: 47,
    title: "k-means keeps comparing centroids after an exact match",
    summary:
      "`kMeansCluster` computes the distance to every centroid even when it has already found one at the same point. No later distance can beat zero.",
    workload:
      "Use two readings at each of `n` locations. Fix the sampler so the first `n` points seed distinct centers. Count distances in the labeling pass.",
    calculation:
      "All `2n` readings visit all `n` centers. Stopping at zero means each reading at the first location visits one center, each at the second visits two and so on. That gives `2(1 + 2 + … + n)` distance calculations.",
    unit: "labeling distances",
    example: `import kMeansCluster from "./package/src/k_means_cluster.js";

export const run = (n: number) => {
  const locations = Array.from({ length: n }, (_, index) => [index, index % 3]);
  return kMeansCluster(locations.concat(locations), n, () => 0.999999);
};`,
    controls: `export const controls = () => kMeansCluster([[0], [4], [1], [5]], 2, () => 0.9);`,
    probes: [
      ["euclideanDistance(p, centroids[i])", "tallyWork(euclideanDistance(p, centroids[i]))"],
    ],
    action: "LabelLocation",
    setup: ["0", "0"],
    step: ["2 * n", "2 * i"],
    original: "2 * n * n",
    proposed: "n * (n + 1)",
    minimum: 2,
    samples: [
      [32, 20],
      [50, 30],
      [72, 42],
      [98, 56],
      [128, 72],
      [162, 90],
      [200, 110],
      [288, 156],
      [512, 272],
      [1152, 600],
      [2048, 1056],
      [4608, 2352],
      [8192, 4160],
    ],
    fix: "Stop the inner loop on a zero distance. The strict comparison already keeps the earliest center in a tie. The convergence check still runs.",
    patch: `diff --git a/src/k_means_cluster.js b/src/k_means_cluster.js
--- a/src/k_means_cluster.js
+++ b/src/k_means_cluster.js
@@ -48,6 +48,7 @@ function labelPoints(points, centroids) {
             if (dist < minDist) {
                 minDist = dist;
                 label = i;
+                if (dist === 0) break;
             }
         }
         return label;
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-rank-pairs",
    file: "src/sample_rank_correlation.js",
    line: 17,
    title: "Rank correlation allocates a pair for every observation",
    summary:
      "`sampleRankCorrelation` sorts arrays of value and index pairs for both samples. The indices already identify where to read each value.",
    workload:
      "Rank two samples of length `n`. Count the temporary two-element arrays allocated by `midranks`. The order arrays and the final ranks are separate from this count.",
    calculation:
      "Each observation gets one pair containing its value and index. Two samples make `2n` pairs. Sorting indices alone keeps the values in their original arrays.",
    unit: "temporary pairs allocated",
    example: `import sampleRankCorrelation from "./package/src/sample_rank_correlation.js";

export const run = (n: number) => {
  const rows = Array.from({ length: n }, (_, index) => index);
  return sampleRankCorrelation(rows.map(index => index % 7), rows.map(index => index % 13));
};`,
    controls: `export const controls = () => sampleRankCorrelation([2, 1, 1, 3, 3], [5, 4, 3, 2, 1]);`,
    probes: [["[value, index]", "tallyWork([value, index])"]],
    action: "RankPair",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Sort indices by the values they point to. Resolve ties through the same indices, then write average ranks back in the original order.",
    patch: `diff --git a/src/sample_rank_correlation.js b/src/sample_rank_correlation.js
--- a/src/sample_rank_correlation.js
+++ b/src/sample_rank_correlation.js
@@ -14,20 +14,20 @@ import sampleCorrelation from "./sample_correlation.js";
  */
 function midranks(values) {
     const order = values
-        .map((value, index) => [value, index])
-        .sort((a, b) => a[0] - b[0]);
+        .map((_, index) => index)
+        .sort((a, b) => values[a] - values[b]);
\x20
     const ranks = Array(values.length);
     let i = 0;
     while (i < order.length) {
         // Extend j across every value tied with the one at i.
         let j = i;
-        while (j + 1 < order.length && order[j + 1][0] === order[i][0]) {
+        while (j + 1 < order.length && values[order[j + 1]] === values[order[i]]) {
             j++;
         }
         const rank = (i + j) / 2;
         for (let k = i; k <= j; k++) {
-            ranks[order[k][1]] = rank;
+            ranks[order[k]] = rank;
         }
         i = j + 1;
     }
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-rank-sort",
    file: "src/quantile_rank.js",
    line: 22,
    title: "A single quantile rank sorts the entire sample",
    summary:
      "`quantileRank` makes a sorted copy of every observation to locate one score. Counting the observations below and equal to the score gives the same rank.",
    workload:
      "Rank one score in a sample of `n` numbers. Count the elements passed to numeric sorting.",
    calculation:
      "The original passes the entire sample of `n` values to the sorter. Counting lower scores and ties directly leaves zero values to sort. The model excludes the comparisons in that pass.",
    unit: "elements sent to sort",
    example: `import quantileRank from "./package/src/quantile_rank.js";

export const run = (n: number) => {
  const scores = Array.from({ length: n }, (_, index) => (17 * index) % 101);
  return quantileRank(scores, 34);
};`,
    controls: `export const controls = () => [-1, 0, 1, 1.5, 2, 3, 4, 9, NaN].map(score => quantileRank([0, 1, 1, 4, 3, 1], score));`,
    probes: [["numericSort(x)", "tallyItems(numericSort(x))"]],
    action: "RankScore",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Count lower and equal observations in the input. Use the average rank for ties. Delegate empty samples and nonnumeric comparisons to the existing sorted implementation.",
    patch: `diff --git a/src/quantile_rank.js b/src/quantile_rank.js
--- a/src/quantile_rank.js
+++ b/src/quantile_rank.js
@@ -18,10 +18,21 @@ import quantileRankSorted from "./quantile_rank_sorted.js";
  * quantileRank([5, 3, 1, 2, 3], 4); // => 0.8
  */
 function quantileRank(x, value) {
-    // Cloning and sorting the array
-    const sortedCopy = numericSort(x);
-
-    return quantileRankSorted(sortedCopy, value);
+    if (!x.length || !Number.isFinite(value)) {
+        return quantileRankSorted(numericSort(x), value);
+    }
+    let lower = 0;
+    let equal = 0;
+    for (const score of x) {
+        if (!Number.isFinite(score)) {
+            return quantileRankSorted(numericSort(x), value);
+        }
+        if (score < value) lower++;
+        if (score === value) equal++;
+    }
+    if (equal < 2) return (lower + equal) / x.length;
+    const sum = (equal * (2 * lower + equal + 1)) / 2;
+    return sum / equal / x.length;
 }
\x20
 export default quantileRank;
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-t-test-mean",
    file: "src/t_test.js",
    line: 26,
    title: "The one-sample t-test computes the same mean twice",
    summary:
      "`tTest` computes the sample mean for its numerator. It then asks for a standard deviation, which computes the same mean again before summing the squared deviations.",
    workload:
      "Test `n` readings against an expected mean of 12. Count observations passed to `mean`.",
    calculation:
      "Two mean calculations take `n` observations each. Sharing the first mean leaves one set of `n`. Both versions still compute the deviations.",
    unit: "observations passed to mean",
    example: `import tTest from "./package/src/t_test.js";

export const run = (n: number) => tTest(Array.from({ length: n }, (_, index) => index), 12);`,
    controls: `export const controls = () => [[0], [1, 1], [0.1, 1e8, 2.2, -3.3]].map(values => tTest(values, 1));`,
    probes: [["function mean(x) {", "function mean(x) { tallyWork(0, x.length);", "src/mean.js"]],
    action: "ProcessReading",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Reuse the mean in the sum of squared deviations. Preserve the population divisor, accumulation order and single-observation result of `standardDeviation`.",
    patch: `diff --git a/src/t_test.js b/src/t_test.js
--- a/src/t_test.js
+++ b/src/t_test.js
@@ -1,5 +1,4 @@
 import mean from "./mean.js";
-import standardDeviation from "./standard_deviation.js";
\x20
 /**
  * This is to compute [a one-sample t-test](https://en.wikipedia.org/wiki/Student%27s_t-test#One-sample_t-test), comparing the mean
@@ -23,7 +22,12 @@ function tTest(x, expectedValue) {
     const sampleMean = mean(x);
\x20
     // The standard deviation of the sample
-    const sd = standardDeviation(x);
+    let squared = 0;
+    for (let i = 0; i < x.length; i++) {
+        const deviation = x[i] - sampleMean;
+        squared += deviation * deviation;
+    }
+    const sd = x.length === 1 ? 0 : Math.sqrt(squared / x.length);
\x20
     // Square root the length of the sample
     const rootN = Math.sqrt(x.length);
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-weighted-thresholds",
    file: "src/weighted_quantile.js",
    line: 34,
    title: "Weighted quantiles restart the cumulative sum at every percentile",
    summary:
      "`weightedQuantile` sorts the sample once, then scans from the smallest value for each requested probability. Successive percentiles repeatedly add the same weights.",
    workload:
      "Give `n` readings equal weight and request the midpoint of each of the `n` probability intervals in ascending order. Count additions to the cumulative weight.",
    calculation:
      "The first threshold takes one addition, the second takes two and the last takes `n`. Keeping the partial sum turns `n(n + 1)/2` additions into one per reading.",
    unit: "weight additions",
    example: `import weightedQuantile from "./package/src/weighted_quantile.js";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  const levels = values.map(index => (index + 0.5) / n);
  return weightedQuantile(values, Array(n).fill(1), levels);
};`,
    controls: `export const controls = () => [weightedQuantile([20, 30, 10], [1, 3, 0], [0, 0.1, 0.25, 1, 0.5, 0.25, 0]), weightedQuantile([1, 2], [1, 2], 0.9), weightedQuantile([1, 2, 3], [2, 0, 1], [1, NaN, 0.2, 1, 0, 1]), weightedQuantile([3, 1], [0, 2], [0, 1, 0.33, 0.7, 0.7])];`,
    probes: [
      ["sorted[i][1]", "tallyWork(sorted[i][1])"],
      ["sorted[cursor++][1]", "tallyWork(sorted[cursor++][1])"],
    ],
    action: "FindThreshold",
    setup: ["0", "0"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Advance one cursor for increasing probabilities. Restart the sum when a probability decreases. Keep the original path for invalid probabilities and preserve the endpoint at zero.",
    patch: `diff --git a/src/weighted_quantile.js b/src/weighted_quantile.js
--- a/src/weighted_quantile.js
+++ b/src/weighted_quantile.js
@@ -29,11 +29,26 @@ function weightedQuantile(x, weights, p) {
\x20
     if (Array.isArray(p)) {
         const results = [];
-
+        let cursor = 0;
+        let cumulativeWeight = 0;
         for (let i = 0; i < p.length; i++) {
-            results[i] = weightedQuantileSorted(sorted, totalWeight, p[i]);
+            const level = p[i];
+            if (!(level >= 0 && level <= 1) || !Number.isFinite(totalWeight)) {
+                cursor = 0;
+                cumulativeWeight = 0;
+                results.push(weightedQuantileSorted(sorted, totalWeight, level));
+                continue;
+            }
+            const threshold = level * totalWeight;
+            if (cursor > 0 && threshold < p[i - 1] * totalWeight) {
+                cursor = 0;
+                cumulativeWeight = 0;
+            }
+            while (cursor < sorted.length && cumulativeWeight < threshold) {
+                cumulativeWeight += sorted[cursor++][1];
+            }
+            results.push(sorted[Math.max(0, cursor - 1)][0]);
         }
-
         return results;
     }
\x20
`,
  },
  {
    kind: "performance",
    name: "@tanstack/query-core",
    project: "TanStack Query",
    slug: "tanstack-query-core-bounded-pages",
    file: "packages/query-core/src/utils.ts",
    line: 607,
    title: "TanStack Query copies discarded pages into a temporary array",
    summary:
      "`addToArray` spreads the entire page list into a new array before it applies the page limit. Reducing the limit after loading many pages copies entries that the helper drops immediately.",
    workload:
      "Add one page to `n` existing pages with a new limit of one. Count slots written by array construction and slicing.",
    calculation:
      "Appending writes `n + 1` slots. Slicing the last page writes another. With a limit of one, the retained slice of the old pages is empty and only the new page needs a slot.",
    unit: "page references written",
    example: `import { addToArray } from "./package/packages/query-core/src/utils.ts";

export const run = (n: number) => {
  const pages = Array.from({ length: n }, (_, index) => ({ page: index }));
  return addToArray(pages, { page: n }, 1);
};`,
    controls: `export const controls = () => [0, 1, 2, 3, 5, -1, 1.5].flatMap(max =>
  [addToArray([1, 2, 3], 4, max), addToArray([1, 2, 3], 0, max, true)]);`,
    probes: [
      ["[...items, item]", "tallyItems([...items, item])"],
      ["newItems.slice(-max)", "tallyItems(newItems.slice(-max))"],
      ["items.slice(items.length - max + 1)", "tallyItems(items.slice(items.length - max + 1))"],
    ],
    action: "CopyOldPage",
    setup: ["2", "1"],
    step: ["1", "0"],
    original: "n + 2",
    proposed: "1",
    minimum: 2,
    samples: [
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [11, 1],
      [12, 1],
      [14, 1],
      [18, 1],
      [26, 1],
      [34, 1],
      [50, 1],
      [66, 1],
    ],
    fix: "Apply a positive integer limit before copying. Slice the retained window before adding the new page. Leave the inputs alone and preserve the existing handling of other limits.",
    patch: `diff --git a/packages/query-core/src/utils.ts b/packages/query-core/src/utils.ts
--- a/packages/query-core/src/utils.ts
+++ b/packages/query-core/src/utils.ts
@@ -604,6 +604,9 @@ export function addToArray<T>(
   max?: number,
   prepend?: boolean,
 ): Array<T> {
+  if (max && max > 0 && Number.isInteger(max) && items.length >= max) {
+    items = prepend ? items.slice(0, max - 1) : items.slice(items.length - max + 1)
+  }
   const newItems = prepend ? [item, ...items] : [...items, item]
   if (max && newItems.length > max) {
     return prepend ? newItems.slice(0, max) : newItems.slice(-max)
`,
  },
  {
    kind: "performance",
    name: "@tanstack/query-core",
    project: "TanStack Query",
    slug: "tanstack-query-core-exact-hash",
    file: "packages/query-core/src/queryCache.ts",
    line: 329,
    title: "TanStack Query serializes the search key for every cache entry",
    summary:
      "`QueryCache.find` uses exact matching by default. On a miss, every candidate computes a hash of the same search key, even when all the candidates use the default hash function.",
    workload:
      "Store `n` pages and look up a missing key with `n` fields. Count calls to the default hash function, including the `n` calls that add the pages.",
    calculation:
      "Insertion costs `n` hashes either way. The search hashes the requested key `n` more times. Reusing that hash for all the default comparisons brings the total to `n + 1`.",
    unit: "default hash calls",
    example: `import { QueryClient } from "./package/packages/query-core/src/queryClient.ts";

export const run = (n: number) => {
  const client = new QueryClient();
  for (let index = 0; index < n; index++) client.setQueryData(["page", index], index);
  const fields = Object.fromEntries(Array.from({ length: n }, (_, index) => ["column" + index, index]));
  const result = client.getQueryCache().find({ queryKey: ["report", fields] });
  client.clear();
  return result?.queryHash;
};`,
    controls: `export const controls = () => {
  const client = new QueryClient();
  client.setQueryData(["page", 3], 5);
  const cache = client.getQueryCache();
  cache.build(client, { queryKey: ["custom"], queryKeyHashFn: key => String(key[0]) });
  const results = [
    cache.find({ queryKey: ["page", 3] })?.state.data,
    cache.find({ queryKey: ["page"], exact: false })?.queryHash,
    cache.find({ queryKey: ["custom"] })?.queryHash,
    cache.find({ queryKey: ["page", 3], predicate: () => false })?.queryHash
  ];
  client.clear();
  return results;
};`,
    probes: [
      [
        "export function hashKey(queryKey: QueryKey | MutationKey): string {",
        "export function hashKey(queryKey: QueryKey | MutationKey): string { tallyWork(0); ",
        "packages/query-core/src/utils.ts",
      ],
    ],
    action: "MatchQuery",
    setup: ["size", "size"],
    step: ["1", "IF i = 1 THEN 1 ELSE 0"],
    original: "2 * n",
    proposed: "n + 1",
    minimum: 2,
    samples: [
      [8, 5],
      [10, 6],
      [12, 7],
      [14, 8],
      [16, 9],
      [18, 10],
      [20, 11],
      [24, 13],
      [32, 17],
      [48, 25],
      [64, 33],
      [96, 49],
      [128, 65],
    ],
    fix: "Compute the default hash once on an exact lookup. Keep each custom hash function on its own path, and apply the other filters to matching entries. This assumes stable, serializable query keys.",
    patch: `diff --git a/packages/query-core/src/queryCache.ts b/packages/query-core/src/queryCache.ts
--- a/packages/query-core/src/queryCache.ts
+++ b/packages/query-core/src/queryCache.ts
@@ -325,10 +325,16 @@ export class QueryCache extends Subscribable<QueryCacheListener> {
     filters: WithRequired<QueryFilters, 'queryKey'>,
   ): Query<TQueryFnData, TError, TData> | undefined {
     const defaultedFilters = { exact: true, ...filters }
-
-    return this.getAll().find((query) =>
-      matchQuery(defaultedFilters, query),
-    ) as Query<TQueryFnData, TError, TData> | undefined
+    const queries = this.getAll()
+    const remaining = { ...defaultedFilters, queryKey: undefined }
+    let hash: string | undefined
+    return queries.find((query) => {
+      if (!defaultedFilters.exact || query.options.queryKeyHashFn) {
+        return matchQuery(defaultedFilters, query)
+      }
+      hash ??= hashQueryKeyByOptions(filters.queryKey)
+      return query.queryHash === hash && matchQuery(remaining, query)
+    }) as Query<TQueryFnData, TError, TData> | undefined
   }
\x20
   /**
`,
  },
  {
    kind: "performance",
    name: "@tanstack/table-core",
    project: "TanStack Table",
    slug: "tanstack-table-core-merged-expansion",
    file: "packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts",
    line: 168,
    title: "TanStack Table retests merged cells already inside a selection",
    summary:
      "A selection expands whenever it overlaps a merged cell. The next pass tests every merge again, including merges the selection already contains. A staggered layout can expose one new merge per pass.",
    workload:
      "Select the first column of `n` rows. A two-column merge on each row reaches the next column. List those merges in reverse row order. Count rectangle intersections until the selection stops growing.",
    calculation:
      "Each of `n` passes expands the selection by one column. A final pass checks all `n` rectangles again. Reversing the `n − 1` misses after the first pass puts the rest of this chain in reach on the second pass.",
    unit: "intersection tests",
    example: `import { expandCellSelectionBounds } from "./package/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts";

export const run = (n: number) => {
  const bounds = { minRowIndex: 0, maxRowIndex: n - 1, minColumnIndex: 0, maxColumnIndex: 0 };
  const merges = Array.from({ length: n }, (_, index) => ({
    minRowIndex: index, maxRowIndex: index, minColumnIndex: index, maxColumnIndex: index + 1
  }));
  return expandCellSelectionBounds(bounds, merges.reverse());
};`,
    controls: `const row = (min: number, max: number, index: number) => ({
  minRowIndex: index, maxRowIndex: index, minColumnIndex: min, maxColumnIndex: max
});
export const controls = () => [
  expandCellSelectionBounds(row(0, 2, 1), [row(8, 9, 0), row(1, 6, 1), row(7, 9, 2)]),
  expandCellSelectionBounds(row(0, 1, 2), []),
  expandCellSelectionBounds({ ...row(2, 2, 0), maxRowIndex: 3 },
    [row(0, 1, 1), row(1, 2, 2), row(0, 1, 3), row(2, 3, 0)])
];`,
    probes: [
      [
        "intersectCellSelectionBounds(expanded, merge)",
        "tallyWork(intersectCellSelectionBounds(expanded, merge))",
      ],
    ],
    action: "ExpandSelection",
    setup: ["0", "0"],
    step: ["IF i = n THEN 2 * n ELSE n", "IF i = 1 THEN n ELSE 1"],
    original: "n * (n + 1)",
    proposed: "2 * n - 1",
    minimum: 2,
    samples: [
      [20, 7],
      [30, 9],
      [42, 11],
      [56, 13],
      [72, 15],
      [90, 17],
      [110, 19],
      [156, 23],
      [272, 31],
      [600, 47],
      [1056, 63],
      [2352, 95],
      [4160, 127],
    ],
    fix: "Only revisit the merges that missed. A selection can only grow, so it will contain every merge already processed. Reverse the misses for the next pass to pick up a chain in the opposite direction. Other layouts can require more passes.",
    patch: `diff --git a/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts b/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts
--- a/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts
+++ b/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts
@@ -159,13 +159,18 @@ export function expandCellSelectionBounds(
   merges: ReadonlyArray<CellSelectionBounds>,
 ): CellSelectionBounds {
   let expanded = bounds
+  let pending = merges
   let changed = true
\x20
   while (changed) {
     changed = false
\x20
-    for (const merge of merges) {
-      if (!intersectCellSelectionBounds(expanded, merge)) continue
+    const misses: Array<CellSelectionBounds> = []
+    for (const merge of pending) {
+      if (!intersectCellSelectionBounds(expanded, merge)) {
+        misses.push(merge)
+        continue
+      }
\x20
       const union = {
         minRowIndex: Math.min(expanded.minRowIndex, merge.minRowIndex),
@@ -184,6 +189,7 @@ export function expandCellSelectionBounds(
         changed = true
       }
     }
+    pending = misses.reverse()
   }
\x20
   return expanded
`,
  },
  {
    kind: "performance",
    name: "@tanstack/table-core",
    project: "TanStack Table",
    slug: "tanstack-table-core-row-fragments",
    file: "packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts",
    line: 121,
    title: "TanStack Table shifts the rest of a row after every cell merge",
    summary:
      "`mergeAdjacentCellSelectionBounds` merges a pair, deletes the second rectangle and starts over. In a row of consecutive selected cells, each deletion slides all later rectangles back one position.",
    workload:
      "Merge `n + 1` consecutive single-cell regions in one row. Count writes to numbered positions in the working list after its initial copy.",
    calculation:
      "The first merge writes one rectangle and moves `n − 1` others. The next writes `n − 1` slots, down to a final write of one slot. The patch reads the strip in order and returns its bounds without editing a working list.",
    unit: "working list writes",
    example: `import { mergeAdjacentCellSelectionBounds } from "./package/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts";

export const run = (n: number) => {
  const cells = Array.from({ length: n + 1 }, (_, column) => ({
    minRowIndex: 0, maxRowIndex: 0, minColumnIndex: column, maxColumnIndex: column
  }));
  return mergeAdjacentCellSelectionBounds(cells);
};`,
    controls: `const row = (min: number, max: number, index: number) => ({
  minRowIndex: index, maxRowIndex: index, minColumnIndex: min, maxColumnIndex: max
});
export const controls = () => [[], [row(0, 3, 2)], [row(0, 3, 2), row(4, 9, 2)],
  [row(0, 2, 0), row(3, 4, 0), row(0, 4, 1)], [row(1, 3, 1), row(0, 0, 1)]
].map(mergeAdjacentCellSelectionBounds);`,
    probes: [
      [
        "const result = input.slice()",
        'const result = new Proxy(input.slice(), {\n    set(target, key, value, receiver) {\n      if (key !== "length") tallyWork(0)\n      return Reflect.set(target, key, value, receiver)\n    }\n  })',
      ],
    ],
    action: "MergeCell",
    setup: ["0", "0"],
    step: ["n - i + 1", "0"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [10, 0],
      [15, 0],
      [21, 0],
      [28, 0],
      [36, 0],
      [45, 0],
      [55, 0],
      [78, 0],
      [136, 0],
      [300, 0],
      [528, 0],
      [1176, 0],
      [2080, 0],
    ],
    fix: "Recognize an ordered, contiguous strip with the same row bounds. Collapse it directly to its two endpoints. Keep the pairwise algorithm for gaps, overlapping regions and mixed rows.",
    patch: `diff --git a/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts b/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts
--- a/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts
+++ b/packages/table-core/src/features/cell-selection/cellSelectionGeometry.ts
@@ -111,6 +111,20 @@ function mergePair(
 export function mergeAdjacentCellSelectionBounds(
   input: ReadonlyArray<CellSelectionBounds>,
 ): Array<CellSelectionBounds> {
+  const first = input[0]
+  const last = input[input.length - 1]
+  if (first && last && input.length > 1 && input.every((cell, index) =>
+    cell.minRowIndex === first.minRowIndex &&
+    cell.maxRowIndex === first.maxRowIndex &&
+    (index === 0 || input[index - 1]?.maxColumnIndex === cell.minColumnIndex - 1)
+  )) {
+    return [{
+      minRowIndex: first.minRowIndex,
+      maxRowIndex: first.maxRowIndex,
+      minColumnIndex: first.minColumnIndex,
+      maxColumnIndex: last.maxColumnIndex,
+    }]
+  }
   const result = input.slice()
\x20
   for (let i = 0; i < result.length; i++) {
`,
  },
  {
    kind: "performance",
    name: "@tanstack/virtual-core",
    project: "TanStack Virtual",
    slug: "tanstack-virtual-core-lane-completion",
    file: "packages/virtual-core/src/index.ts",
    line: 3137,
    title: "TanStack Virtual rescans the lanes to decide when to stop",
    summary:
      "To compute a grid's height, `getTotalSize` walks backward until it finds the last item in each lane. Every step also searches from lane zero for a lane it still needs.",
    workload:
      "Use `n` lanes. Decreasing heights in the first row put the second row in reverse lane order. The backward walk encounters lanes in ascending order. Count checks for a missing endpoint over 12 layout reads, including the final search that finds none.",
    calculation:
      "Each read checks `1 + 2 + … + n` slots to find missing lanes, then `n` to confirm completion. Both versions also check `n` individual lanes. The counter removes the two searches on all 12 reads.",
    unit: "checks for missing lane endpoints",
    example: `import { Virtualizer } from "./package/packages/virtual-core/src/index.ts";

const createList = (count: number, lanes: number, estimateSize: (index: number) => number) =>
  new Virtualizer({
    count, lanes, estimateSize,
    getScrollElement: () => null,
    scrollToFn: () => {},
    observeElementOffset: () => {},
    observeElementRect: () => {},
  });

export const run = (n: number) => {
  const grid = createList(2 * n, n, index => index < n ? n - index : n + 1);
  return Array.from({ length: 12 }, () => grid.getTotalSize());
};`,
    controls: `export const controls = () => [0, 1, 3, 6, 15].map(count =>
  createList(count, 4, index => index % 3 === 0 ? 100 : 2).getTotalSize()
);`,
    probes: [
      ["val === null", "tallyWork(val === null)"],
      ["endByLane[item.lane] === null", "tallyWork(endByLane[item.lane] === null)"],
    ],
    action: "CheckLane",
    setup: ["0", "0"],
    step: ["12 * (i + 1 + (IF i = n THEN n ELSE 0))", "12"],
    original: "12 * ((n * (n + 1)) \\div 2 + 2 * n)",
    proposed: "12 * n",
    minimum: 2,
    samples: [
      [216, 48],
      [300, 60],
      [396, 72],
      [504, 84],
      [624, 96],
      [756, 108],
      [900, 120],
      [1224, 144],
      [2016, 192],
      [4176, 288],
      [7104, 384],
      [15264, 576],
      [26496, 768],
    ],
    fix: "Track the number of missing endpoints. Decrease it only when a lane receives its first endpoint. Reading the height still takes the maximum of all the occupied lanes.",
    patch: `diff --git a/packages/virtual-core/src/index.ts b/packages/virtual-core/src/index.ts
--- a/packages/virtual-core/src/index.ts
+++ b/packages/virtual-core/src/index.ts
@@ -3134,10 +3134,12 @@ export class Virtualizer<
     } else {
       const endByLane = Array<number | null>(this.options.lanes).fill(null)
       let endIndex = measurements.length - 1
-      while (endIndex >= 0 && endByLane.some((val) => val === null)) {
+      let missing = endByLane.length
+      while (endIndex >= 0 && missing > 0) {
         const item = measurements[endIndex]!
         if (endByLane[item.lane] === null) {
           endByLane[item.lane] = item.end
+          missing--
         }
\x20
         endIndex--
`,
  },
  {
    kind: "performance",
    name: "@tanstack/virtual-core",
    project: "TanStack Virtual",
    slug: "tanstack-virtual-core-snapshot-materialization",
    file: "packages/virtual-core/src/index.ts",
    line: 3172,
    title: "TanStack Virtual builds every row to save one measurement",
    summary:
      "A single column list stores each row's key until something needs the row object. Taking a scroll snapshot reads the objects before checking which rows have measurements. That defeats the deferred allocation.",
    workload:
      "Lay out `n` rows and measure only the first. Take a snapshot and count row objects the list materializes on demand. The snapshot contains a single row.",
    calculation:
      "Reading the entire list constructs `n` row objects. Checking the stored keys first avoids building objects for the other `n − 1` rows. The patch still inspects every key.",
    unit: "row objects created on demand",
    example: `import { Virtualizer } from "./package/packages/virtual-core/src/index.ts";

const createList = (count: number, lanes: number, estimateSize: (index: number) => number) =>
  new Virtualizer({
    count, lanes, estimateSize,
    getScrollElement: () => null,
    scrollToFn: () => {},
    observeElementOffset: () => {},
    observeElementRect: () => {},
  });

export const run = (n: number) => {
  const list = createList(n, 1, () => 24);
  list.getTotalSize();
  list.resizeItem(0, 28);
  return list.takeSnapshot();
};`,
    controls: `export const controls = () => [1, 2, 3].map(lanes => {
  const list = createList(8, lanes, () => 24);
  list.getTotalSize();
  const empty = list.takeSnapshot();
  list.resizeItem(5, 21);
  list.resizeItem(1, 29);
  return [empty, list.takeSnapshot(), list.takeSnapshot()];
});`,
    probes: [
      [
        "v = target[i] = {",
        "tallyWork(0, 1); v = target[i] = {",
        "packages/virtual-core/src/lazy-measurements.ts",
      ],
    ],
    action: "ReadSnapshotRow",
    setup: ["0", "0"],
    step: ["1", "IF i = 1 THEN 1 ELSE 0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Check the key in the existing storage before reading the row. The key can come from a previous row object or a slot that still holds only the key. Preserve snapshot order and the path for multiple lanes.",
    patch: `diff --git a/packages/virtual-core/src/index.ts b/packages/virtual-core/src/index.ts
--- a/packages/virtual-core/src/index.ts
+++ b/packages/virtual-core/src/index.ts
@@ -3169,8 +3169,12 @@ export class Virtualizer<
     // (i.e., have been measured). We build VirtualItem objects with the
     // current start/size/end so they can be persisted as plain data.
     const m = this.getMeasurements()
-    for (const item of m) {
-      if (item && this.itemSizeCache.has(item.key)) {
+    const slots = this._singleLaneMeasurements?.items ?? m
+    for (let index = 0; index < m.length; index++) {
+      const slot = slots[index]
+      if (slot !== undefined && this.itemSizeCache.has(getMeasurementKey(slot))) {
+        const item = m[index]
+        if (!item) continue
         // Force materialization (lazy path) and copy plain fields.
         snapshot.push({
           index: item.index,
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-additive-tracks",
    file: "src/animation/AnimationUtils.js",
    line: 280,
    title: "Three.js rescans the animation for every reference track",
    summary:
      "`makeClipAdditive` searches from the first target track for every reference track. Even when it uses an animation as its own reference, the last lookup walks through the entire clip.",
    workload:
      "Convert a clip of `n` numeric tracks with distinct names. Count reads of track names while matching.",
    calculation:
      "The matching tracks appear at positions one through `n`. Two reads per comparison give `2(1 + 2 + … + n)`. Building the index reads `n` names and looking up the reference tracks reads another `n`.",
    unit: "track name reads",
    example: `import { AnimationClip } from "./package/src/animation/AnimationClip.js";
import { NumberKeyframeTrack } from "./package/src/animation/tracks/NumberKeyframeTrack.js";
import { makeClipAdditive } from "./package/src/animation/AnimationUtils.js";

export const run = (n: number) => {
  const tracks = Array.from({ length: n }, (_, index) =>
    new NumberKeyframeTrack("part" + index + ".weight", [0, 1], [index, index + 1])
  );
  const clip = makeClipAdditive(new AnimationClip("run", 1, tracks));
  return clip.tracks.map(track => track.values);
};`,
    controls: `export const controls = () => {
  const getClip = (names: string[]) => new AnimationClip("clip", 1, names.map((name, index) =>
    new NumberKeyframeTrack(name, [0, 1], [index + 2, index + 3])));
  return makeClipAdditive(getClip(["x", "x", "z"]), 0, getClip(["x", "y"])).tracks.map(track => track.values);
};`,
    probes: [
      ["track.name", "tallyWork(track.name)"],
      ["referenceTrack.name", "tallyWork(referenceTrack.name)"],
    ],
    action: "MatchTrack",
    setup: ["0", "size"],
    step: ["2 * i", "1"],
    original: "n * (n + 1)",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [20, 8],
      [30, 10],
      [42, 12],
      [56, 14],
      [72, 16],
      [90, 18],
      [110, 20],
      [156, 24],
      [272, 32],
      [600, 48],
      [1056, 64],
      [2352, 96],
      [4160, 128],
    ],
    fix: "Index the target tracks by type and name once. Keep the first match for duplicate keys. This uses extra space proportional to the number of distinct tracks.",
    patch: `diff --git a/src/animation/AnimationUtils.js b/src/animation/AnimationUtils.js
--- a/src/animation/AnimationUtils.js
+++ b/src/animation/AnimationUtils.js
@@ -266,6 +266,18 @@ function makeClipAdditive( targetClip, referenceFrame = 0, referenceClip = targe
\x20
\x20	const numTracks = referenceClip.tracks.length;
\x20	const referenceTime = referenceFrame / fps;
+	const targets = new Map();
+
+	for ( const track of targetClip.tracks ) {
+
+		const type = track.ValueTypeName;
+		if ( ! targets.has( type ) ) targets.set( type, new Map() );
+		const names = targets.get( type );
+		const name = track.name;
+		if ( ! names.has( name ) ) names.set( name, track );
+
+	}
+
\x20
\x20	// Make each track's values relative to the values at the reference frame
\x20	for ( let i = 0; i < numTracks; ++ i ) {
@@ -277,12 +289,7 @@ function makeClipAdditive( targetClip, referenceFrame = 0, referenceClip = targe
\x20		if ( referenceTrackType === 'bool' || referenceTrackType === 'string' ) continue;
\x20
\x20		// Find the track in the target clip whose name and type matches the reference track
-		const targetTrack = targetClip.tracks.find( function ( track ) {
-
-			return track.name === referenceTrack.name
-				&& track.ValueTypeName === referenceTrackType;
-
-		} );
+		const targetTrack = targets.get( referenceTrackType )?.get( referenceTrack.name );
\x20
\x20		if ( targetTrack === undefined ) continue;
\x20
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-arc-samples",
    file: "src/extras/core/Curve.js",
    line: 173,
    title: "Three.js allocates a vector at every arc length sample",
    summary:
      "`Curve.getLengths` measures the distance between consecutive points. Each call to `getPoint` allocates a new vector on a quadratic Bézier curve. The loop only needs the current point and the previous one.",
    workload:
      "Divide a quadratic curve into `n` intervals. Count vectors created by the default target argument to `getPoint`, including the sample at zero.",
    calculation:
      "The endpoints and interior samples need `n + 1` evaluations. Alternating two targets leaves two default allocations. Both versions evaluate the curve at every sample.",
    unit: "sample vectors",
    example: `import { Vector2 } from "./package/src/math/Vector2.js";
import { QuadraticBezierCurve } from "./package/src/extras/curves/QuadraticBezierCurve.js";

export const run = (n: number) => {
  const curve = new QuadraticBezierCurve(new Vector2(0, 0), new Vector2(3, 5), new Vector2(8, 0));
  return curve.getLengths(n);
};`,
    controls: `export const controls = () => [1, 2, 12].map(count => new QuadraticBezierCurve().getLengths(count));`,
    probes: [
      [
        "optionalTarget = new Vector2()",
        "optionalTarget = tallyWork(new Vector2())",
        "src/extras/curves/QuadraticBezierCurve.js",
      ],
    ],
    action: "SampleCurve",
    setup: ["1", "1"],
    step: ["1", "IF i = 1 THEN 1 ELSE 0"],
    original: "n + 1",
    proposed: "2",
    minimum: 2,
    samples: [
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 2],
      [9, 2],
      [10, 2],
      [11, 2],
      [13, 2],
      [17, 2],
      [25, 2],
      [33, 2],
      [49, 2],
      [65, 2],
    ],
    fix: "Keep the previous two vectors and alternate them. Pass the older one as the next output target. This saves allocations on curves that support the optional target and return independent samples.",
    patch: `diff --git a/src/extras/core/Curve.js b/src/extras/core/Curve.js
--- a/src/extras/core/Curve.js
+++ b/src/extras/core/Curve.js
@@ -163,16 +163,17 @@ class Curve {
\x20		this.needsUpdate = false;
\x20
\x20		const cache = [];
-		let current, last = this.getPoint( 0 );
+		let spare, last = this.getPoint( 0 );
\x20		let sum = 0;
\x20
\x20		cache.push( 0 );
\x20
\x20		for ( let p = 1; p <= divisions; p ++ ) {
\x20
-			current = this.getPoint( p / divisions );
+			const current = this.getPoint( p / divisions, spare );
\x20			sum += current.distanceTo( last );
\x20			cache.push( sum );
+			spare = last;
\x20			last = current;
\x20
\x20		}
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-listener-registration",
    file: "src/core/EventDispatcher.js",
    line: 43,
    title: "Three.js checks every earlier listener on registration",
    summary:
      "`EventDispatcher.addEventListener` searches the whole array to reject duplicates. Adding a different listener every time makes the next search one entry longer.",
    workload:
      "Register `n + 1` distinct listeners for one event. Count each array entry examined by `indexOf` or one `Set.add` call per registration. The model treats a set operation as one lookup.",
    calculation:
      "The first registration scans an empty list and the last scans `n` listeners. The total is `n(n + 1)/2`. A set needs one insertion per listener, or `n + 1` insertions.",
    unit: "membership checks",
    example: `import { EventDispatcher } from "./package/src/core/EventDispatcher.js";

export const run = (n: number) => {
  const bus = new EventDispatcher();
  const seen: number[] = [];
  for (let index = 0; index <= n; index++) {
    bus.addEventListener("tick", () => seen.push(index));
  }
  bus.dispatchEvent({ type: "tick" });
  return seen;
};`,
    controls: `export const controls = () => {
  const bus = new EventDispatcher();
  const seen: number[] = [];
  const second = () => seen.push(2);
  const first = () => { seen.push(1); bus.removeEventListener("tick", second); };
  bus.addEventListener("tick", first);
  bus.addEventListener("tick", first);
  bus.addEventListener("tick", second);
  bus.dispatchEvent({ type: "tick" });
  bus.dispatchEvent({ type: "tick" });
  return [seen, bus.hasEventListener("tick", first), bus.hasEventListener("tick", second)];
};`,
    probes: [
      [
        "listeners[ type ].indexOf( listener ) === - 1",
        'new Proxy(listeners[ type ], {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n}).indexOf( listener ) === - 1',
      ],
      ["listeners[ type ].add( listener )", "tallyWork(listeners[ type ].add( listener ))"],
    ],
    action: "AddListener",
    setup: ["0", "1"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n + 1",
    minimum: 3,
    samples: [
      [10, 5],
      [15, 6],
      [21, 7],
      [28, 8],
      [36, 9],
      [45, 10],
      [55, 11],
      [78, 13],
      [136, 17],
      [300, 25],
      [528, 33],
      [1176, 49],
      [2080, 65],
    ],
    fix: "Use a set for each event type. A set preserves registration order and ignores duplicates. Snapshot it before dispatch so a callback can still remove another listener without changing the current delivery.",
    patch: `diff --git a/src/core/EventDispatcher.js b/src/core/EventDispatcher.js
--- a/src/core/EventDispatcher.js
+++ b/src/core/EventDispatcher.js
@@ -36,15 +36,11 @@ class EventDispatcher {
\x20
\x20		if ( listeners[ type ] === undefined ) {
\x20
-			listeners[ type ] = [];
+			listeners[ type ] = new Set();
\x20
\x20		}
\x20
-		if ( listeners[ type ].indexOf( listener ) === - 1 ) {
-
-			listeners[ type ].push( listener );
-
-		}
+		listeners[ type ].add( listener );
\x20
\x20	}
\x20
@@ -61,7 +57,7 @@ class EventDispatcher {
\x20
\x20		if ( listeners === undefined ) return false;
\x20
-		return listeners[ type ] !== undefined && listeners[ type ].indexOf( listener ) !== - 1;
+		return listeners[ type ] !== undefined && listeners[ type ].has( listener );
\x20
\x20	}
\x20
@@ -77,19 +73,7 @@ class EventDispatcher {
\x20
\x20		if ( listeners === undefined ) return;
\x20
-		const listenerArray = listeners[ type ];
-
-		if ( listenerArray !== undefined ) {
-
-			const index = listenerArray.indexOf( listener );
-
-			if ( index !== - 1 ) {
-
-				listenerArray.splice( index, 1 );
-
-			}
-
-		}
+		listeners[ type ]?.delete( listener );
\x20
\x20	}
\x20
@@ -111,7 +95,7 @@ class EventDispatcher {
\x20			event.target = this;
\x20
\x20			// Make a copy, in case listeners are removed while iterating.
-			const array = listenerArray.slice( 0 );
+			const array = Array.from( listenerArray );
\x20
\x20			for ( let i = 0, l = array.length; i < l; i ++ ) {
\x20
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-path-search",
    file: "src/extras/core/CurvePath.js",
    line: 109,
    title: "Three.js starts each path lookup at the first segment",
    summary:
      "`CurvePath.getPoint` already has the cumulative segment lengths in sorted order. It scans them from the start to locate each requested point.",
    workload:
      "Sample the center of every segment on a path of `n` unit lines. Count comparisons with the requested distance.",
    calculation:
      "The original checks `1 + 2 + … + n` distances. The patch checks the predicted end for each segment and the previous end for every segment except the first. That adds up to `2n − 1` checks.",
    unit: "distance comparisons",
    example: `import { Vector2 } from "./package/src/math/Vector2.js";
import { Path } from "./package/src/extras/core/Path.js";

export const run = (n: number) => {
  const points = Array.from({ length: n + 1 }, (_, index) => new Vector2(index, 0));
  const path = new Path(points);
  return Array.from({ length: n }, (_, index) =>
    path.getPoint((index + 0.5) / n).toArray()
  );
};`,
    controls: `export const controls = () => {
  const path = new Path([0, 0, 1, 1, 2, 4].map(x => new Vector2(x, 0)));
  return [0, 0.25, 0.45, 0.5, 1].map(value => path.getPoint(value).toArray());
};`,
    probes: [
      ["curveLengths[ i ] >= d", "tallyWork(curveLengths[ i ] >= d)"],
      ["curveLengths[ i - 1 ] >= d", "tallyWork(curveLengths[ i - 1 ] >= d)"],
    ],
    action: "FindSegment",
    setup: ["0", "0"],
    step: ["i", "IF i = 1 THEN 1 ELSE 2"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "2 * n - 1",
    minimum: 3,
    samples: [
      [10, 7],
      [15, 9],
      [21, 11],
      [28, 13],
      [36, 15],
      [45, 17],
      [55, 19],
      [78, 23],
      [136, 31],
      [300, 47],
      [528, 63],
      [1176, 95],
      [2080, 127],
    ],
    fix: "Try the position implied by the fraction, then halve the search range on a miss. Check the previous length before accepting a segment so a shared endpoint still belongs to the first match. Uneven segments can require more comparisons.",
    patch: `diff --git a/src/extras/core/CurvePath.js b/src/extras/core/CurvePath.js
--- a/src/extras/core/CurvePath.js
+++ b/src/extras/core/CurvePath.js
@@ -100,14 +100,22 @@ class CurvePath extends Curve {
\x20
\x20		const d = t * this.getLength();
\x20		const curveLengths = this.getCurveLengths();
-		let i = 0;
+		let low = 0;
+		let high = curveLengths.length - 1;
+		let i = Math.min( high, Math.max( 0, Math.floor( t * curveLengths.length ) ) );
\x20
-		// To think about boundaries points.
-
-		while ( i < curveLengths.length ) {
+		while ( low <= high && i >= 0 ) {
\x20
\x20			if ( curveLengths[ i ] >= d ) {
\x20
+				if ( i > 0 && curveLengths[ i - 1 ] >= d ) {
+
+					high = i - 1;
+					i = Math.floor( ( low + high ) / 2 );
+					continue;
+
+				}
+
\x20				const diff = curveLengths[ i ] - d;
\x20				const curve = this.curves[ i ];
\x20
@@ -118,14 +126,13 @@ class CurvePath extends Curve {
\x20
\x20			}
\x20
-			i ++;
+			low = i + 1;
+			i = Math.floor( ( low + high ) / 2 );
\x20
\x20		}
\x20
\x20		return null;
\x20
-		// loop where sum != 0, sum > d , sum+1 <d
-
\x20	}
\x20
\x20	getLength() {
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-ring-directions",
    file: "src/geometries/RingGeometry.js",
    line: 82,
    title: "Three.js computes each ring direction again at every radius",
    summary:
      "`RingGeometry` traverses each concentric circle in turn. At the same angle on different circles, only the radius changes. The loop evaluates both trigonometric functions again.",
    workload:
      "Build `n + 1` circles with 32 angular segments and a repeated endpoint. Count the sine and cosine calls for those 33 directions on each circle.",
    calculation:
      "At 33 angles, one sine and one cosine each make 66 calls per circle. Computing the direction before traversing the `n + 1` radii leaves 66 calls for the whole ring.",
    unit: "trigonometric calls",
    example: `import { RingGeometry } from "./package/src/geometries/RingGeometry.js";

export const run = (n: number) => {
  const geometry = new RingGeometry(0.1, 1, 32, n);
  return [geometry.index.array, ...Object.values(geometry.attributes).map(attribute => attribute.array)];
};`,
    controls: `export const controls = () => {
  const geometry = new RingGeometry(0, 1.5, 7, 3, 0.44, 1.2);
  return [geometry.attributes.position.array, geometry.attributes.uv.array];
};`,
    probes: [
      ["Math.cos( segment )", "tallyWork(Math.cos( segment ))"],
      ["Math.sin( segment )", "tallyWork(Math.sin( segment ))"],
    ],
    action: "DrawCircle",
    setup: ["2 * 33", "2 * 33"],
    step: ["2 * 33", "0"],
    original: "66 * (n + 1)",
    proposed: "66",
    minimum: 2,
    samples: [
      [330, 66],
      [396, 66],
      [462, 66],
      [528, 66],
      [594, 66],
      [660, 66],
      [726, 66],
      [858, 66],
      [1122, 66],
      [1650, 66],
      [2178, 66],
      [3234, 66],
      [4290, 66],
    ],
    fix: "Traverse one angle at a time. Step through the radii in their original order and write positions, normals and texture coordinates at their original offsets. Allocate the three attributes up front so these writes do not grow sparse arrays.",
    patch: `diff --git a/src/geometries/RingGeometry.js b/src/geometries/RingGeometry.js
--- a/src/geometries/RingGeometry.js
+++ b/src/geometries/RingGeometry.js
@@ -56,51 +56,46 @@ class RingGeometry extends BufferGeometry {
\x20		// buffers
\x20
\x20		const indices = [];
-		const vertices = [];
-		const normals = [];
-		const uvs = [];
+		const count = ( Math.floor( thetaSegments ) + 1 ) * ( Math.floor( phiSegments ) + 1 );
+		const position = new Float32BufferAttribute( count * 3, 3 );
+		const normal = new Float32BufferAttribute( count * 3, 3 );
+		const texture = new Float32BufferAttribute( count * 2, 2 );
+		const vertices = position.array;
+		const normals = normal.array;
+		const uvs = texture.array;
\x20
\x20		// some helper variables
\x20
-		let radius = innerRadius;
\x20		const radiusStep = ( ( outerRadius - innerRadius ) / phiSegments );
\x20		const vertex = new Vector3();
\x20		const uv = new Vector2();
\x20
\x20		// generate vertices, normals and uvs
\x20
-		for ( let j = 0; j <= phiSegments; j ++ ) {
+		const width = Math.floor( thetaSegments ) + 1;
+		for ( let i = 0; i <= thetaSegments; i ++ ) {
\x20
-			for ( let i = 0; i <= thetaSegments; i ++ ) {
+			const segment = thetaStart + i / thetaSegments * thetaLength;
+			const cos = Math.cos( segment );
+			const sin = Math.sin( segment );
+			let radius = innerRadius;
\x20
-				// values are generate from the inside of the ring to the outside
+			for ( let j = 0; j <= phiSegments; j ++ ) {
\x20
-				const segment = thetaStart + i / thetaSegments * thetaLength;
+				const offset = j * width + i;
+				vertex.x = radius * cos;
+				vertex.y = radius * sin;
+				vertex.toArray( vertices, 3 * offset );
\x20
-				// vertex
-
-				vertex.x = radius * Math.cos( segment );
-				vertex.y = radius * Math.sin( segment );
-
-				vertices.push( vertex.x, vertex.y, vertex.z );
-
-				// normal
-
-				normals.push( 0, 0, 1 );
-
-				// uv
+				normals[ 3 * offset + 2 ] = 1;
\x20
\x20				uv.x = ( vertex.x / outerRadius + 1 ) / 2;
\x20				uv.y = ( vertex.y / outerRadius + 1 ) / 2;
-
-				uvs.push( uv.x, uv.y );
+				uv.toArray( uvs, 2 * offset );
+				radius += radiusStep;
\x20
\x20			}
\x20
-			// increase the radius for next row of vertices
-
-			radius += radiusStep;
-
\x20		}
\x20
\x20		// indices
@@ -130,9 +125,9 @@ class RingGeometry extends BufferGeometry {
\x20		// build geometry
\x20
\x20		this.setIndex( indices );
-		this.setAttribute( 'position', new Float32BufferAttribute( vertices, 3 ) );
-		this.setAttribute( 'normal', new Float32BufferAttribute( normals, 3 ) );
-		this.setAttribute( 'uv', new Float32BufferAttribute( uvs, 2 ) );
+		this.setAttribute( 'position', position );
+		this.setAttribute( 'normal', normal );
+		this.setAttribute( 'uv', texture );
\x20
\x20	}
\x20
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-subclip-range",
    file: "src/animation/AnimationUtils.js",
    line: 203,
    title: "Three.js scans keyframes past the end of a subclip",
    summary:
      "`subclip` tests every keyframe against the requested range. On a valid track, times are in order. After the first frame outside the upper bound, no later key can fall inside.",
    workload:
      "Extract the first frame of a track containing `n` keys one second apart. Count conversions from key time to frame number. The clip still has to be cloned.",
    calculation:
      "The loop converts all `n` keys. The first key falls inside the requested interval and the second reaches its upper bound. Ordered key times let the loop stop after those two conversions.",
    unit: "frame conversions",
    example: `import { AnimationClip } from "./package/src/animation/AnimationClip.js";
import { NumberKeyframeTrack } from "./package/src/animation/tracks/NumberKeyframeTrack.js";
import { subclip } from "./package/src/animation/AnimationUtils.js";

export const run = (n: number) => {
  const times = Array.from({ length: n }, (_, index) => index);
  const track = new NumberKeyframeTrack(".weight", times, times);
  const clip = new AnimationClip("long", n, [track]);
  return subclip(clip, "start", 0, 1, 1).tracks.map(part => [part.times, part.values]);
};`,
    controls: `export const controls = () => {
  const track = new NumberKeyframeTrack(".weight", [0, 1, 1, 3], [10, 20, 30, 40]);
  const clip = new AnimationClip("source", 3, [track]);
  return [[1, 3, 1], [1, 6, 1], [5, 6, 1], [-2, 1, -1]].map(([start, end, fps]) =>
    subclip(clip, "part", start, end, fps).tracks.map(part => [part.times, part.values]));
};`,
    probes: [["track.times[ j ] * fps", "tallyWork(track.times[ j ] * fps)"]],
    action: "ConvertFrame",
    setup: ["0", "0"],
    step: ["1", "IF i <= 2 THEN 1 ELSE 0"],
    original: "n",
    proposed: "2",
    minimum: 3,
    samples: [
      [4, 2],
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 2],
      [9, 2],
      [10, 2],
      [12, 2],
      [16, 2],
      [24, 2],
      [32, 2],
      [48, 2],
      [64, 2],
    ],
    fix: "For positive frame rates, stop at the first excluded frame on the right. Keep scanning for nonpositive rates and continue skipping frames before the start.",
    patch: `diff --git a/src/animation/AnimationUtils.js b/src/animation/AnimationUtils.js
--- a/src/animation/AnimationUtils.js
+++ b/src/animation/AnimationUtils.js
@@ -200,6 +200,7 @@ function subclip( sourceClip, name, startFrame, endFrame, fps = 30 ) {
\x20
\x20			const frame = track.times[ j ] * fps;
\x20
+			if ( fps > 0 && frame >= endFrame ) break;
\x20			if ( frame < startFrame || frame >= endFrame ) continue;
\x20
\x20			times.push( track.times[ j ] );
`,
  },
  {
    kind: "performance",
    name: "underscore",
    project: "Underscore",
    slug: "underscore-intersection-misses",
    file: "modules/intersection.js",
    line: 14,
    title: "Underscore retries every failed intersection lookup",
    summary:
      "`intersection` checks for duplicates only among successful matches. When an absent category repeats, every row triggers another full scan of the second list.",
    workload:
      "Look for a repeated category in a list of `n` other categories. Count equality comparisons and set operations over `n` rows. A miss does not enter the result.",
    calculation:
      "All `n` searches read `n` entries. Remembering the first miss leaves a single scan of `n` entries, `n` set checks and one insertion.",
    unit: "membership operations",
    example: `import intersection from "./package/modules/intersection.js";

export const run = (n: number) => intersection(Array(n).fill(-1), Array.from({ length: n }, (_, index) => index));`,
    controls: `export const controls = () => [intersection([1, 2, 2, NaN, 1], [1, 2, NaN], [2, 3, NaN]), intersection([1, 1, 2]), intersection([0, -0], [0])];`,
    probes: [
      ["array[idx] === item", "tallyWork(array[idx] === item)", "modules/_createIndexFinder.js"],
      ["tested.has(item)", "tallyWork(tested.has(item))"],
      ["tested.add(item)", "tallyWork(tested.add(item))"],
    ],
    action: "CheckCategory",
    setup: ["0", "0"],
    step: ["n", "IF i = 1 THEN n + 2 ELSE 1"],
    original: "n * n",
    proposed: "2 * n + 1",
    minimum: 3,
    samples: [
      [16, 9],
      [25, 11],
      [36, 13],
      [49, 15],
      [64, 17],
      [81, 19],
      [100, 21],
      [144, 25],
      [256, 33],
      [576, 49],
      [1024, 65],
      [2304, 97],
      [4096, 129],
    ],
    fix: "Remember categories already tested, including misses. Keep the existing comparison for `NaN`. The set trades storage for fewer searches and assumes the lists stay fixed during the call.",
    patch: `diff --git a/modules/intersection.js b/modules/intersection.js
--- a/modules/intersection.js
+++ b/modules/intersection.js
@@ -6,9 +6,13 @@ import contains from './contains.js';
 export default function intersection(array) {
   var result = [];
   var argsLength = arguments.length;
+  var tested = typeof Set === 'function' ? new Set() : null;
   for (var i = 0, length = getLength(array); i < length; i++) {
     var item = array[i];
-    if (contains(result, item)) continue;
+    if (tested && item === item) {
+      if (tested.has(item)) continue;
+      tested.add(item);
+    } else if (contains(result, item)) continue;
     var j;
     for (j = 1; j < argsLength; j++) {
       if (!contains(arguments[j], item)) break;
`,
  },
  {
    kind: "performance",
    name: "underscore",
    project: "Underscore",
    slug: "underscore-nan-search",
    file: "modules/_createIndexFinder.js",
    line: 20,
    title: "Underscore copies the search range before looking for NaN",
    summary:
      "Passing `NaN` to `indexOf` makes a slice of the search range. Looking for each missing reading in a row of missing values copies every remaining suffix before checking the first element.",
    workload:
      "Find every missing reading in an array of `n` missing readings. Resume each search after the previous match. Count reads of numbered slots on the source. Each match is at the start of its search range.",
    calculation:
      "Slicing copies `n` entries, then `n − 1`, down to one. Reading directly from the requested offset needs one source read for each of the `n` matches.",
    unit: "input element reads",
    example: `import indexOf from "./package/modules/indexOf.js";

export const run = (n: number) => {
  const values = Array(n).fill(NaN);
  const missing = [];
  let start = 0;
  while (start < values.length) {
    const match = indexOf(values, NaN, start);
    if (match === -1) break;
    missing.push(match);
    start = match + 1;
  }
  return missing;
};`,
    controls: `import lastIndexOf from "./package/modules/lastIndexOf.js";
export const controls = () => [0, -3, -1, 2, 1.5, 10, -10].map(start => [indexOf([1, NaN, 3, NaN], NaN, start), lastIndexOf([new Number(NaN), 2, 3, NaN], NaN, start)]);`,
    probes: [
      [
        "Array(n).fill(NaN)",
        'new Proxy(Array(n).fill(NaN), {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n})',
        "workload.ts",
      ],
    ],
    action: "FindMissing",
    setup: ["0", "0"],
    step: ["n - i + 1", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Scan the requested interval directly for integral bounds. Keep the existing predicate for boxed numbers and retain the old normalization for fractional bounds.",
    patch: `diff --git a/modules/_createIndexFinder.js b/modules/_createIndexFinder.js
--- a/modules/_createIndexFinder.js
+++ b/modules/_createIndexFinder.js
@@ -17,6 +17,12 @@ export default function createIndexFinder(dir, predicateFind, sortedIndex) {
       return array[idx] === item ? idx : -1;
     }
     if (item !== item) {
+      if (i % 1 === 0 && length % 1 === 0) {
+        for (idx = dir > 0 ? i : length - 1; idx >= i && idx < length; idx += dir) {
+          if (isNaN(array[idx])) return idx;
+        }
+        return -1;
+      }
       idx = predicateFind(slice.call(array, i, length), isNaN);
       return idx >= 0 ? idx + i : -1;
     }
`,
  },
  {
    kind: "performance",
    name: "underscore",
    project: "Underscore",
    slug: "underscore-uniq-scan",
    file: "modules/uniq.js",
    line: 31,
    title: "Underscore's uniq made a quadratic number of comparisons",
    summary:
      "For unsorted input without an iteratee, `uniq` calls `contains` on its output for each value. Each new distinct value adds another element to scan.",
    workload:
      "Deduplicate two consecutive copies of `n` distinct IDs. Scanning the first copy takes `n(n - 1)/2` comparisons. Scanning the second takes `n(n + 1)/2`. Count each set lookup or insertion as one operation.",
    calculation:
      "The two comparison counts sum to `n²`. The patch tests all `2n` IDs for membership and inserts the `n` distinct ones. The model counts those `3n` operations equally.",
    unit: "membership operations",
    example: `import uniq from "./package/modules/uniq.js";

export const run = (n: number) => {
  const ids = Array.from({ length: n }, (_, index) => index);
  return uniq(ids.concat(ids));
};`,
    controls: `export const controls = () => [uniq([0, -0, NaN, NaN, undefined, , 1, 1]), uniq([new Number(NaN), NaN]), uniq([1, 2, -2], Math.abs), uniq([2, 2, 4], true)];`,
    probes: [
      ["array[idx] === item", "tallyWork(array[idx] === item)", "modules/_createIndexFinder.js"],
      ["distinct.has(value)", "tallyWork(distinct.has(value))"],
      ["distinct.add(value)", "tallyWork(distinct.add(value))"],
    ],
    action: "DeduplicateId",
    setup: ["0", "0"],
    step: ["(i - 1) + i", "2 + 1"],
    original: "n * n",
    proposed: "3 * n",
    minimum: 4,
    samples: [
      [16, 12],
      [25, 15],
      [36, 18],
      [49, 21],
      [64, 24],
      [81, 27],
      [100, 30],
      [144, 36],
      [256, 48],
      [576, 72],
      [1024, 96],
      [2304, 144],
      [4096, 192],
    ],
    fix: "For unsorted input without an iteratee, use a set when available. Treat both signs of zero as the same key and keep the first value unchanged. Retain the existing `NaN` search and fall back to scanning when `Set` is unavailable.",
    patch: `diff --git a/modules/uniq.js b/modules/uniq.js
--- a/modules/uniq.js
+++ b/modules/uniq.js
@@ -16,6 +16,7 @@
   }
   if (iteratee != null) iteratee = cb(iteratee, context);
   var result = [];
+  var distinct = !isSorted && !iteratee && typeof Set === 'function' ? new Set() : null;
   var seen = [];
   for (var i = 0, length = getLength(array); i < length; i++) {
     var value = array[i],
@@ -28,6 +29,13 @@
         seen.push(computed);
         result.push(value);
       }
+    } else if (distinct && value === value) {
+      // Older sets distinguish signed zeros. Keep the original sign in computed.
+      value = computed === 0 ? 0 : computed;
+      if (!distinct.has(value)) {
+        distinct.add(value);
+        result.push(computed);
+      }
     } else if (!contains(result, value)) {
       result.push(value);
     }
`,
  },
  {
    kind: "performance",
    name: "zod",
    project: "Zod",
    slug: "zod-enum-reverse-lookup",
    file: "packages/zod/src/v4/core/util.ts",
    line: 279,
    title: "Zod searches a list to rediscover numeric enum pairs",
    summary:
      'TypeScript emits both a name and a reverse mapping for a numeric enum member. When Zod sees the reverse entry `0: "Ready"`, it searches the numeric list for zero. The `Ready` property already identifies that value.',
    workload:
      "Build an enum with `n` pairs in ascending order. Count indexed reads of the numeric list. Each reverse key scans up to its position. Each name also issues a search for `NaN`, which cannot match.",
    calculation:
      "The reverse keys read `1 + 2 + … + n` entries. The unsuccessful searches read another `n²`. Checking each pair directly leaves the numeric list untouched on this input. The model excludes object property lookups.",
    unit: "numeric list reads",
    example: `import { z } from "./package/packages/zod/src/v4/index.ts";

export const run = (n: number) => {
  const options: Record<string, string | number> = {};
  for (let index = 0; index < n; index++) {
    const key = "field" + index;
    options[key] = index;
    options[index] = key;
  }
  return z.enum(options).options;
};`,
    controls: `export const controls = () => [z.enum({ 0: "Ready", 1: "Done", Ready: 0, Done: 1 }).options, z.enum(["red", "green"]).options, z.enum({ Unknown: NaN, Zero: 0 }).options, z.enum({ 1: "Missing", Entry: 1, Other: 5, 7: "Seven" }).options];`,
    probes: [
      [
        'Object.values(entries).filter((v) => typeof v === "number")',
        'new Proxy(Object.values(entries).filter((v) => typeof v === "number"), {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n})',
      ],
    ],
    action: "CheckEnumPair",
    setup: ["0", "0"],
    step: ["n + i", "0"],
    original: "n * n + (n * (n + 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [26, 0],
      [40, 0],
      [57, 0],
      [77, 0],
      [100, 0],
      [126, 0],
      [155, 0],
      [222, 0],
      [392, 0],
      [876, 0],
      [1552, 0],
      [3480, 0],
      [6176, 0],
    ],
    fix: "For a reverse key, look up its name and check that the corresponding enumerable property maps back to that number. Skip searches for `NaN`. Fall back to the original scan for irregular pairs. This assumes plain enum data.",
    patch: `diff --git a/packages/zod/src/v4/core/util.ts b/packages/zod/src/v4/core/util.ts
--- a/packages/zod/src/v4/core/util.ts
+++ b/packages/zod/src/v4/core/util.ts
@@ -276,7 +276,14 @@ export function assert<T>(_: any): asserts _ is T {}
 export function getEnumValues(entries: EnumLike): EnumValue[] {
   const numericValues = Object.values(entries).filter((v) => typeof v === "number");
   const values = Object.entries(entries)
-    .filter(([k, _]) => numericValues.indexOf(+k) === -1)
+    .filter(([key, name]) => {
+      const index = +key;
+      if (Number.isNaN(index)) return true;
+      if (typeof name === "string" &&
+          Object.prototype.propertyIsEnumerable.call(entries, name) &&
+          entries[name] === index) return false;
+      return numericValues.indexOf(index) === -1;
+    })
     .map(([_, v]) => v);
   return values;
 }
`,
  },
  {
    kind: "performance",
    name: "zod",
    project: "Zod",
    slug: "zod-strict-shape-keys",
    file: "packages/zod/src/v3/types.ts",
    line: 2488,
    title: "Zod 3 searches the schema field list for each input key",
    summary:
      "Zod 3's strict object path calls `includes` on the schema keys for each incoming field. Even an object with exactly the declared fields repeatedly scans the same list.",
    workload:
      "Parse a matching record with `n` numeric fields in schema order. Count reads in the field membership test, separate from the subsequent validation of each field.",
    calculation:
      "The first key matches in one read, the second in two and so on for `n(n + 1)/2` reads. Building the set reads the array once, for `n` reads. The count excludes set operations.",
    unit: "field list reads",
    example: `import { z } from "./package/packages/zod/src/v3/index.ts";

export const run = (n: number) => {
  const values = Object.fromEntries(Array.from({ length: n }, (_, index) => ["field" + index, index]));
  const field = z.number();
  const schema = z.object(Object.fromEntries(Object.keys(values).map(key => [key, field]))).strict();
  return schema.parse(values);
};`,
    controls: `export const controls = () => [z.object({ id: z.number() }).passthrough().parse({ id: 1, title: "a" }), z.object({}).strict().parse({})];`,
    probes: [
      [
        "shapeKeys.includes(key)",
        'new Proxy(shapeKeys, {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n}).includes(key)',
      ],
      [
        "new Set(shapeKeys)",
        'new Set(new Proxy(shapeKeys, {\n  get(target, key, receiver) {\n    const value = Reflect.get(target, key, receiver);\n    return typeof key === "string" && /^[0-9]+$/.test(key) ? tallyWork(value) : value;\n  }\n}))',
      ],
    ],
    action: "CheckField",
    setup: ["0", "0"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Index the declared names once per check. Reuse the set for membership and keep the original key array for validation order.",
    patch: `diff --git a/packages/zod/src/v3/types.ts b/packages/zod/src/v3/types.ts
--- a/packages/zod/src/v3/types.ts
+++ b/packages/zod/src/v3/types.ts
@@ -2484,8 +2484,9 @@ export class ZodObject<
     const extraKeys: string[] = [];
\x20
     if (!(this._def.catchall instanceof ZodNever && this._def.unknownKeys === "strip")) {
+      const names = new Set(shapeKeys);
       for (const key in ctx.data) {
-        if (!shapeKeys.includes(key)) {
+        if (!names.has(key)) {
           extraKeys.push(key);
         }
       }
`,
  },
  {
    kind: "performance",
    name: "bezier-js",
    project: "Bézier.js",
    slug: "bezier-js-interpolation-json",
    file: "src/utils.js",
    line: 157,
    title: "Evaluating a high-degree curve serializes its control points",
    summary:
      "The general evaluator takes a deep copy of the points with a round trip through JSON. Its interpolation loop replaces entries in the working array without writing to the original point objects.",
    workload:
      "Evaluate a fifth-degree planar curve at `n` interior parameters. Count point records passed to the JSON serializer and retain the control points for comparison.",
    calculation:
      "The curve has six control points. The JSON path serializes all six for every evaluation. A shallow array copy isolates the rewritten slots and skips the serialization.",
    unit: "serialized point records",
    example: `import { Bezier } from "./package/src/bezier.js";

export const run = (n: number) => {
  const curve = new Bezier(Array.from({ length: 6 }, (_, x) => ({ x, y: x * x })));
  const samples = Array.from({ length: n }, (_, i) => curve.get((i + 1) / (n + 1)));
  return [samples, curve.points];
};`,
    controls: `export const controls = () => { const b = new Bezier([{x:0,y:1},{x:1,y:1},{x:2,y:2},{x:3,y:3},{x:4,y:5}]); return [b.get(0), b.get(0.5), b.get(1)]; };`,
    probes: [["JSON.stringify(points)", "JSON.stringify(tallyItems(points))"]],
    action: "EvaluateQuintic",
    setup: ["0", "0"],
    step: ["6", "0"],
    original: "6 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [24, 0],
      [30, 0],
      [36, 0],
      [42, 0],
      [48, 0],
      [54, 0],
      [60, 0],
      [72, 0],
      [96, 0],
      [144, 0],
      [192, 0],
      [288, 0],
      [384, 0],
    ],
    fix: "Copy only the point references into a working array. The first interpolation pass already creates new point objects for every surviving entry.",
    patch: `diff --git a/src/utils.js b/src/utils.js
--- a/src/utils.js
+++ b/src/utils.js
@@ -154,7 +154,7 @@ const utils = {
     }
\x20
     // higher order curves: use de Casteljau's computation
-    const dCpts = JSON.parse(JSON.stringify(points));
+    const dCpts = points.slice();
     while (dCpts.length > 1) {
       for (let i = 0; i < dCpts.length - 1; i++) {
         dCpts[i] = {
`,
  },
  {
    kind: "performance",
    name: "bezier-js",
    project: "Bézier.js",
    slug: "bezier-js-quadratic-padding",
    file: "src/utils.js",
    line: 135,
    title: "Every interior quadratic sample allocates a fourth control slot",
    summary:
      "The low-degree evaluator shares an expression between cubic and quadratic curves. To provide the unused fourth control point, it creates a four-entry array for every quadratic sample.",
    workload:
      "Evaluate a quadratic at `n` positions excluding its endpoints. Count temporary arrays that append the zero point and compare every coordinate.",
    calculation:
      "The fourth coefficient is already zero for a quadratic. Selecting a zero point directly removes one allocation per sample.",
    unit: "padded point arrays",
    example: `import { Bezier } from "./package/src/bezier.js";

export const run = (n: number) => {
  const curve = new Bezier(0, 0, 1, 2, 2, 0);
  return Array.from({ length: n }, (_, i) => curve.get((i + 1) / (n + 1)));
};`,
    controls: `export const controls = () => [new Bezier(0, 0, 1, 2, 2, 0).get(1), new Bezier(0, 0, 1, 1, 2, 2, 3, 3).get(0.4), new Bezier(0, 1, 2, 3, 4, 5, 6, 7, 8).get(0.5)];`,
    probes: [["[p[0], p[1], p[2], ZERO]", "tallyWork([p[0], p[1], p[2], ZERO])"]],
    action: "EvaluateQuadratic",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Select the fourth point separately and keep the existing coefficient arithmetic. The cubic path continues to read its actual fourth control point.",
    patch: `diff --git a/src/utils.js b/src/utils.js
--- a/src/utils.js
+++ b/src/utils.js
@@ -132,7 +132,7 @@ const utils = {
         c,
         d = 0;
       if (order === 2) {
-        p = [p[0], p[1], p[2], ZERO];
+
         a = mt2;
         b = mt * t * 2;
         c = t2;
@@ -142,13 +142,14 @@ const utils = {
         c = mt * t2 * 3;
         d = t * t2;
       }
+      const fourth = order === 2 ? ZERO : p[3];
       const ret = {
-        x: a * p[0].x + b * p[1].x + c * p[2].x + d * p[3].x,
-        y: a * p[0].y + b * p[1].y + c * p[2].y + d * p[3].y,
+        x: a * p[0].x + b * p[1].x + c * p[2].x + d * fourth.x,
+        y: a * p[0].y + b * p[1].y + c * p[2].y + d * fourth.y,
         t: t,
       };
       if (_3d) {
-        ret.z = a * p[0].z + b * p[1].z + c * p[2].z + d * p[3].z;
+        ret.z = a * p[0].z + b * p[1].z + c * p[2].z + d * fourth.z;
       }
       return ret;
     }
`,
  },
  {
    kind: "performance",
    name: "color",
    project: "Color",
    slug: "color-channel-reads",
    file: "index.js",
    line: 467,
    title: "Mixing two RGB colors constructs six extra colors",
    summary:
      "`mix` converts each input to RGB once. Reading red, green and blue then calls the model method again on each RGB color, copying the entire color for every scalar read.",
    workload:
      "Mix the same pair of translucent RGB colors `n` times at different weights. Count copies made by the same-model branch, including the two initial conversions per mix.",
    calculation:
      "Each mix makes two input copies and six more copies for the getters. A getter can read a channel directly when the current model matches the requested one.",
    unit: "same-model color copies",
    example: `import Color from "./package/index.js";

export const run = (n: number) => {
  const left = Color.rgb(160, 40, 50, 0.4);
  const right = Color.rgb(40, 90, 70, 0.9);
  return Array.from({ length: n }, (_, index) => left.mix(right, index / n).array());
};`,
    controls: `export const controls = () => { const red = Color.rgb(255, 0, 0); return [red.red(4).array(), red.array(), red.hue(), Color.hsl(135, 30, 20).green(), red.mix(Color('blue'), 1).hex()]; };`,
    probes: [["return new Color(this);", "tallyWork(0, 1); return new Color(this);"]],
    action: "ReadRgbChannel",
    setup: ["0", "0"],
    step: ["8", "2"],
    original: "8 * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [32, 8],
      [40, 10],
      [48, 12],
      [56, 14],
      [64, 16],
      [72, 18],
      [80, 20],
      [96, 24],
      [128, 32],
      [192, 48],
      [256, 64],
      [384, 96],
      [512, 128],
    ],
    fix: "Read the existing channel for a same-model getter. Keep the conversion for other models and the copy for setters so a write cannot change the source.",
    patch: `diff --git a/index.js b/index.js
--- a/index.js
+++ b/index.js
@@ -464,7 +464,7 @@ function getset(model, channel, modifier) {
 \t\t\treturn result;
 \t\t}
\x20
-		result = this[model]().color[channel];
+		result = (this.model === model ? this : this[model]()).color[channel];
 \t\tif (modifier) {
 \t\t\tresult = modifier(result);
 \t\t}
`,
  },
  {
    kind: "performance",
    name: "culori",
    project: "Culori",
    slug: "culori-average-filter",
    file: "src/average.js",
    line: 22,
    title: "Averaging RGB colors filters each channel twice",
    summary:
      "The palette average removes missing channel values before choosing its reducer. The default numeric reducer filters the same values again, copying an already dense list.",
    workload:
      "Average `n` RGB colors with explicit opacity. Count entries copied into filtered arrays across all four channels. Verify the standalone number reducer on missing values too.",
    calculation:
      "Four channels each produce two arrays of `n` defined values. Passing the already filtered list to a private mean calculation removes the second set of copies.",
    unit: "filtered values",
    example: `import { average, averageNumber } from "./package/src/index.js";

export const run = (n: number) => average(Array.from({ length: n }, (_, i) =>
  ({ mode: "rgb", r: i / n, g: 0, b: 0.5, alpha: 1 })));`,
    controls: `export const controls = () => [average(['red', 'green']), averageNumber([undefined, 2, 4]), averageNumber([]), average(['blue', 'red'], 'hsl')];`,
    probes: [
      [
        "cc.map(c => c[ch]).filter(val => val !== undefined)",
        "tallyItems(cc.map(c => c[ch]).filter(val => val !== undefined))",
      ],
      ["val.filter(v => v !== undefined)", "tallyItems(val.filter(v => v !== undefined))"],
    ],
    action: "CollectDefinedChannels",
    setup: ["0", "0"],
    step: ["8", "4"],
    original: "8 * n",
    proposed: "4 * n",
    minimum: 2,
    samples: [
      [32, 16],
      [40, 20],
      [48, 24],
      [56, 28],
      [64, 32],
      [72, 36],
      [80, 40],
      [96, 48],
      [128, 64],
      [192, 96],
      [256, 128],
      [384, 192],
      [512, 256],
    ],
    fix: "Let the standalone reducer keep accepting missing values. Use a shared arithmetic mean directly for the palette path, where the list is already nonempty and filtered.",
    patch: `diff --git a/src/average.js b/src/average.js
--- a/src/average.js
+++ b/src/average.js
@@ -18,9 +18,11 @@ const averageAngle = val => {
 \treturn angle < 0 ? 360 + angle : angle;
 };
\x20
+const mean = a => a.reduce((sum, v) => sum + v, 0) / a.length;
+
 const averageNumber = val => {
 \tlet a = val.filter(v => v !== undefined);
-	return a.length ? a.reduce((sum, v) => sum + v, 0) / a.length : undefined;
+	return a.length ? mean(a) : undefined;
 };
\x20
 const isfn = o => typeof o === 'function';
@@ -40,7 +42,7 @@ function average(colors, mode = 'rgb', overrides) {
 \t\t\t\t} else if (def.average && isfn(def.average[ch])) {
 \t\t\t\t\tfn = def.average[ch];
 \t\t\t\t} else {
-					fn = averageNumber;
+					fn = mean;
 \t\t\t\t}
 \t\t\t\tres[ch] = fn(arr, ch);
 \t\t\t}
`,
  },
  {
    kind: "performance",
    name: "culori",
    project: "Culori",
    slug: "culori-hue-normalization",
    file: "src/fixup/hue.js",
    line: 13,
    title: "Unwrapping hue angles normalizes each interior angle twice",
    summary:
      "The hue adjustment normalizes both the current angle and its predecessor. Every interior angle was already normalized on the preceding step.",
    workload:
      "Unwrap `n` evenly spaced hue values along the shorter arc, including angles beyond one turn. Count calls to the hue normalizer.",
    calculation:
      "The first angle needs one normalization and every subsequent angle needs two. Carrying the preceding normalized angle reduces that to one call for each defined value.",
    unit: "hue normalizations",
    example: `import { fixupHueShorter } from "./package/src/index.js";

export const run = (n: number) => fixupHueShorter(Array.from({ length: n }, (_, index) => index).map(index => 45 * index));`,
    controls: `export const controls = () => [fixupHueShorter([-120, 30, undefined, -90, 720]), fixupHueShorter([]), fixupHueShorter([180])];`,
    probes: [["hue % 360", "tallyWork(hue % 360)", "src/util/normalizeHue.js"]],
    action: "UnwrapHue",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN 1 ELSE 2", "1"],
    original: "2 * n - 1",
    proposed: "n",
    minimum: 2,
    samples: [
      [7, 4],
      [9, 5],
      [11, 6],
      [13, 7],
      [15, 8],
      [17, 9],
      [19, 10],
      [23, 12],
      [31, 16],
      [47, 24],
      [63, 32],
      [95, 48],
      [127, 64],
    ],
    fix: "Carry the normalized value into the next iteration. Keep the break at an undefined hue so the next run begins at its own absolute angle.",
    patch: `diff --git a/src/fixup/hue.js b/src/fixup/hue.js
--- a/src/fixup/hue.js
+++ b/src/fixup/hue.js
@@ -1,16 +1,16 @@
 import normalizeHue from '../util/normalizeHue.js';
\x20
 const hue = (hues, fn) => {
+	let previous;
 \treturn hues
-		.map((hue, idx, arr) => {
-			if (hue === undefined) {
-				return hue;
-			}
+		.map((hue, idx) => {
+			if (hue === undefined) return undefined;
 \t\t\tlet normalized = normalizeHue(hue);
-			if (idx === 0 || hues[idx - 1] === undefined) {
-				return normalized;
-			}
-			return fn(normalized - normalizeHue(arr[idx - 1]));
+			let delta = idx === 0 || hues[idx - 1] === undefined
+				? normalized
+				: fn(normalized - previous);
+			previous = normalized;
+			return delta;
 \t\t})
 \t\t.reduce((acc, curr) => {
 \t\t\tif (
`,
  },
  {
    kind: "performance",
    name: "culori",
    project: "Culori",
    slug: "culori-stop-search",
    file: "src/interpolate/interpolate.js",
    line: 109,
    title: "Gradient lookup scans all 257 stops for a sample near the end",
    summary:
      "The interpolator searches from the beginning for every sample. The gradient already has its stop positions in nondecreasing order.",
    workload:
      "Sample `n` distinct positions strictly inside the last interval of a gradient with 257 evenly spaced stops. Count comparisons in the interval search.",
    calculation:
      "The scan tests all 257 positions per sample. The endpoint checks put the answer in indices 1 through 256. Eight halvings locate the first stop at or above the sample.",
    unit: "stop comparisons",
    example: `import { interpolate } from "./package/src/index.js";

export const run = (n: number) => {
  const stops = Array.from({ length: 257 }, (_, index) =>
    ({ mode: "rgb", r: index / 256, g: 0, b: 0 }));
  const gradient = interpolate(stops);
  return Array.from({ length: n }, (_, i) => gradient(1 - (i + 1) / (256 * (n + 1))));
};`,
    controls: `export const controls = () => { const gradient = interpolate(['red', ['blue', 0.5], ['green', 0.5], 'white']); return [0, 0.1, 0.5, 0.51, 0.8, 1].map(gradient); };`,
    probes: [
      ["positions[idx] < t", "tallyWork(positions[idx] < t)"],
      ["positions[mid] < t", "tallyWork(positions[mid] < t)"],
    ],
    action: "LocateColorStop",
    setup: ["0", "0"],
    step: ["257", "8"],
    original: "257 * n",
    proposed: "8 * n",
    minimum: 2,
    samples: [
      [1028, 32],
      [1285, 40],
      [1542, 48],
      [1799, 56],
      [2056, 64],
      [2313, 72],
      [2570, 80],
      [3084, 96],
      [4112, 128],
      [6168, 192],
      [8224, 256],
      [12336, 384],
      [16448, 512],
    ],
    fix: "Search for the first qualifying stop by bisection. An exact tie keeps the earlier index, matching the linear scan when two stops share a position.",
    patch: `diff --git a/src/interpolate/interpolate.js b/src/interpolate/interpolate.js
--- a/src/interpolate/interpolate.js
+++ b/src/interpolate/interpolate.js
@@ -103,10 +103,12 @@ const interpolate_fn = (colors, mode = 'rgb', overrides, premap) => {
\x20
 \t\t// Convert \`t\` from [0, 1] to \`t0\` between the appropriate two colors.
 \t\t// First, look for the two colors between which \`t\` is located.
-		// Note: this can be optimized by searching for the index
-		// through bisection instead of start-to-end.
-		let idx = 0;
-		while (positions[idx] < t) idx++;
+		let idx = 1, high = n;
+		while (idx < high) {
+			let mid = Math.floor((idx + high) / 2);
+			if (positions[mid] < t) idx = mid + 1;
+			else high = mid;
+		}
 \t\tlet start = positions[idx - 1];
 \t\tlet delta = positions[idx] - start;
\x20
`,
  },
  {
    kind: "performance",
    name: "d3-array",
    project: "d3-array",
    slug: "d3-array-blur-copy",
    file: "src/blur.js",
    line: 28,
    title: "A two-axis blur copies a buffer it immediately overwrites",
    summary:
      "With both radii positive, the first horizontal pass reads the input and writes every position of the temporary buffer. The initial copy into that buffer has no reader.",
    workload:
      "Blur an `n`-by-`n` grid of floating-point values along both axes. Count the values copied by the initial slice and compare the complete blurred output.",
    calculation:
      "Copying the input writes `n²` values before the first pass. Allocating storage of the same type and length makes the first pass the first writer.",
    unit: "copied input values",
    example: `import { blur2 } from "./package/src/blur.js";

export const run = (n: number) => {
  const data = Float64Array.from({ length: n * n }, (_, i) => i % 7);
  return blur2({ data, width: n, height: n }, 2, 1.5).data;
};`,
    controls: `export const controls = () => [blur2({data: [1, 2, 3, 4], width: 2}, 0, 1).data, blur2({data: new Uint8Array([1, 2, 4, 8]), width: 2}, 1, 1).data];`,
    probes: [["values.slice()", "tallyItems(values.slice())"]],
    action: "StartImageBlur",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Allocate the intermediate buffer by length when both axes participate. Keep the copy for single-axis calls because those passes read the temporary buffer first.",
    patch: `diff --git a/src/blur.js b/src/blur.js
--- a/src/blur.js
+++ b/src/blur.js
@@ -25,7 +25,7 @@ function Blur2(blur) {
     if (!width || !height || (!rx && !ry)) return data;
     const blurx = rx && blur(rx);
     const blury = ry && blur(ry);
-    const temp = values.slice();
+    const temp = blurx && blury ? new values.constructor(values.length) : values.slice();
     if (blurx && blury) {
       blurh(blurx, temp, values, width, height);
       blurh(blurx, values, temp, width, height);
`,
  },
  {
    kind: "performance",
    name: "d3-array",
    project: "d3-array",
    slug: "d3-array-flat-prefixes",
    file: "src/group.js",
    line: 14,
    title: "Flattening grouped data copies every growing key prefix",
    summary:
      "`flatRollup` repeatedly flattens one level of the nested result. Each new row spreads the prefix accumulated so far, even when the current group has only one child.",
    workload:
      "Roll up one record by `n` successive keys and sum the prefix lengths copied by the flattening pass. Keep the returned key sequence and reduced value.",
    calculation:
      "The prefix lengths are one through `n − 1`. A depth-first traversal can keep one current path and copy it only when it emits a complete row.",
    unit: "prefix entries",
    example: `import { flatRollup, flatGroup } from "./package/src/group.js";

export const run = (n: number) => {
  const keys = Array.from({ length: n }, (_, i) => () => i);
  return flatRollup([42], group => group.length, ...keys);
};`,
    controls: `export const controls = () => [flatGroup([1, 3, 4, 1], x => x % 2, x => x), flatRollup([1, 2, 1], list => list.length, x => x), flatGroup([], x => x, x => x)];`,
    probes: [
      ["[...g, key, value]", "[...tallyItems(g), key, value]"],
      ["[...path, key, value]", "[...tallyItems(path), key, value]"],
    ],
    action: "AppendGroupingKey",
    setup: ["0", "0"],
    step: ["i - 1", "IF i = n THEN n - 1 ELSE 0"],
    original: "(n * (n - 1)) \\div 2",
    proposed: "n - 1",
    minimum: 3,
    samples: [
      [6, 3],
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [66, 11],
      [120, 15],
      [276, 23],
      [496, 31],
      [1128, 47],
      [2016, 63],
    ],
    fix: "Traverse the nested entries with a stack of iterators. Push a key on descent and pop it on return. Construct each output row once, in the original order.",
    patch: `diff --git a/src/group.js b/src/group.js
--- a/src/group.js
+++ b/src/group.js
@@ -10,10 +10,23 @@ export function groups(values, ...keys) {
 }
\x20
 function flatten(groups, keys) {
-  for (let i = 1, n = keys.length; i < n; ++i) {
-    groups = groups.flatMap(g => g.pop().map(([key, value]) => [...g, key, value]));
+  if (keys.length < 2) return groups;
+  const rows = [], path = [], stack = [groups[Symbol.iterator]()];
+  while (stack.length) {
+    const step = stack[stack.length - 1].next();
+    if (step.done) {
+      stack.pop();
+      path.pop();
+      continue;
+    }
+    const [key, value] = step.value;
+    if (stack.length === keys.length) rows.push([...path, key, value]);
+    else {
+      path.push(key);
+      stack.push(value[Symbol.iterator]());
+    }
   }
-  return groups;
+  return rows;
 }
\x20
 export function flatGroup(values, ...keys) {
`,
  },
  {
    kind: "performance",
    name: "d3-array",
    project: "d3-array",
    slug: "d3-array-leaf-rewrites",
    file: "src/group.js",
    line: 61,
    title: "Grouping rewrites every final bucket with itself",
    summary:
      "At the last key level, `group` already holds the arrays it should return. It still visits each entry, calls the identity reducer and writes the same array back into the map.",
    workload:
      "Group `n` numbers by their own values. Count map writes made by the second loop, after all values have entered their groups. Compare the ordered entries.",
    calculation:
      "Each of the `n` distinct keys gets a final write with the array already stored there. A real reduction or a further grouping level still needs that second pass.",
    unit: "redundant map writes",
    example: `import group, { rollup, groups } from "./package/src/group.js";

export const run = (n: number) => Array.from(group(Array.from({ length: n }, (_, index) => index), x => x));`,
    controls: `export const controls = () => [groups([1, 3, 4], x => x % 2, x => x), Array.from(rollup([1, 1, 2], list => list.length, x => x))];`,
    probes: [
      ["groups.set(key, regroup(values, i))", "tallyWork(groups.set(key, regroup(values, i)))"],
    ],
    action: "FinalizeGroup",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Return the grouped buckets as soon as the last key has been processed with the identity reducer. Preserve conversion to arrays for `groups` and keep custom reducers on their existing path.",
    patch: `diff --git a/src/group.js b/src/group.js
--- a/src/group.js
+++ b/src/group.js
@@ -57,6 +57,7 @@ function nest(values, map, reduce, keys) {
       if (group) group.push(value);
       else groups.set(key, [value]);
     }
+    if (i === keys.length && reduce === identity) return map(groups);
     for (const [key, values] of groups) {
       groups.set(key, regroup(values, i));
     }
`,
  },
  {
    kind: "performance",
    name: "d3-chord",
    project: "d3-chord",
    slug: "d3-chord-subgroup-ranges",
    file: "src/chord.js",
    line: 75,
    title: "Chord layout generates complete index ranges only to filter them",
    summary:
      "The chord layout allocates a fresh list of every possible partner for each group. Filtering that list creates a second array containing the connected partners.",
    workload:
      "Lay out a square matrix with `n` groups and one link per group. Count candidate indices allocated by the range calls for undirected subgroups. Compare the angles, endpoints and group metadata.",
    calculation:
      "Each of `n` groups creates another `n` candidate indices. A loop in the same order can append the qualifying partners directly.",
    unit: "temporary candidate indices",
    example: `import chord, { chordDirected } from "./package/src/chord.js";

export const run = (n: number) => {
  const matrix = Array.from({ length: n }, (_, i) =>
    Array.from({ length: n }, (_, j) => Number(j === (i + 1) % n)));
  const result = chord()(matrix);
  return [Array.from(result), result.groups];
};`,
    controls: `export const controls = () => [chordDirected()([[1, 0], [2, 1]]), chord().sortSubgroups((a, b) => b - a)([[0, 3], [4, 0]])];`,
    probes: [["range(0, n).filter", "tallyItems(range(0, n)).filter"]],
    action: "ChooseChordPartners",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Scan candidate indices in the original order, including negative incoming indices for directed layouts. Preserve optional sorting of the collected partners.",
    patch: `diff --git a/src/chord.js b/src/chord.js
--- a/src/chord.js
+++ b/src/chord.js
@@ -59,7 +59,10 @@ function chord(directed, transpose) {
       for (const i of groupIndex) {
         const x0 = x;
         if (directed) {
-          const subgroupIndex = range(~n + 1, n).filter(j => j < 0 ? matrix[~j * n + i] : matrix[i * n + j]);
+          const subgroupIndex = [];
+          for (let j = -n; j < n; ++j) {
+            if (j < 0 ? matrix[~j * n + i] : matrix[i * n + j]) subgroupIndex.push(j);
+          }
           if (sortSubgroups) subgroupIndex.sort((a, b) => sortSubgroups(a < 0 ? -matrix[~a * n + i] : matrix[i * n + a], b < 0 ? -matrix[~b * n + i] : matrix[i * n + b]));
           for (const j of subgroupIndex) {
             if (j < 0) {
@@ -72,7 +75,10 @@ function chord(directed, transpose) {
           }
           groups[i] = {index: i, startAngle: x0, endAngle: x, value: groupSums[i]};
         } else {
-          const subgroupIndex = range(0, n).filter(j => matrix[i * n + j] || matrix[j * n + i]);
+          const subgroupIndex = [];
+          for (let j = 0; j < n; ++j) {
+            if (matrix[i * n + j] || matrix[j * n + i]) subgroupIndex.push(j);
+          }
           if (sortSubgroups) subgroupIndex.sort((a, b) => sortSubgroups(matrix[i * n + a], matrix[i * n + b]));
           for (const j of subgroupIndex) {
             let chord;
`,
  },
  {
    kind: "performance",
    name: "d3-force",
    project: "d3-force",
    slug: "d3-force-exact-match",
    file: "src/simulation.js",
    line: 145,
    title: "A nearest-node lookup keeps scanning after an exact match",
    summary:
      "The closest node has squared distance zero. The loop keeps computing distances for every remaining node, although none can meet its strict improvement test.",
    workload:
      "Search a stopped simulation with `n` nodes for the exact coordinates of its first node. Count squared distance calculations and compare the index returned.",
    calculation:
      "The original tests all `n` nodes. After accepting the first node the current radius is zero. No later node can have a smaller squared distance.",
    unit: "squared distances",
    example: `import simulation from "./package/src/simulation.js";

export const run = (n: number) => {
  const nodes = Array.from({ length: n }, (_, index) => index).map(x => ({ x, y: 2 * x }));
  return simulation(nodes).stop().find(0, 0).index;
};`,
    controls: `export const controls = () => { const graph = simulation([{ x: 1, y: 1 }, { x: 1, y: 1 }, { x: 3, y: 2 }]).stop(); return [graph.find(1, 1), graph.find(1, 1, 0), graph.find(2.9, 2), graph.find(0, 0, 1)]; };`,
    probes: [["dx * dx + dy * dy", "tallyWork(dx * dx + dy * dy)"]],
    action: "FindExactNode",
    setup: ["0", "0"],
    step: ["1", "IF i = 1 THEN 1 ELSE 0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Return the first accepted zero-distance node. Keep the strict radius check first, so a caller supplying radius zero gets the same result.",
    patch: `diff --git a/src/simulation.js b/src/simulation.js
--- a/src/simulation.js
+++ b/src/simulation.js
@@ -143,7 +143,10 @@ export default function(nodes) {
         dx = x - node.x;
         dy = y - node.y;
         d2 = dx * dx + dy * dy;
-        if (d2 < radius) closest = node, radius = d2;
+      if (d2 < radius) {
+        if (d2 === 0) return node;
+        closest = node, radius = d2;
+      }
       }
\x20
       return closest;
`,
  },
  {
    kind: "performance",
    name: "d3-force",
    project: "d3-force",
    slug: "d3-force-link-pairs",
    file: "src/link.js",
    line: 55,
    title: "Link initialization builds a temporary pair for every node",
    summary:
      "Constructing a link force turns every node into an ID and node pair. A map consumes the resulting array, and all of the pairs become disposable before the first link lookup.",
    workload:
      "Initialize a cycle of `n` links using numeric node identifiers. Count the intermediate pairs. Run a force step and compare the resolved endpoints and velocities.",
    calculation:
      "The map needs `n` entries. The original creates one two-element array for each entry. Direct insertion stores the same keys and nodes without those arrays.",
    unit: "temporary pairs",
    example: `import link from "./package/src/link.js";

export const run = (n: number) => {
  const nodes = Array.from({ length: n }, (_, index) => index).map(index => ({ index, x: index, y: index, vx: 0, vy: 0 }));
  const links = nodes.map((_, i) => ({ source: i, target: (i + 1) % n }));
  const force = link(links);
  force.initialize(nodes, () => 0.75);
  force(1);
  return { nodes, links };
};`,
    controls: `export const controls = () => { const nodes = [{ index: 0 }, { index: 1 }]; const edges = [{ source: "0", target: "1" }]; link(edges).id(d => String(d.index)).initialize(nodes, () => 0.75); return edges; };`,
    probes: [["[id(d, i, nodes), d]", "tallyWork([id(d, i, nodes), d])"]],
    action: "IndexLinks",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Insert each node into the map directly. Call the identifier accessor once per node in input order so repeated identifiers still resolve to the last node.",
    patch: `diff --git a/src/link.js b/src/link.js
--- a/src/link.js
+++ b/src/link.js
@@ -52,9 +52,14 @@ export default function(links) {
     var i,
         n = nodes.length,
         m = links.length,
-        nodeById = new Map(nodes.map((d, i) => [id(d, i, nodes), d])),
+        nodeById = new Map(),
         link;
\x20
+    for (i = 0; i < n; ++i) {
+      var node = nodes[i];
+      nodeById.set(id(node, i, nodes), node);
+    }
+
     for (i = 0, count = new Array(n); i < m; ++i) {
       link = links[i], link.index = i;
       if (typeof link.source !== "object") link.source = find(nodeById, link.source);
`,
  },
  {
    kind: "performance",
    name: "d3-geo",
    project: "d3-geo",
    slug: "d3-geo-graticule-extents",
    file: "src/graticule.js",
    line: 68,
    title: "Changing a map grid's bounds rebuilds both sets of lines twice",
    summary:
      "The combined extent setter calls the major and minor setters. Each resets the precision, rebuilding line generators for both extents even though only one has changed.",
    workload:
      "Create a graticule and set both extents `n` times. Count longitude and latitude generator constructions, including initialization. Compare the final grid and outline.",
    calculation:
      "There are two axes per extent. Each of the two setters builds four generators, including during construction. Updating only the changed pair halves this work.",
    unit: "line generator constructions",
    example: `import graticule from "./package/src/graticule.js";

export const run = (n: number) => {
  const grid = graticule();
  for (let i = 1; i <= n; i++) grid.extent([[-i, -15], [i, 15]]);
  return [grid(), grid.outline()];
};`,
    controls: `export const controls = () => [graticule().extentMajor([[12, 15], [-10, -15]])(), graticule().precision(5).extentMinor([[-20, -15], [20, 15]])()];`,
    probes: [
      ["function graticuleX(y0, y1, dy) {", "function graticuleX(y0, y1, dy) { tallyWork(0); "],
      ["function graticuleY(x0, x1, dx) {", "function graticuleY(x0, x1, dx) { tallyWork(0); "],
    ],
    action: "UpdateGridExtent",
    setup: ["8", "4"],
    step: ["8", "4"],
    original: "8 * n + 8",
    proposed: "4 * n + 4",
    minimum: 2,
    samples: [
      [40, 20],
      [48, 24],
      [56, 28],
      [64, 32],
      [72, 36],
      [80, 40],
      [88, 44],
      [104, 52],
      [136, 68],
      [200, 100],
      [264, 132],
      [392, 196],
      [520, 260],
    ],
    fix: "Rebuild only the generators for the extent that changed. Retain the full refresh for a precision change.",
    patch: `diff --git a/src/graticule.js b/src/graticule.js
--- a/src/graticule.js
+++ b/src/graticule.js
@@ -56,7 +56,9 @@ export default function graticule() {
     Y0 = +_[0][1], Y1 = +_[1][1];
     if (X0 > X1) _ = X0, X0 = X1, X1 = _;
     if (Y0 > Y1) _ = Y0, Y0 = Y1, Y1 = _;
-    return graticule.precision(precision);
+    X = graticuleX(Y0, Y1, 90);
+    Y = graticuleY(X0, X1, precision);
+    return graticule;
   };
\x20
   graticule.extentMinor = function(_) {
@@ -65,7 +67,9 @@ export default function graticule() {
     y0 = +_[0][1], y1 = +_[1][1];
     if (x0 > x1) _ = x0, x0 = x1, x1 = _;
     if (y0 > y1) _ = y0, y0 = y1, y1 = _;
-    return graticule.precision(precision);
+    x = graticuleX(y0, y1, 90);
+    y = graticuleY(x0, x1, precision);
+    return graticule;
   };
\x20
   graticule.step = function(_) {
`,
  },
  {
    kind: "performance",
    name: "d3-geo",
    project: "d3-geo",
    slug: "d3-geo-ring-radians",
    file: "src/contains.js",
    line: 86,
    title: "Containment converts and discards the last vertex of every ring",
    summary:
      "A closed polygon ring repeats its first vertex at the end. The containment code maps that copy to a fresh pair of radians and immediately pops it off the list.",
    workload:
      "Test one point against `n` small rectangular polygons that all miss. Count calls converting their coordinate pairs and the query point to radians.",
    calculation:
      "Each polygon has four distinct vertices and one repeated endpoint. Including the query gives six conversions per polygon. Skipping the closing duplicate leaves five.",
    unit: "coordinate conversions",
    example: `import contains from "./package/src/contains.js";

export const run = (n: number) => {
  const coordinates = Array.from({ length: n }, (_, i) => [
    [[i, 0], [i, 0.5], [i + 0.5, 0.5], [i + 0.5, 0], [i, 0]]
  ]);
  return contains({ type: "MultiPolygon", coordinates }, [-10, -10]);
};`,
    controls: `export const controls = () => { const shape = { type: 'Polygon', coordinates: [[[0, 0], [0, 5], [5, 5], [5, 0], [0, 0]]] }; return [contains(shape, [1, 1]), contains(shape, [6, 1])]; };`,
    probes: [["function pointRadians(point) {", "function pointRadians(point) { tallyWork(0); "]],
    action: "ConvertRingPoint",
    setup: ["0", "0"],
    step: ["6", "5"],
    original: "6 * n",
    proposed: "5 * n",
    minimum: 2,
    samples: [
      [24, 20],
      [30, 25],
      [36, 30],
      [42, 35],
      [48, 40],
      [54, 45],
      [60, 50],
      [72, 60],
      [96, 80],
      [144, 120],
      [192, 160],
      [288, 240],
      [384, 320],
    ],
    fix: "Allocate the open ring at its final length. Convert only the coordinates used by the polygon test, keeping the original winding order.",
    patch: `diff --git a/src/contains.js b/src/contains.js
--- a/src/contains.js
+++ b/src/contains.js
@@ -83,7 +83,9 @@ function containsPolygon(coordinates, point) {
 }
\x20
 function ringRadians(ring) {
-  return ring = ring.map(pointRadians), ring.pop(), ring;
+  var n = Math.max(0, ring.length - 1), result = new Array(n);
+  for (var i = 0; i < n; ++i) result[i] = pointRadians(ring[i]);
+  return result;
 }
\x20
 function pointRadians(point) {
`,
  },
  {
    kind: "performance",
    name: "d3-hierarchy",
    project: "d3-hierarchy",
    slug: "d3-hierarchy-fixed-layout",
    file: "src/cluster.js",
    line: 56,
    title: "A fixed-spacing cluster layout searches for unused outer leaves",
    summary:
      "Cluster layout finds the two outer leaves to stretch a tree into a requested rectangle. Fixed node spacing uses the root and the supplied step sizes instead.",
    workload:
      "Lay out a chain of `n` edges with fixed spacing. Count child links traversed while locating the two extremes. Compare every coordinate.",
    calculation:
      "Both walks follow the full chain to the same leaf. Their `2n` links contribute only to the unused scaling interval.",
    unit: "links in boundary searches",
    example: `import cluster from "./package/src/cluster.js";
import hierarchy from "./package/src/hierarchy/index.js";

export const run = (n: number) => {
  const root = hierarchy(n, depth => depth > 0 ? [depth - 1] : null);
  return cluster().nodeSize([2, 3])(root).descendants().map(node => [node.x, node.y]);
};`,
    controls: `export const controls = () => cluster().size([20, 30])(hierarchy({ children: [1, 2, 3] })).descendants().map(node => [node.x, node.y]);`,
    probes: [
      ["children[0]", "tallyWork(children[0])"],
      ["children[children.length - 1]", "tallyWork(children[children.length - 1])"],
    ],
    action: "LocateLayoutEnds",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Compute the interval only for a requested layout size or a custom separation function. Preserve calls to custom functions even with fixed spacing.",
    patch: `diff --git a/src/cluster.js b/src/cluster.js
--- a/src/cluster.js
+++ b/src/cluster.js
@@ -53,10 +53,12 @@ export default function() {
       }
     });
\x20
-    var left = leafLeft(root),
-        right = leafRight(root),
-        x0 = left.x - separation(left, right) / 2,
-        x1 = right.x + separation(right, left) / 2;
+    var x0, x1;
+    if (!nodeSize || separation !== defaultSeparation) {
+      const left = leafLeft(root), right = leafRight(root);
+      x0 = left.x - separation(left, right) / 2;
+      x1 = right.x + separation(right, left) / 2;
+    }
\x20
     // Second walk, normalizing x & y to the desired size.
     return root.eachAfter(nodeSize ? function(node) {
`,
  },
  {
    kind: "performance",
    name: "d3-hierarchy",
    project: "d3-hierarchy",
    slug: "d3-hierarchy-level-reversal",
    file: "src/hierarchy/iterator.js",
    line: 4,
    title: "The breadth-first iterator reverses every tree level",
    summary:
      "Children already enter the next level in traversal order. Reversing that array and popping from its end visits the same nodes as a forward scan.",
    workload:
      "Iterate over a root with `n` children and count entries passed to `reverse`. Compare the exact order of data in the traversal.",
    calculation:
      "The root level has one entry and the child level has `n`. A forward scan consumes all `n + 1` entries without reversing either level.",
    unit: "entries sent to reverse",
    example: `import hierarchy from "./package/src/hierarchy/index.js";

export const run = (n: number) => {
  const tree = hierarchy({ children: Array.from({ length: n }, (_, index) => index) });
  return Array.from(tree, node => node.data);
};`,
    controls: `export const controls = () => Array.from(hierarchy({ children: [{children: [1, 2]}, {children: [3]}] }), node => node.depth);`,
    probes: [["next.reverse()", "tallyItems(next).reverse()"]],
    action: "VisitTreeLevel",
    setup: ["1", "0"],
    step: ["1", "0"],
    original: "n + 1",
    proposed: "0",
    minimum: 2,
    samples: [
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [11, 0],
      [13, 0],
      [17, 0],
      [25, 0],
      [33, 0],
      [49, 0],
      [65, 0],
    ],
    fix: "Scan each level in insertion order with an index. Keep appending children only after the caller resumes the generator. The current level array remains live until its scan finishes.",
    patch: `diff --git a/src/hierarchy/iterator.js b/src/hierarchy/iterator.js
--- a/src/hierarchy/iterator.js
+++ b/src/hierarchy/iterator.js
@@ -1,8 +1,9 @@
 export default function*() {
   var node = this, current, next = [node], children, i, n;
   do {
-    current = next.reverse(), next = [];
-    while (node = current.pop()) {
+    current = next, next = [];
+    for (let j = 0; j < current.length; ++j) {
+      node = current[j];
       yield node;
       if (children = node.children) {
         for (i = 0, n = children.length; i < n; ++i) {
`,
  },
  {
    kind: "performance",
    name: "d3-interpolate",
    project: "d3-interpolate",
    slug: "d3-interpolate-numeric-array-prefix",
    file: "src/numberArray.js",
    line: 4,
    title: "Typed-array interpolation copies a prefix it always replaces",
    summary:
      "Creating an interpolator copies the entire target array into an output buffer. Each call overwrites every component shared with the source before returning the buffer.",
    workload:
      "Interpolate between two typed arrays of length `n`. Count elements copied from the target during construction. Read the output at three fractions and compare both inputs afterward.",
    calculation:
      "The original slice copies `n` components. Only components past the shared prefix survive the first evaluation. Equal lengths leave no such tail.",
    unit: "target components copied",
    example: `import interpolate from "./package/src/numberArray.js";

export const run = (n: number) => {
  const from = Float64Array.from(Array.from({ length: n }, (_, index) => index));
  const to = from.slice().reverse();
  const sample = interpolate(from, to);
  return [[0, 0.25, 1].map(t => Array.from(sample(t))), from, to];
};`,
    controls: `export const controls = () => [interpolate([1], new Float32Array([3, 5]))(0.5), interpolate([], new Int16Array([7]))(0.25), interpolate([1, 2], new Uint8Array([]))(0), interpolate(undefined, [2, 12])(0.5), interpolate([1], [2, 3])(0.5), interpolate([1], undefined)(0.25)];`,
    probes: [
      ["b.slice()", "tallyItems(b.slice())"],
      ["b.subarray(n)", "tallyItems(b.subarray(n))"],
    ],
    action: "PrepareInterpolator",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Allocate the typed result at its final length. Copy only the tail beyond the shared prefix. Keep the slice for ordinary arrays.",
    patch: `diff --git a/src/numberArray.js b/src/numberArray.js
--- a/src/numberArray.js
+++ b/src/numberArray.js
@@ -1,8 +1,10 @@
 export default function(a, b) {
   if (!b) b = [];
   var n = a ? Math.min(b.length, a.length) : 0,
-      c = b.slice(),
+      typed = isNumberArray(b),
+      c = typed ? new b.constructor(b.length) : b.slice(),
       i;
+  if (typed && n < b.length) c.set(b.subarray(n), n);
   return function(t) {
     for (i = 0; i < n; ++i) c[i] = a[i] * (1 - t) + b[i] * t;
     return c;
`,
  },
  {
    kind: "performance",
    name: "d3-interpolate",
    project: "d3-interpolate",
    slug: "d3-interpolate-zoom-constants",
    file: "src/zoom.js",
    line: 50,
    title: "Every zoom sample recomputes two constants",
    summary:
      "Each frame evaluates the hyperbolic sine and cosine of the starting parameter. Both depend on the endpoints chosen when the interpolator was created.",
    workload:
      "Sample one moving zoom at `n` evenly spaced times, including both endpoints. Count the two hyperbolic evaluations at the fixed start. Compare the sampled triples.",
    calculation:
      "The closure evaluates both functions `n` times each. Computing them when the path is created needs two evaluations for the entire path.",
    unit: "fixed hyperbolic evaluations",
    example: `import zoom from "./package/src/zoom.js";

export const run = (n: number) => {
  const interpolate = zoom([0, 0, 4], [8, 4, 2]);
  return Array.from({ length: n }, (_, index) => index).map(i => interpolate(i / (n - 1)));
};`,
    controls: `export const controls = () => [zoom([1, 3, 2], [1, 3, 8])(0.5), zoom.rho(0.5)([2, 0, 1], [0, 3, 2])(0.75)];`,
    probes: [
      ["cosh(r0)", "tallyWork(cosh(r0))"],
      ["sinh(r0)", "tallyWork(sinh(r0))"],
    ],
    action: "SampleZoomPath",
    setup: ["0", "2"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "2",
    minimum: 2,
    samples: [
      [8, 2],
      [10, 2],
      [12, 2],
      [14, 2],
      [16, 2],
      [18, 2],
      [20, 2],
      [24, 2],
      [32, 2],
      [48, 2],
      [64, 2],
      [96, 2],
      [128, 2],
    ],
    fix: "Compute the start terms once in the moving-center branch and capture them in the interpolator. This pays for them at construction even if the caller never samples the path.",
    patch: `diff --git a/src/zoom.js b/src/zoom.js
--- a/src/zoom.js
+++ b/src/zoom.js
@@ -45,10 +45,10 @@ export default (function zoomRho(rho, rho2, rho4) {
           r0 = Math.log(Math.sqrt(b0 * b0 + 1) - b0),
           r1 = Math.log(Math.sqrt(b1 * b1 + 1) - b1);
       S = (r1 - r0) / rho;
+      const coshr0 = cosh(r0), sinhr0 = sinh(r0);
       i = function(t) {
         var s = t * S,
-            coshr0 = cosh(r0),
-            u = w0 / (rho2 * d1) * (coshr0 * tanh(rho * s + r0) - sinh(r0));
+            u = w0 / (rho2 * d1) * (coshr0 * tanh(rho * s + r0) - sinhr0);
         return [
           ux0 + u * dx,
           uy0 + u * dy,
`,
  },
  {
    kind: "performance",
    name: "d3-polygon",
    project: "d3-polygon",
    slug: "d3-polygon-mirrored-hull",
    file: "src/hull.js",
    line: 33,
    title: "Convex hull construction mirrors the entire point cloud",
    summary:
      "The lower hull needs the opposite turn test to the upper hull. The implementation allocates an extra pair per point with a negated y coordinate, solely to reverse the sign of the cross product.",
    workload:
      "Build a convex hull of `n` points whose heights repeat every 17 samples. Count the coordinate pairs created for the reflected cloud and compare the ordered hull vertices.",
    calculation:
      "D3 returns `null` for fewer than three points. At three points the original creates three reflected pairs. The proposed scan reverses the turn test on the sorted coordinates and creates no pairs.",
    unit: "mirrored pairs",
    example: `import hull from "./package/src/hull.js";

export const run = (n: number) => hull(Array.from({ length: n }, (_, i) => [i, (i * i) % 17]));`,
    controls: `export const controls = () => [hull([]), run(2), hull([[2, 2], [1, 1], [3, 3]]), hull([[1, 0], [1, 0], [0, 2], [1, 2], [0, 0]])];`,
    probes: [
      [
        "[sortedPoints[i][0], -sortedPoints[i][1]]",
        "tallyWork([sortedPoints[i][0], -sortedPoints[i][1]])",
      ],
    ],
    action: "BuildLowerHull",
    setup: ["0", "0"],
    step: ["IF n < 3 THEN 0 ELSE 1", "0"],
    original: "IF n < 3 THEN 0 ELSE n",
    proposed: "0",
    minimum: 3,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Pass the orientation to the hull scan. Reflection multiplies the cross product by minus one, so both scans can use the same sorted points.",
    patch: `diff --git a/src/hull.js b/src/hull.js
--- a/src/hull.js
+++ b/src/hull.js
@@ -7,13 +7,13 @@ function lexicographicOrder(a, b) {
 // Computes the upper convex hull per the monotone chain algorithm.
 // Assumes points.length >= 3, is sorted by x, unique in y.
 // Returns an array of indices into points in left-to-right order.
-function computeUpperHullIndexes(points) {
+function computeUpperHullIndexes(points, direction) {
   const n = points.length,
       indexes = [0, 1];
   let size = 2, i;
\x20
   for (i = 2; i < n; ++i) {
-    while (size > 1 && cross(points[indexes[size - 2]], points[indexes[size - 1]], points[i]) <= 0) --size;
+    while (size > 1 && direction * cross(points[indexes[size - 2]], points[indexes[size - 1]], points[i]) <= 0) --size;
     indexes[size++] = i;
   }
\x20
@@ -25,15 +25,13 @@ export default function(points) {
\x20
   var i,
       n,
-      sortedPoints = new Array(n),
-      flippedPoints = new Array(n);
+      sortedPoints = new Array(n);
\x20
   for (i = 0; i < n; ++i) sortedPoints[i] = [+points[i][0], +points[i][1], i];
   sortedPoints.sort(lexicographicOrder);
-  for (i = 0; i < n; ++i) flippedPoints[i] = [sortedPoints[i][0], -sortedPoints[i][1]];
\x20
-  var upperIndexes = computeUpperHullIndexes(sortedPoints),
-      lowerIndexes = computeUpperHullIndexes(flippedPoints);
+  var upperIndexes = computeUpperHullIndexes(sortedPoints, 1),
+      lowerIndexes = computeUpperHullIndexes(sortedPoints, -1);
\x20
   // Construct the hull polygon, removing possible duplicate endpoints.
   var skipLeft = lowerIndexes[0] === upperIndexes[0],
`,
  },
  {
    kind: "performance",
    name: "d3-quadtree",
    project: "d3-quadtree",
    slug: "d3-quadtree-empty-quadrants",
    file: "src/find.js",
    line: 40,
    title: "Nearest-point search creates work items for empty quadrants",
    summary:
      "The search pushes four regions at each internal node. The loop pops each empty region and discards it.",
    workload:
      "Insert the origin and points with equal coordinates `2^-i` for `i` from one through `n`. Search for the point closest to `(-1, -1)`. Count region objects created for that search.",
    calculation:
      "The diagonal tree has `n` internal nodes and two occupied children at each split. The search needs one root region plus two per split. It creates four per split.",
    unit: "region objects",
    example: `import quadtree from "./package/src/quadtree.js";

export const run = (n: number) => {
  const points = Array.from({ length: n }, (_, i) => 2 ** (-i - 1));
  return quadtree([[0, 0], ...points.map(x => [x, x])]).find(-1, -1);
};`,
    controls: `export const controls = () => [[0, 0], [2, 2], [2, 0], [0, 2], [1, 1]].map(([x, y]) => quadtree([[0, 0], [2, 0], [0, 2], [2, 2]]).find(x, y));`,
    probes: [
      [
        "function(node, x0, y0, x1, y1) {",
        "function(node, x0, y0, x1, y1) { tallyWork(0); ",
        "src/quad.js",
      ],
    ],
    action: "ScheduleQuadrant",
    setup: ["1", "1"],
    step: ["4", "2"],
    original: "4 * n + 1",
    proposed: "2 * n + 1",
    minimum: 2,
    samples: [
      [17, 9],
      [21, 11],
      [25, 13],
      [29, 15],
      [33, 17],
      [37, 19],
      [41, 21],
      [49, 25],
      [65, 33],
      [97, 49],
      [129, 65],
      [193, 97],
      [257, 129],
    ],
    fix: "Apply the original swap of the query quadrant with quadrant zero while choosing the push order. Skip missing children. This keeps the visitation order for equal distances.",
    patch: `diff --git a/src/find.js b/src/find.js
--- a/src/find.js
+++ b/src/find.js
@@ -37,18 +37,12 @@ export default function(x, y, radius) {
       var xm = (x1 + x2) / 2,
           ym = (y1 + y2) / 2;
\x20
-      quads.push(
-        new Quad(node[3], xm, ym, x2, y2),
-        new Quad(node[2], x1, ym, xm, y2),
-        new Quad(node[1], xm, y1, x2, ym),
-        new Quad(node[0], x1, y1, xm, ym)
-      );
-
-      // Visit the closest quadrant first.
-      if (i = (y >= ym) << 1 | (x >= xm)) {
-        q = quads[quads.length - 1];
-        quads[quads.length - 1] = quads[quads.length - 1 - i];
-        quads[quads.length - 1 - i] = q;
+      i = (y >= ym) << 1 | (x >= xm);
+      for (let k = 3; k >= 0; --k) {
+        const j = k === 0 ? i : k === i ? 0 : k;
+        if (node[j]) quads.push(new Quad(node[j],
+            j & 1 ? xm : x1, j & 2 ? ym : y1,
+            j & 1 ? x2 : xm, j & 2 ? y2 : ym));
       }
     }
\x20
`,
  },
  {
    kind: "performance",
    name: "d3-scale",
    project: "d3-scale",
    slug: "d3-scale-band-copy",
    file: "src/band.js",
    line: 75,
    title: "Copying a band scale lays out all bands five times",
    summary:
      "`copy` installs the domain before configuring rounding, padding and alignment. Each setter lays out the entire domain again, replacing the positions computed by the previous setter.",
    workload:
      "Configure a scale for `n` categories, installing the domain last. Make one copy and compare positions, step and bandwidth. Count the category indices produced across setup and copying.",
    calculation:
      "Setup creates `n` positions. The copy creates another `n` when it receives the domain and `4n` across four settings. Applying those settings while the domain is empty leaves one layout per scale.",
    unit: "position indices",
    example: `import band from "./package/src/band.js";

export const run = (n: number) => {
  const keys = Array.from({ length: n }, (_, index) => index);
  const first = band().range([0, 600]).padding(0.2).align(0.25).round(true).domain(keys);
  const copy = first.copy();
  return [keys.map(copy), copy.step(), copy.bandwidth(), first.domain()];
};`,
    controls: `export const controls = () => [band().copy().domain(), band(["x", "y"], [100, 0]).paddingInner(0.15).copy()("x")];`,
    probes: [["sequence(n)", "tallyItems(sequence(n))"]],
    action: "ConfigureCopiedScale",
    setup: ["0", "0"],
    step: ["6", "2"],
    original: "6 * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [24, 8],
      [30, 10],
      [36, 12],
      [42, 14],
      [48, 16],
      [54, 18],
      [60, 20],
      [72, 24],
      [96, 32],
      [144, 48],
      [192, 64],
      [288, 96],
      [384, 128],
    ],
    fix: "Set the range and layout options before adding the domain to the copy. The final domain setter computes positions with all settings in place.",
    patch: `diff --git a/src/band.js b/src/band.js
--- a/src/band.js
+++ b/src/band.js
@@ -72,11 +72,12 @@ export default function band() {
   };
\x20
   scale.copy = function() {
-    return band(domain(), [r0, r1])
+    return band().range([r0, r1])
         .round(round)
         .paddingInner(paddingInner)
         .paddingOuter(paddingOuter)
-        .align(align);
+        .align(align)
+        .domain(domain());
   };
\x20
   return initRange.apply(rescale(), arguments);
`,
  },
  {
    kind: "performance",
    name: "d3-scale",
    project: "d3-scale",
    slug: "d3-scale-sorted-quantiles",
    file: "src/sequentialQuantile.js",
    line: 30,
    title: "A sorted scale runs selection again for every quantile",
    summary:
      "The domain setter removes missing values, converts entries to numbers and sorts them. Yet `quantiles` passes that sorted array to the unsorted D3 quantile function for each boundary.",
    workload:
      "Request `n` quantile intervals from a reversed domain of `n` numbers. Count domain entries handed to the unsorted selector, which creates a numeric work buffer per call.",
    calculation:
      "The `n + 1` boundaries each send `n` entries through the unsorted path. With sorted inputs the two neighboring order statistics can be read directly.",
    unit: "entries sent to selection",
    example: `import scale from "./package/src/sequentialQuantile.js";

export const run = (n: number) => scale().domain(Array.from({ length: n }, (_, index) => index).reverse()).quantiles(n);`,
    controls: `export const controls = () => [scale().domain([null, 1, 3, 1, NaN, 2]).quantiles(5), scale().domain([1]).quantiles(2), scale().quantiles(2)];`,
    probes: [["quantile(domain, i / n)", "quantile(tallyItems(domain), i / n)"]],
    action: "ReadScaleQuantile",
    setup: ["0", "0"],
    step: ["n + 1", "0"],
    original: "n * (n + 1)",
    proposed: "0",
    minimum: 2,
    samples: [
      [20, 0],
      [30, 0],
      [42, 0],
      [56, 0],
      [72, 0],
      [90, 0],
      [110, 0],
      [156, 0],
      [272, 0],
      [600, 0],
      [1056, 0],
      [2352, 0],
      [4160, 0],
    ],
    fix: "Use `quantileSorted` for all boundaries. The domain already has the numeric order this function requires, including for repeated values.",
    patch: `diff --git a/src/sequentialQuantile.js b/src/sequentialQuantile.js
--- a/src/sequentialQuantile.js
+++ b/src/sequentialQuantile.js
@@ -1,4 +1,4 @@
-import {ascending, bisect, quantile} from "d3-array";
+import {ascending, bisect, quantileSorted} from "d3-array";
 import {identity} from "./continuous.js";
 import {initInterpolator} from "./init.js";
\x20
@@ -27,7 +27,7 @@ export default function sequentialQuantile() {
   };
\x20
   scale.quantiles = function(n) {
-    return Array.from({length: n + 1}, (_, i) => quantile(domain, i / n));
+    return Array.from({length: n + 1}, (_, i) => quantileSorted(domain, i / n));
   };
\x20
   scale.copy = function() {
`,
  },
  {
    kind: "performance",
    name: "d3-scale",
    project: "d3-scale",
    slug: "d3-scale-tick-powers",
    file: "src/log.js",
    line: 89,
    title: "Logarithmic ticks recompute the same power for every multiplier",
    summary:
      "For a base-ten scale, nine candidate ticks in one decade share a power of ten. The nested loop evaluates that power again for each multiplier.",
    workload:
      "Request ticks from one through `10^n` with enough ticks to use the integer-base loop. Count calls to the scale's power function and compare the full tick array.",
    calculation:
      "Each complete decade makes nine calls. At the upper endpoint the loop tests one and two before breaking. The exponent changes only `n + 1` times.",
    unit: "power evaluations",
    example: `import log from "./package/src/log.js";

export const run = (n: number) => log().domain([1, 10 ** n]).ticks(n + 2);`,
    controls: `export const controls = () => [log().domain([-100, -1]).ticks(10), log().domain([0.001, 0.1]).ticks(10), log().base(2).domain([8, 1]).ticks(6)];`,
    probes: [
      ["pows(-i)", "tallyWork(pows(-i))"],
      ["pows(i)", "tallyWork(pows(i))"],
    ],
    action: "GenerateLogTicks",
    setup: ["2", "1"],
    step: ["9", "1"],
    original: "9 * n + 2",
    proposed: "n + 1",
    minimum: 2,
    samples: [
      [38, 5],
      [47, 6],
      [56, 7],
      [65, 8],
      [74, 9],
      [83, 10],
      [92, 11],
      [110, 13],
      [146, 17],
      [218, 25],
      [290, 33],
      [434, 49],
      [578, 65],
    ],
    fix: "Evaluate the power once per outer iteration. Preserve the division for reciprocal powers and the reversed multiplier order on a negative domain.",
    patch: `diff --git a/src/log.js b/src/log.js
--- a/src/log.js
+++ b/src/log.js
@@ -85,15 +85,17 @@ export function loggish(transform) {
     if (!(base % 1) && j - i < n) {
       i = Math.floor(i), j = Math.ceil(j);
       if (u > 0) for (; i <= j; ++i) {
+        const power = i < 0 ? pows(-i) : pows(i);
         for (k = 1; k < base; ++k) {
-          t = i < 0 ? k / pows(-i) : k * pows(i);
+          t = i < 0 ? k / power : k * power;
           if (t < u) continue;
           if (t > v) break;
           z.push(t);
         }
       } else for (; i <= j; ++i) {
+        const power = i > 0 ? pows(-i) : pows(i);
         for (k = base - 1; k >= 1; --k) {
-          t = i > 0 ? k / pows(-i) : k * pows(i);
+          t = i > 0 ? k / power : k * power;
           if (t < u) continue;
           if (t > v) break;
           z.push(t);
`,
  },
  {
    kind: "performance",
    name: "d3-shape",
    project: "d3-shape",
    slug: "d3-shape-isolated-splines",
    file: "src/curve/natural.js",
    line: 26,
    title: "Natural curves solve for control points on isolated samples",
    summary:
      "A missing reading on either side of a sample leaves no segment to interpolate. The natural curve still runs its control point solver on both axes and then draws no Bézier segments.",
    workload:
      "Use a line with `n` isolated points separated by gaps. Count calls to the spline solver and compare the full SVG strings, including the commands that close single points.",
    calculation:
      "Each of the `n` runs starts one x solve and one y solve. A run of length one needs a move and a close. Neither command uses control points.",
    unit: "spline solves",
    example: `import line from "./package/src/line.js";
import natural from "./package/src/curve/natural.js";

export const run = (n: number) => line()
  .curve(natural)
  .defined(point => point !== null)
  (Array.from({ length: 2 * n }, (_, i) => i % 2 ? null : [i, 1]));`,
    controls: `export const controls = () => [line().curve(natural)([]), line().curve(natural)([[1, 2], [2, 3]]), line().curve(natural)([[0, 1], [1, 4], [2, 3], [3, 2]])];`,
    probes: [["function controlPoints(x) {", "function controlPoints(x) { tallyWork(0); "]],
    action: "FitControlPoints",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Skip the solver for a single point. Keep the existing straight line for two points and the cubic interpolation for longer runs.",
    patch: `diff --git a/src/curve/natural.js b/src/curve/natural.js
--- a/src/curve/natural.js
+++ b/src/curve/natural.js
@@ -22,7 +22,7 @@ Natural.prototype = {
       this._line ? this._context.lineTo(x[0], y[0]) : this._context.moveTo(x[0], y[0]);
       if (n === 2) {
         this._context.lineTo(x[1], y[1]);
-      } else {
+      } else if (n > 2) {
         var px = controlPoints(x),
             py = controlPoints(y);
         for (var i0 = 0, i1 = 1; i1 < n; ++i0, ++i1) {
`,
  },
  {
    kind: "performance",
    name: "d3-shape",
    project: "d3-shape",
    slug: "d3-shape-layer-peaks",
    file: "src/order/insideOut.js",
    line: 8,
    title: "Inside-out stack ordering reads each height twice",
    summary:
      "The stack order needs a total and a peak position for each layer. It computes the totals, then sends the same layers through a separate scan to find the peaks.",
    workload:
      "Order three layers with `n` samples each. Count reads of the top coordinate of each sample while calculating the order. Compare the resulting permutation.",
    calculation:
      "Three layers times two passes gives six reads per sample position. Updating the running sum and the first maximum together needs three.",
    unit: "height reads",
    example: `import insideOut from "./package/src/order/insideOut.js";

export const run = (n: number) => {
  const layers = [1, 2, 3].map(offset =>
    Array.from({ length: n }, (_, i) => [0, (i + offset) % 5])
  );
  return insideOut(layers);
};`,
    controls: `export const controls = () => [insideOut([]), insideOut([[], []]), insideOut([[[0, 2], [0, 2]], [[0, NaN], [0, -1]], [[0, -3], [0, 9]]])];`,
    probes: [
      ["series[i][1]", "tallyWork(series[i][1])", "src/order/appearance.js"],
      ["series[i][1]", "tallyWork(series[i][1])", "src/order/ascending.js"],
      ["layer[j][1]", "tallyWork(layer[j][1])"],
    ],
    action: "ReadLayerHeight",
    setup: ["0", "0"],
    step: ["6", "3"],
    original: "6 * n",
    proposed: "3 * n",
    minimum: 2,
    samples: [
      [24, 12],
      [30, 15],
      [36, 18],
      [42, 21],
      [48, 24],
      [54, 27],
      [60, 30],
      [72, 36],
      [96, 48],
      [144, 72],
      [192, 96],
      [288, 144],
      [384, 192],
    ],
    fix: "Track the first maximum and the sum in one loop. Keep the first position on ties and use the existing test for which values enter the sum.",
    patch: `diff --git a/src/order/insideOut.js b/src/order/insideOut.js
--- a/src/order/insideOut.js
+++ b/src/order/insideOut.js
@@ -1,17 +1,29 @@
-import appearance from "./appearance.js";
-import {sum} from "./ascending.js";
+import none from "./none.js";
\x20
 export default function(series) {
   var n = series.length,
       i,
       j,
-      sums = series.map(sum),
-      order = appearance(series),
+      sums = new Array(n),
+      peaks = new Array(n),
+      order = none(series),
       top = 0,
       bottom = 0,
       tops = [],
       bottoms = [];
\x20
+  for (i = 0; i < n; ++i) {
+    var layer = series[i], total = 0, peak = 0, max = -Infinity;
+    for (j = 0; j < layer.length; ++j) {
+      var value = +layer[j][1];
+      if (value) total += value;
+      if (value > max) max = value, peak = j;
+    }
+    sums[i] = total;
+    peaks[i] = peak;
+  }
+  order.sort(function(a, b) { return peaks[a] - peaks[b]; });
+
   for (i = 0; i < n; ++i) {
     j = order[i];
     if (top < bottom) {
`,
  },
  {
    kind: "performance",
    name: "d3-time-format",
    project: "d3-time-format",
    slug: "d3-time-format-first-thursday",
    file: "src/locale.js",
    line: 653,
    title: "Formatting one ISO week finds January 1 twice",
    summary:
      "To decide whether to count the first Thursday, the formatter builds the same start-of-year date twice. The first copy is still available when it needs the weekday.",
    workload:
      "Format `n` consecutive days as ISO week numbers, beginning on December 28. Count calls to the UTC year floor inside the formatter and compare all week labels.",
    calculation:
      "The week count uses one year floor and the weekday check uses another. Both refer to the year of the same Thursday, so one call per date suffices.",
    unit: "year floors",
    example: `import { utcFormat } from "./package/src/index.js";

export const run = (n: number) => {
  const format = utcFormat("%V");
  return Array.from({ length: n }, (_, i) => format(new Date(Date.UTC(2020, 11, 28 + i))));
};`,
    controls: `export const controls = () => [utcFormat('%V')(new Date(Date.UTC(2015, 0, 1))), utcFormat('%V')(new Date(Date.UTC(2021, 0, 1)))];`,
    probes: [["utcYear(d)", "tallyWork(utcYear(d))"]],
    action: "FormatWeekNumber",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Hold the start of the year in a local variable. The count method works on its own date copies, so the original start still gives the correct weekday.",
    patch: `diff --git a/src/locale.js b/src/locale.js
--- a/src/locale.js
+++ b/src/locale.js
@@ -561,7 +561,8 @@ function dISO(d) {
\x20
 function formatWeekNumberISO(d, p) {
   d = dISO(d);
-  return pad(timeThursday.count(timeYear(d), d) + (timeYear(d).getDay() === 4), p, 2);
+  var start = timeYear(d);
+  return pad(timeThursday.count(start, d) + (start.getDay() === 4), p, 2);
 }
\x20
 function formatWeekdayNumberSunday(d) {
@@ -650,7 +651,8 @@ function UTCdISO(d) {
\x20
 function formatUTCWeekNumberISO(d, p) {
   d = UTCdISO(d);
-  return pad(utcThursday.count(utcYear(d), d) + (utcYear(d).getUTCDay() === 4), p, 2);
+  var start = utcYear(d);
+  return pad(utcThursday.count(start, d) + (start.getUTCDay() === 4), p, 2);
 }
\x20
 function formatUTCWeekdayNumberSunday(d) {
`,
  },
  {
    kind: "performance",
    name: "d3-time",
    project: "d3-time",
    slug: "d3-time-tick-search",
    file: "src/ticks.js",
    line: 45,
    title: "Every time axis rebuilds the same binary search helpers",
    summary:
      "The tick selector creates a bisector for a fixed table each time a chart asks for an interval. Its key accessor always reads the duration from the third column.",
    workload:
      "Choose tick intervals for `n` UTC axes of increasing span. Count bisectors constructed during those calls and include the selected boundaries in the output.",
    calculation:
      "Every request creates a bisector. Building the search function alongside the fixed interval table leaves zero constructions during axis selection, with one per table at module initialization.",
    unit: "bisectors during selection",
    example: `import { utcTickInterval } from "./package/src/ticks.js";

export const run = (n: number) => Array.from({ length: n }, (_, i) =>
  utcTickInterval(0, (i + 1) * 60000, 10).floor(new Date(123456789))
);`,
    controls: `export const controls = () => [utcTickInterval(0, 5, 5).floor(new Date(10)), utcTickInterval(0, 1e12, 5).floor(new Date(1e10))];`,
    probes: [["bisector(([,, step]) => step)", "tallyWork(bisector(([,, step]) => step))"]],
    action: "ChooseTickInterval",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Construct the bisector once per interval table. Only the search target changes from one request to the next.",
    patch: `diff --git a/src/ticks.js b/src/ticks.js
--- a/src/ticks.js
+++ b/src/ticks.js
@@ -40,9 +40,11 @@ function ticker(year, month, week, day, hour, minute) {
     return reverse ? ticks.reverse() : ticks;
   }
\x20
+  const search = bisector(([,, step]) => step).right;
+
   function tickInterval(start, stop, count) {
     const target = Math.abs(stop - start) / count;
-    const i = bisector(([,, step]) => step).right(tickIntervals, target);
+    const i = search(tickIntervals, target);
     if (i === tickIntervals.length) return year.every(tickStep(start / durationYear, stop / durationYear, count));
     if (i === 0) return millisecond.every(Math.max(tickStep(start, stop, count), 1));
     const [t, step] = tickIntervals[target / tickIntervals[i - 1][2] < tickIntervals[i][2] / target ? i - 1 : i];
`,
  },
  {
    kind: "performance",
    name: "@dagrejs/graphlib",
    project: "Graphlib",
    slug: "dagrejs-graphlib-edge-pair",
    file: "lib/graph.ts",
    line: 803,
    title: "Looking up one pair copies the entire neighborhood",
    summary:
      "`nodeEdges(v, w)` merges the incoming and outgoing edge records and filters every edge for the specified neighbor. A simple graph already indexes edges by their endpoints.",
    workload:
      "Build a directed star with `n` distinct spokes. Request only the edge between the hub and its last spoke. Count edge candidates passed to the neighborhood filter.",
    calculation:
      "The merged record supplies all `n` edges. In a graph without parallel edges, at most one edge in either direction can match. Direct lookups avoid the filter.",
    unit: "filter candidates",
    example: `import { Graph } from "./package/lib/graph.ts";

export const run = (n: number) => {
  const graph = new Graph();
  for (let i = 0; i < n; i++) graph.setEdge("hub", String(i));
  return graph.nodeEdges("hub", String(n - 1));
};`,
    controls: `export const controls = () => { const g = new Graph().setEdge('a', 'b').setEdge('b', 'a').setEdge('a', 'a'); const u = new Graph({ directed: false }).setEdge('b', 'a').setEdge('b', ''); return [g.nodeEdges('a', 'b'), g.nodeEdges('a', 'a'), g.nodeEdges('a'), u.nodeEdges('b', 'a'), u.nodeEdges('b', ''), Reflect.apply(u.outEdges, u, ['b', null]), g.nodeEdges('d', 'e')]; };`,
    probes: [["return edges.filter((edge) => {", "return edges.filter((edge) => { tallyWork(0); "]],
    action: "FindAdjacentEdge",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Look up both directions for an endpoint pair in a simple graph. Retain incoming-first order, emit self-loops once and keep the scan for multigraphs and unrestricted queries.",
    patch: `diff --git a/lib/graph.ts b/lib/graph.ts
--- a/lib/graph.ts
+++ b/lib/graph.ts
@@ -800,6 +800,14 @@ export class Graph<GraphLabel = Label, NodeLabel = Label, EdgeLabel = Label> {
      */
     nodeEdges(v: string, w?: string): Edge[] | undefined {
         if (v in this._nodes) {
+            if (typeof v === "string" && typeof w === "string" && !this._isMultigraph) {
+                const incoming = this._in[v]?.[edgeArgsToId(this._isDirected, w, v)];
+                const outgoing = this._out[v]?.[edgeArgsToId(this._isDirected, v, w)];
+                const pair: Edge[] = [];
+                if (incoming) pair.push(incoming);
+                if (outgoing && outgoing !== incoming) pair.push(outgoing);
+                return pair;
+            }
             return this.filterEdges(Object.assign(Object.create(null), this._in[v], this._out[v]), v, w);
         }
         return undefined;
`,
  },
  {
    kind: "performance",
    name: "@dagrejs/graphlib",
    project: "Graphlib",
    slug: "dagrejs-graphlib-last-relaxation",
    file: "lib/alg/bellman-ford.ts",
    line: 72,
    title: "Bellman-Ford makes one more pass after distances stop changing",
    summary:
      "The algorithm breaks out of its main loop as soon as a full pass changes no distance. When that happens on the last allowed pass, a separate cycle check repeats the entire pass.",
    workload:
      "Register `n` vertices in reverse path order. Connect all but one in a directed chain. Count full relaxation passes and compare all distances and predecessors.",
    calculation:
      "Each of the first `n − 2` passes reaches one new vertex. The next pass changes nothing. That already rules out any further improvement, yet the cycle check adds a final pass.",
    unit: "relaxation passes",
    example: `import { Graph } from "./package/lib/graph.ts";
import { bellmanFord } from "./package/lib/alg/bellman-ford.ts";

export const run = (n: number) => {
  const graph = new Graph();
  for (let i = n - 1; i >= 0; i--) graph.setNode("v" + i);
  for (let i = 0; i < n - 2; i++) graph.setEdge("v" + i, "v" + (i + 1));
  return bellmanFord(graph, "v0");
};`,
    controls: `export const controls = () => [bellmanFord(new Graph().setNode('a'), 'a'), bellmanFord(new Graph().setEdge('a', 'b'), 'a', () => -1), bellmanFord(new Graph().setNodes(['a', 'b', 'c']), 'a')];`,
    probes: [
      [
        "const relaxAllEdges = function (): void {",
        "const relaxAllEdges = function (): void { tallyWork(0); ",
      ],
    ],
    action: "RelaxGraphEdges",
    setup: ["0", "0"],
    step: ["1", "IF i < n THEN 1 ELSE 0"],
    original: "n",
    proposed: "n - 1",
    minimum: 2,
    samples: [
      [4, 3],
      [5, 4],
      [6, 5],
      [7, 6],
      [8, 7],
      [9, 8],
      [10, 9],
      [12, 11],
      [16, 15],
      [24, 23],
      [32, 31],
      [48, 47],
      [64, 63],
    ],
    fix: "Return the result on a pass with no updates. Keep the negative-cycle check when all allowed passes made progress and for the one-vertex case.",
    patch: `diff --git a/lib/alg/bellman-ford.ts b/lib/alg/bellman-ford.ts
--- a/lib/alg/bellman-ford.ts
+++ b/lib/alg/bellman-ford.ts
@@ -69,7 +69,7 @@ function runBellmanFord(
         relaxAllEdges();
         if (!didADistanceUpgrade) {
             // Ιf no update was made in an iteration, Bellman-Ford has finished
-            break;
+            return results;
         }
     }
\x20
`,
  },
  {
    kind: "performance",
    name: "@dagrejs/graphlib",
    project: "Graphlib",
    slug: "dagrejs-graphlib-leaf-successors",
    file: "lib/graph.ts",
    line: 417,
    title: "A leaf test materializes every successor to check for one",
    summary:
      "`isLeaf` builds an array of all successors and reads its length. On an undirected graph it also constructs the union with every predecessor before deciding whether a neighbor exists.",
    workload:
      "Build a directed star with `n` leaves. Ask if the center is a leaf and count IDs materialized by the successor list.",
    calculation:
      "The center has `n` outgoing neighbors. Finding any one of them answers the question, so the test needs no array of names.",
    unit: "materialized neighbor IDs",
    example: `import { Graph } from "./package/lib/graph.ts";

export const run = (n: number) => {
  const graph = new Graph();
  for (let i = 0; i < n; i++) graph.setEdge("hub", String(i));
  return graph.isLeaf("hub");
};`,
    controls: `export const controls = () => { const g = new Graph({ directed: false }).setEdge('a', 'b').setNode('c'); return [g.isLeaf('a'), g.isLeaf('b'), g.isLeaf('c'), g.isLeaf('missing'), new Graph().setEdge('a', 'b').isLeaf('b')]; };`,
    probes: [["Object.keys(sucsV)", "tallyItems(Object.keys(sucsV))"]],
    action: "CheckForChild",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Inspect the adjacency records directly. Stop on the first outgoing entry and inspect incoming entries only in the undirected case.",
    patch: `diff --git a/lib/graph.ts b/lib/graph.ts
--- a/lib/graph.ts
+++ b/lib/graph.ts
@@ -412,13 +412,11 @@ export class Graph<GraphLabel = Label, NodeLabel = Label, EdgeLabel = Label> {
     }
\x20
     isLeaf(v: string): boolean {
-        let neighbors: string[] | undefined;
-        if (this.isDirected()) {
-            neighbors = this.successors(v);
-        } else {
-            neighbors = this.neighbors(v);
+        for (const _child in this._sucs[v]) return false;
+        if (!this.isDirected()) {
+            for (const _parent in this._preds[v]) return false;
         }
-        return (neighbors?.length ?? 0) === 0;
+        return true;
     }
\x20
     /**
`,
  },
  {
    kind: "performance",
    name: "@dagrejs/graphlib",
    project: "Graphlib",
    slug: "dagrejs-graphlib-parent-search",
    file: "lib/graph.ts",
    line: 463,
    title: "Sibling nodes repeat the same search for a surviving parent",
    summary:
      "When filtering a compound graph, the parent lookup records only the node where its search stops. All siblings traverse the same removed ancestors again.",
    workload:
      "Put `n` retained leaves below a chain of `n` parents and filter out the parents. Count calls to the parent resolver. Read every surviving parent.",
    calculation:
      "The first leaf visits `n + 1` nodes. Later leaves visit `n` each because only the root has a stored answer. Recording the result on the way back leaves one lookup for every later sibling.",
    unit: "parent resolver calls",
    example: `import { Graph } from "./package/lib/graph.ts";

export const run = (n: number) => {
  const graph = new Graph({ compound: true });
  for (let i = 1; i < n; i++) graph.setParent("p" + i, "p" + (i - 1));
  for (let i = 0; i < n; i++) graph.setParent("leaf" + i, "p" + (n - 1));
  const copy = graph.filterNodes(name => name.startsWith("leaf"));
  return copy.nodes().map(name => [name, copy.parent(name)]);
};`,
    controls: `export const controls = () => { const g = new Graph({ compound: true }).setParent('a', 'b').setParent('b', 'c'); return [g.filterNodes(v => v !== 'b').parent('a'), g.filterNodes(() => true).children('b')]; };`,
    probes: [
      [
        "const findParent = (v: string): string | undefined => {",
        "const findParent = (v: string): string | undefined => { tallyWork(0); ",
      ],
    ],
    action: "ResolveParent",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN n + 1 ELSE n", "IF i = 1 THEN n + 1 ELSE 1"],
    original: "n * n + 1",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [17, 8],
      [26, 10],
      [37, 12],
      [50, 14],
      [65, 16],
      [82, 18],
      [101, 20],
      [145, 24],
      [257, 32],
      [577, 48],
      [1025, 64],
      [2305, 96],
      [4097, 128],
    ],
    fix: "Fill in the existing parent table for every node on the search path. Siblings can then use the answer for their immediate parent, including an absent ancestor.",
    patch: `diff --git a/lib/graph.ts b/lib/graph.ts
--- a/lib/graph.ts
+++ b/lib/graph.ts
@@ -460,7 +460,9 @@ export class Graph<GraphLabel = Label, NodeLabel = Label, EdgeLabel = Label> {
             } else if (parent in parents) {
                 return parents[parent];
             } else {
-                return findParent(parent);
+                const ancestor = findParent(parent);
+                parents[v] = ancestor;
+                return ancestor;
             }
         };
\x20
`,
  },
  {
    kind: "performance",
    name: "@dagrejs/graphlib",
    project: "Graphlib",
    slug: "dagrejs-graphlib-unreachable-intermediate",
    file: "lib/alg/floyd-warshall.ts",
    line: 75,
    title: "Floyd-Warshall tries routes through unreachable vertices",
    summary:
      "The algorithm adds a distance for every triple of vertices. If the starting vertex cannot reach the intermediate one, every such sum has an infinite first term.",
    workload:
      "Compute all shortest paths on a graph of `n` isolated vertices. Count candidate distance sums and compare the complete tables.",
    calculation:
      "Each of `n` intermediates has `n` possible starts and `n` destinations. Only the intermediate itself can reach it. Skipping the other starts leaves `n²` sums.",
    unit: "candidate distance sums",
    example: `import { Graph } from "./package/lib/graph.ts";
import { floydWarshall } from "./package/lib/alg/floyd-warshall.ts";

export const run = (n: number) => {
  const graph = new Graph();
  for (let i = 0; i < n; i++) graph.setNode("v" + i);
  return floydWarshall(graph);
};`,
    controls: `export const controls = () => [floydWarshall(new Graph().setEdge('a', 'b').setEdge('b', 'c'), edge => edge.v === 'a' ? -1 : 3), floydWarshall(new Graph())];`,
    probes: [["ik.distance + kj.distance", "tallyWork(ik.distance + kj.distance)"]],
    action: "RelaxViaVertex",
    setup: ["0", "0"],
    step: ["n * n", "n"],
    original: "n * n * n",
    proposed: "n * n",
    minimum: 2,
    samples: [
      [64, 16],
      [125, 25],
      [216, 36],
      [343, 49],
      [512, 64],
      [729, 81],
      [1000, 100],
      [1728, 144],
      [4096, 256],
      [13824, 576],
      [32768, 1024],
      [110592, 2304],
      [262144, 4096],
    ],
    fix: "Check reachability before entering the destination loop. Finite paths, including negative weights, still go through the original distance comparison.",
    patch: `diff --git a/lib/alg/floyd-warshall.ts b/lib/alg/floyd-warshall.ts
--- a/lib/alg/floyd-warshall.ts
+++ b/lib/alg/floyd-warshall.ts
@@ -67,11 +67,12 @@ function runFloydWarshall(
         nodes.forEach(function (i) {
             const rowI = results[i];
             if (!rowI) return;
+            const ik = rowI[k];
+            if (!ik || ik.distance === Number.POSITIVE_INFINITY) return;
             nodes.forEach(function (j) {
-                const ik = rowI[k];
                 const kj = rowK[j];
                 const ij = rowI[j];
-                if (ik && kj && ij) {
+                if (kj && ij) {
                     const altDistance = ik.distance + kj.distance;
                     if (altDistance < ij.distance) {
                         ij.distance = altDistance;
`,
  },
  {
    kind: "performance",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-extrema-filter",
    file: "src/plugin/minMax/index.js",
    line: 14,
    title: "Selecting the latest date copies every candidate into a temporary list",
    summary:
      "The min/max plugin filters out missing entries into a fresh array. It uses that array only once, to pick a single date.",
    workload:
      "Select the maximum from `n` valid dates. Count references written to the intermediate filtered list and compare the final timestamps.",
    calculation:
      "All `n` entries survive the filter. Testing for missing entries inside the selection loop avoids all `n` temporary references.",
    unit: "filtered date references",
    example: `import dayjs from "./package/src/index.js";
import minMax from "./package/src/plugin/minMax/index.js";

dayjs.extend(minMax);

export const run = (n: number) => dayjs.max(Array.from({ length: n }, (_, i) => dayjs(i))).valueOf();`,
    controls: `export const controls = () => [dayjs.max([]), dayjs.min(null, dayjs(1), dayjs(3)).valueOf(), dayjs.max([dayjs(1), dayjs('bad')]).isValid()];`,
    probes: [["dates.filter(date => date)", "tallyItems(dates.filter(date => date))"]],
    action: "FindLatestDate",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Skip missing entries as the loop runs and carry the best original object forward. Preserve the first item on ties and the plugin's handling of invalid dates.",
    patch: `diff --git a/src/plugin/minMax/index.js b/src/plugin/minMax/index.js
--- a/src/plugin/minMax/index.js
+++ b/src/plugin/minMax/index.js
@@ -11,12 +11,11 @@ export default (o, c, d) => {
     if (dates.length === 1 && dates[0].length > 0) {
       [dates] = dates
     }
-    dates = dates.filter(date => date)
-    let result;
-    [result] = dates
-    for (let i = 1; i < dates.length; i += 1) {
-      if (!dates[i].isValid() || dates[i][method](result)) {
-        result = dates[i]
+    let result
+    for (let i = 0; i < dates.length; i += 1) {
+      const candidate = dates[i]
+      if (candidate && (!result || !candidate.isValid() || candidate[method](result))) {
+        result = candidate
       }
     }
     return result
`,
  },
  {
    kind: "performance",
    name: "dayjs",
    project: "Day.js",
    slug: "dayjs-negative-year-parse",
    file: "src/plugin/negativeYear/index.js",
    line: 8,
    title: "Negative years parse their unsigned date twice",
    summary:
      "The negative-year plugin first parses the unsigned date in local time. Both branches immediately overwrite that result with another parse, even when the caller requested local time.",
    workload:
      "Read `n` dates with negative four-digit years. Count calls that parse the unsigned part of the date and compare all resulting years.",
    calculation:
      "The local path calls the same parser twice for each input. Selecting local or UTC parsing first leaves one parse per date.",
    unit: "unsigned date parses",
    example: `import dayjs from "./package/src/index.js";
import negativeYear from "./package/src/plugin/negativeYear/index.js";

dayjs.extend(negativeYear);

export const run = (n: number) => Array.from({ length: n }, (_, i) => dayjs("-" + (2000 + i) + "-04-01").year());`,
    controls: `export const controls = () => ['2020-01-05', '-2000-02-29', '-2021-12-31'].map(date => dayjs(date).format());`,
    probes: [
      ["dayjs(normalData)", "tallyWork(dayjs(normalData))"],
      ["dayjs.utc(normalData)", "tallyWork(dayjs.utc(normalData))"],
    ],
    action: "ReadNegativeYear",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Select the parser before constructing the date. The sign check and year adjustment still operate on the selected result.",
    patch: `diff --git a/src/plugin/negativeYear/index.js b/src/plugin/negativeYear/index.js
--- a/src/plugin/negativeYear/index.js
+++ b/src/plugin/negativeYear/index.js
@@ -5,12 +5,7 @@ export default (_, c, dayjs) => {
     const { date, utc } = cfg
     if (typeof date === 'string' && date.charAt(0) === '-') {
       const normalData = date.slice(1)
-      let newDate = dayjs(normalData)
-      if (utc) {
-        newDate = dayjs.utc(normalData)
-      } else {
-        newDate = dayjs(normalData)
-      }
+      const newDate = utc ? dayjs.utc(normalData) : dayjs(normalData)
       const fullYear = newDate.year()
       if (date.indexOf(\`-\${fullYear}\`) !== -1) {
         return dayjs(newDate).subtract(fullYear * 2, 'year').toDate()
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-missing-update",
    file: "packages/effect/src/Array.ts",
    line: 2058,
    title: "An out-of-range update copies a whole array before returning None",
    summary:
      "`modify` allocates an array from its input before it checks the index. A caller asking for the first position beyond an array already has enough information to rule it out.",
    workload:
      "Request an update at index `n` in an array of length `n`. Count items copied for the attempted update and check the returned option.",
    calculation:
      "Copying the input visits `n` items and then the range check discards the copy. Testing the array length first rules out the update without reading its contents.",
    unit: "copied items",
    example: `import { modify } from "./package/packages/effect/src/Array.ts";

export const run = (n: number) => modify(Array.from({ length: n }, (_, index) => index), n, value => value + 1)._tag;`,
    controls: `export const controls = () => [modify([1, 2], 1, value => value + 1), modify([], 0, Number), modify(new Set([1, 2]), 1, Number), modify([1], -1, Number)];`,
    probes: [["Array.from(self)", "tallyItems(Array.from(self))"]],
    action: "RejectMissingItem",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Reject an invalid array index before allocating a replacement. Keep the check after conversion for general iterables, whose length can be unknown.",
    patch: `diff --git a/packages/effect/src/Array.ts b/packages/effect/src/Array.ts
--- a/packages/effect/src/Array.ts
+++ b/packages/effect/src/Array.ts
@@ -2055,8 +2055,11 @@ export const modify: {
     f: (a: ReadonlyArray.Infer<S>) => B
   ): Option.Option<ReadonlyArray.With<S, ReadonlyArray.Infer<S> | B>>
 } = dual(3, <A, B>(self: Iterable<A>, i: number, f: (a: A) => B): Option.Option<Array<A | B>> => {
-  const arr = Array.from(self)
   const index = Math.floor(i)
+  if (Array.isArray(self) && isOutOfBounds(index, self)) {
+    return Option.none()
+  }
+  const arr = Array.from(self)
   if (isOutOfBounds(index, arr)) {
     return Option.none()
   }
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-pair-staging",
    file: "packages/effect/src/Array.ts",
    line: 2375,
    title: "Unzipping a generator retains every pair in a third list",
    summary:
      "Before splitting pairs into two columns, `unzip` drains a one-shot iterator into an array. That array keeps each intermediate pair alive until both columns are complete.",
    workload:
      "Generate `n` pairs of numbers on demand. Count how many pairs the implementation stores in a temporary input array, then check both columns.",
    calculation:
      "Materializing the generator stores `n` pair references. Each output column can grow as soon as the next pair arrives, leaving no need for the staging array.",
    unit: "staged pairs",
    example: `import { unzip } from "./package/packages/effect/src/Array.ts";

export const run = (n: number) => {
  function* pairs(): Generator<readonly [number, number]> {
    for (let index = 0; index < n; index++) yield [index, -index];
  }
  return unzip(pairs());
};`,
    controls: `export const controls = () => [unzip([]), unzip([[1, 'x'], [2, 'y']] as const), unzip(new Set([[1, 'a'] as const]))];`,
    probes: [["fromIterable(self)", "tallyItems(fromIterable(self))"]],
    action: "UnzipPair",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Append both components of each pair during iteration. The two output arrays carry the result and a generator can release each pair as it advances.",
    patch: `diff --git a/packages/effect/src/Array.ts b/packages/effect/src/Array.ts
--- a/packages/effect/src/Array.ts
+++ b/packages/effect/src/Array.ts
@@ -2372,17 +2372,13 @@ export const unzip: <S extends Iterable<readonly [any, any]>>(
 ) => S extends NonEmptyReadonlyArray<readonly [infer A, infer B]> ? [NonEmptyArray<A>, NonEmptyArray<B>]
   : S extends Iterable<readonly [infer A, infer B]> ? [Array<A>, Array<B>]
   : never = (<A, B>(self: Iterable<readonly [A, B]>): [Array<A>, Array<B>] => {
-    const input = fromIterable(self)
-    if (isReadonlyArrayNonEmpty(input)) {
-      const fa: NonEmptyArray<A> = [input[0][0]]
-      const fb: NonEmptyArray<B> = [input[0][1]]
-      for (let i = 1; i < input.length; i++) {
-        fa[i] = input[i][0]
-        fb[i] = input[i][1]
-      }
-      return [fa, fb]
-    }
-    return [[], []]
+  const fa: Array<A> = []
+  const fb: Array<B> = []
+  for (const pair of self) {
+    fa.push(pair[0])
+    fb.push(pair[1])
+  }
+  return [fa, fb]
   }) as any
\x20
 /**
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-rotate-parts",
    file: "packages/effect/src/Array.ts",
    line: 2608,
    title: "Rotating an array by one materializes two pieces before joining them",
    summary:
      "`rotate` splits the list at the pivot and concatenates the two pieces in the opposite order. Both pieces are temporary even for a one-position rotation.",
    workload:
      "Rotate `n` consecutive integers one position to the left. Count entries in the two arrays returned by the split. Retain both input and output to detect changes to the source.",
    calculation:
      "The two pieces contain one and `n − 1` elements. Direct placement fills a final array without allocating either piece.",
    unit: "temporary split entries",
    example: `import { rotate } from "./package/packages/effect/src/Array.ts";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  return [rotate(values, -1), values];
};`,
    controls: `export const controls = () => [0, 1, -1, 5, -4, 1.2, NaN].map(count => [rotate([], count), rotate([1, 2, 3], count), rotate([, 2, , 4], count)]);`,
    probes: [["return appendAll(s, f)", "tallyItems(s); tallyItems(f); return appendAll(s, f)"]],
    action: "PlaceRotatedItem",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Write the suffix and then the prefix into an array of the final length. Resolve positive and negative rotations to the same pivot and preserve holes in the sliced suffix.",
    patch: `diff --git a/packages/effect/src/Array.ts b/packages/effect/src/Array.ts
--- a/packages/effect/src/Array.ts
+++ b/packages/effect/src/Array.ts
@@ -2604,12 +2604,15 @@ export const rotate: {
     if (isOutOfBounds(Math.abs(m), input) || m === 0) {
       return copy(input)
     }
-    if (m < 0) {
-      const [f, s] = splitAtNonEmpty(input, -m)
-      return appendAll(s, f)
-    } else {
-      return rotate(input, m - len)
+    const pivot = m < 0 ? -m : len - m
+    const result = new Array<A>(len)
+    for (let i = pivot; i < len; i++) {
+      if (i in input) result[i - pivot] = input[i]
+    }
+    for (let i = 0; i < pivot; i++) {
+      result[len - pivot + i] = input[i]
     }
+    return result
   }
   return []
 })
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-separator-tail",
    file: "packages/effect/src/Array.ts",
    line: 2424,
    title: "Inserting separators copies everything after the first element",
    summary:
      "`intersperse` starts its result with the first item. To add the separators it slices off a second array containing every remaining item and reads it once.",
    workload:
      "Put a separator between successive integers in an array of length `n`. Count the elements copied into the intermediate tail.",
    calculation:
      "The tail has `n − 1` elements. A loop beginning at index one can read those elements from the input itself.",
    unit: "tail elements copied",
    example: `import { intersperse } from "./package/packages/effect/src/Array.ts";

export const run = (n: number) => intersperse(Array.from({ length: n }, (_, index) => index), -1);`,
    controls: `export const controls = () => [intersperse([], 0), intersperse([1], 0), intersperse(new Set([2, 3, 1]), 0)];`,
    probes: [["tailNonEmpty(input)", "tallyItems(tailNonEmpty(input))"]],
    action: "InterleaveItem",
    setup: ["0", "0"],
    step: ["IF i > 1 THEN 1 ELSE 0", "0"],
    original: "n - 1",
    proposed: "0",
    minimum: 2,
    samples: [
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [11, 0],
      [15, 0],
      [23, 0],
      [31, 0],
      [47, 0],
      [63, 0],
    ],
    fix: "Start the loop at the second item and append each separator alongside its next value. Keep the empty and single-item results unchanged.",
    patch: `diff --git a/packages/effect/src/Array.ts b/packages/effect/src/Array.ts
--- a/packages/effect/src/Array.ts
+++ b/packages/effect/src/Array.ts
@@ -2421,12 +2421,8 @@ export const intersperse: {
   const input = fromIterable(self)
   if (isReadonlyArrayNonEmpty(input)) {
     const out: NonEmptyArray<A | B> = [headNonEmpty(input)]
-    const tail = tailNonEmpty(input)
-    for (let i = 0; i < tail.length; i++) {
-      if (i < tail.length) {
-        out.push(middle)
-      }
-      out.push(tail[i])
+    for (let i = 1; i < input.length; i++) {
+      out.push(middle, input[i])
     }
     return out
   }
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-union-staging",
    file: "packages/effect/src/Array.ts",
    line: 3364,
    title: "Union builds a combined array before it starts deduplicating",
    summary:
      "Both arrays are already available. `union` concatenates them and then reads the resulting array once to construct a second result through the hash buckets.",
    workload:
      "Combine two disjoint, internally distinct lists of `n` integers. Count elements placed in the temporary concatenation and compare the ordered union.",
    calculation:
      "The staging list holds all `2n` input values. The same bucket table can process the two inputs in order without that intermediate list.",
    unit: "staged elements",
    example: `import { union } from "./package/packages/effect/src/Array.ts";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  return union(values, values.map(value => value + n));
};`,
    controls: `export const controls = () => [union([], [1, 2]), union([NaN, 1], [NaN, 2]), union(new Set([1, 2]), new Set([2, 3]))];`,
    probes: [["appendAll(a, b)", "tallyItems(appendAll(a, b))"]],
    action: "InsertUnionMember",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Visit each input in sequence, sharing the existing collision-aware insertion routine. Keep the empty-input shortcuts and the original order of first occurrences.",
    patch: `diff --git a/packages/effect/src/Array.ts b/packages/effect/src/Array.ts
--- a/packages/effect/src/Array.ts
+++ b/packages/effect/src/Array.ts
@@ -3360,10 +3360,16 @@ export const union: {
   <A, B>(self: Iterable<A>, that: Iterable<B>): Array<A | B> => {
     const a = fromIterable(self)
     const b = fromIterable(that)
-    if (isReadonlyArrayNonEmpty(a)) {
-      return isReadonlyArrayNonEmpty(b) ? dedupe(appendAll(a, b)) : a
+    if (a.length === 0) return b
+    if (b.length === 0) return a
+    const buckets: HashBuckets = new Map()
+    const out: Array<A | B> = []
+    for (const list of [a, b]) {
+      for (const value of list) {
+        if (hashBucketsAdd(buckets, value)) out.push(value)
+      }
     }
-    return b
+    return out
   }
 )
\x20
`,
  },
  {
    kind: "performance",
    name: "effect",
    project: "Effect",
    slug: "effect-zip-final-read",
    file: "packages/effect/src/Iterable.ts",
    line: 959,
    title: "A lazy zip reads an extra item after its left input ends",
    summary:
      "Once the left iterator reports completion, no further pair can exist. `zipWith` still pulls a value from the right iterator before checking that result.",
    workload:
      "Zip `n` single-item lists with separate two-item iterators. Consume every result and count calls to the right iterator.",
    calculation:
      "Each zip asks for one real pair and probes for completion once. The second right-hand read produces no pair. Checking the left result first removes one read per zip.",
    unit: "right iterator reads",
    example: `import { zipWith } from "./package/packages/effect/src/Iterable.ts";

export const run = (n: number) => Array.from({ length: n }, (_, index) =>
  Array.from(zipWith([index], [1, 2].values(), (left, right) => left + right)));`,
    controls: `export const controls = () => [Array.from(zipWith([1, 2], [4], (a, b) => a + b)), Array.from(zipWith([1], [], Number)), Array.from(zipWith([], [2], Number))];`,
    probes: [["thatIterator.next()", "tallyWork(thatIterator.next())"]],
    action: "ReadZipPartner",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Return immediately when the first iterator ends. This keeps the extra value available to a caller that retained the right iterator. A shorter right input still requires checking its next result.",
    patch: `diff --git a/packages/effect/src/Iterable.ts b/packages/effect/src/Iterable.ts
--- a/packages/effect/src/Iterable.ts
+++ b/packages/effect/src/Iterable.ts
@@ -956,8 +956,9 @@ export const zipWith: {
     return {
       next() {
         const selfResult = selfIterator.next()
+        if (selfResult.done) return { done: true, value: undefined }
         const thatResult = thatIterator.next()
-        if (selfResult.done || thatResult.done) {
+        if (thatResult.done) {
           return { done: true, value: undefined }
         }
         return { done: false, value: f(selfResult.value, thatResult.value) }
`,
  },
  {
    kind: "performance",
    name: "es-toolkit",
    project: "es-toolkit",
    slug: "es-toolkit-compaction-prefix",
    file: "src/array/remove.ts",
    line: 37,
    title: "Removing the last item rewrites the entire prefix",
    summary:
      "The array compactor writes each retained item to its own index until a removal opens a gap. When only the last item matches, no value needs to move.",
    workload:
      "Remove the last of `n` integers. Count assignments to array elements and compare both the removed items and the remaining array.",
    calculation:
      "Every one of the first `n − 1` items has equal source and destination indices. Truncating the array after the scan already discards the final item.",
    unit: "item assignments",
    example: `import { remove } from "./package/src/array/remove.ts";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  return [remove(values, value => value === n - 1), values];
};`,
    controls: `export const controls = () => { const values = [1, , 3, 4]; return [remove(values, x => x === 1), values, remove([1, 2], () => false)]; };`,
    probes: [["arr[resultIndex++] = arr[i];", "tallyWork(0, 1); arr[resultIndex++] = arr[i];"]],
    action: "KeepPrefixItem",
    setup: ["0", "0"],
    step: ["IF i < n THEN 1 ELSE 0", "0"],
    original: "n - 1",
    proposed: "0",
    minimum: 2,
    samples: [
      [3, 0],
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [11, 0],
      [15, 0],
      [23, 0],
      [31, 0],
      [47, 0],
      [63, 0],
    ],
    fix: "Advance the write position without touching the array until the first removal. After a gap opens, use the original logic to move values and holes.",
    patch: `diff --git a/src/array/remove.ts b/src/array/remove.ts
--- a/src/array/remove.ts
+++ b/src/array/remove.ts
@@ -27,6 +27,11 @@ export function remove<T>(arr: T[], shouldRemoveElement: (value: T, index: numbe
       continue;
     }
\x20
+    if (resultIndex === i) {
+      resultIndex++;
+      continue;
+    }
+
     // For handling sparse arrays
     if (!Object.hasOwn(arr, i)) {
       // oxlint-disable-next-line typescript/no-array-delete -- keeps the hole so the array can be compacted in place below
`,
  },
  {
    kind: "performance",
    name: "es-toolkit",
    project: "es-toolkit",
    slug: "es-toolkit-exhausted-keys",
    file: "src/array/intersectionBy.ts",
    line: 42,
    title: "Intersection keeps projecting after the last match",
    summary:
      "`intersectionBy` removes each matching key from a set so it can appear in the result only once. The scan continues after that set becomes empty.",
    workload:
      "Intersect `n` ascending integers starting at zero with the single key zero. Count identity mapper calls on both inputs.",
    calculation:
      "The right side needs one projection. The first left item consumes its only key. Each of the remaining `n − 1` projections sees an empty set.",
    unit: "key projections",
    example: `import { intersectionBy } from "./package/src/array/intersectionBy.ts";

export const run = (n: number) => intersectionBy(Array.from({ length: n }, (_, index) => index), [0], value => Number(value));`,
    controls: `export const controls = () => [intersectionBy([1, 1, 2], [2, 1], Number), intersectionBy([1, 2], [], Number), intersectionBy([1, 1], [2], Number)];`,
    probes: [["Number(value)", "tallyWork(Number(value))", "workload.ts"]],
    action: "MatchLastKey",
    setup: ["1", "1"],
    step: ["1", "IF i = 1 THEN 1 ELSE 0"],
    original: "n + 1",
    proposed: "2",
    minimum: 2,
    samples: [
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 2],
      [9, 2],
      [10, 2],
      [11, 2],
      [13, 2],
      [17, 2],
      [25, 2],
      [33, 2],
      [49, 2],
      [65, 2],
    ],
    fix: "Stop scanning when no unmatched keys remain. A pure mapper gives the same ordered intersection, including when the second input starts empty.",
    patch: `diff --git a/src/array/intersectionBy.ts b/src/array/intersectionBy.ts
--- a/src/array/intersectionBy.ts
+++ b/src/array/intersectionBy.ts
@@ -39,7 +39,7 @@ export function intersectionBy<T, U>(
   const result: T[] = [];
   const mappedSecondSet = new Set(secondArr.map(mapper));
\x20
-  for (let i = 0; i < firstArr.length; i++) {
+  for (let i = 0; mappedSecondSet.size > 0 && i < firstArr.length; i++) {
     const item = firstArr[i];
     const mappedItem = mapper(item);
\x20
`,
  },
  {
    kind: "performance",
    name: "es-toolkit",
    project: "es-toolkit",
    slug: "es-toolkit-median-copy",
    file: "src/math/medianBy.ts",
    line: 26,
    title: "The median copies a private list before sorting it",
    summary:
      "`medianBy` owns the list it builds with the projection function. `median` makes a defensive copy of that list even though no caller can observe it.",
    workload:
      "Compute the median of `n` negated indices and count values copied by the defensive slice. Keep the input in the result to check its order.",
    calculation:
      "The slice copies all `n` projections. Sorting the private list directly removes that pass and leaves the original collection unchanged.",
    unit: "copied values",
    example: `import { medianBy } from "./package/src/math/medianBy.ts";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  return [medianBy(values, value => -value), values];
};`,
    controls: `export const controls = () => [medianBy([], Number), medianBy([5, 1, 1, 3], Number)];`,
    probes: [["nums.slice()", "tallyItems(nums.slice())", "src/math/median.ts"]],
    action: "SortProjectedValues",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Split the median calculation from its defensive copy. Keep copying for the public median function and let the projection path pass its own list directly to the internal helper.",
    patch: `diff --git a/src/math/medianBy.ts b/src/math/medianBy.ts
--- a/src/math/medianBy.ts
+++ b/src/math/medianBy.ts
@@ -1,4 +1,4 @@
-import { median } from './median.ts';
+import { medianInPlace } from './median.ts';
\x20
 /**
  * Calculates the median of an array of elements when applying
@@ -23,5 +23,5 @@ import { median } from './median.ts';
 export function medianBy<T>(items: readonly T[], getValue: (element: T) => number): number {
   const nums = items.map(x => getValue(x));
\x20
-  return median(nums);
+  return medianInPlace(nums);
 }
diff --git a/src/math/median.ts b/src/math/median.ts
--- a/src/math/median.ts
+++ b/src/math/median.ts
@@ -21,11 +21,15 @@
  * // result will be 2.5
  */
 export function median(nums: readonly number[]): number {
+  return medianInPlace(nums.slice());
+}
+
+export function medianInPlace(nums: number[]): number {
   if (nums.length === 0) {
     return NaN;
   }
\x20
-  const sorted = nums.slice().sort((a, b) => a - b);
+  const sorted = nums.sort((a, b) => a - b);
   const middleIndex = Math.floor(sorted.length / 2);
\x20
   if (sorted.length % 2 === 0) {
`,
  },
  {
    kind: "performance",
    name: "es-toolkit",
    project: "es-toolkit",
    slug: "es-toolkit-xor-projections",
    file: "src/array/xorBy.ts",
    line: 25,
    title: "A symmetric difference computes each key three times",
    summary:
      "`xorBy` computes a union and an intersection before subtracting one from the other. All three operations call the same key function.",
    workload:
      "Pass two disjoint lists of `n` integers each. Count invocations of a pure identity mapper and check the ordered output.",
    calculation:
      "The union maps both lists. The intersection maps both again and the final difference maps the entire union. Keeping the first representative of each key needs one projection per input.",
    unit: "mapper calls",
    example: `import { xorBy } from "./package/src/array/xorBy.ts";

export const run = (n: number) => {
  const left = Array.from({ length: n }, (_, index) => index);
  return xorBy(left, left.map(value => value + n), value => Number(value));
};`,
    controls: `export const controls = () => [xorBy([1, 1, 2, 3], [3, 3, 4, 4], Math.abs), xorBy([], [1, 1], Math.abs), xorBy([NaN, 0], [NaN, -0], Number)];`,
    probes: [["Number(value)", "tallyWork(Number(value))", "workload.ts"]],
    action: "ProjectExclusiveKey",
    setup: ["0", "0"],
    step: ["6", "2"],
    original: "6 * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [24, 8],
      [30, 10],
      [36, 12],
      [42, 14],
      [48, 16],
      [54, 18],
      [60, 20],
      [72, 24],
      [96, 32],
      [144, 48],
      [192, 64],
      [288, 96],
      [384, 128],
    ],
    fix: "Index the left representatives by key. On the first occurrence of a right key, delete a shared entry or append a right-only one. This assumes the mapper produces the same key on repeated calls.",
    patch: `diff --git a/src/array/xorBy.ts b/src/array/xorBy.ts
--- a/src/array/xorBy.ts
+++ b/src/array/xorBy.ts
@@ -1,6 +1,3 @@
-import { differenceBy } from './differenceBy.ts';
-import { intersectionBy } from './intersectionBy.ts';
-import { unionBy } from './unionBy.ts';
\x20
 /**
  * Computes the symmetric difference between two arrays using a custom mapping function.
@@ -22,8 +19,17 @@ import { unionBy } from './unionBy.ts';
  * // Returns [{ id: 1 }, { id: 3 }]
  */
 export function xorBy<T, U>(arr1: readonly T[], arr2: readonly T[], mapper: (item: T) => U): T[] {
-  const union = unionBy(arr1, arr2, mapper);
-  const intersection = intersectionBy(arr1, arr2, mapper);
-
-  return differenceBy(union, intersection, mapper);
+  const result = new Map<U, T>();
+  for (const item of arr1) {
+    const key = mapper(item);
+    if (!result.has(key)) result.set(key, item);
+  }
+  const seen = new Set<U>();
+  for (const item of arr2) {
+    const key = mapper(item);
+    if (seen.has(key)) continue;
+    seen.add(key);
+    if (!result.delete(key)) result.set(key, item);
+  }
+  return Array.from(result.values());
 }
`,
  },
  {
    kind: "performance",
    name: "es-toolkit",
    project: "es-toolkit",
    slug: "es-toolkit-zip-arguments",
    file: "src/array/zipWith.ts",
    line: 116,
    title: "Zipping two lists allocates a temporary row for every call",
    summary:
      "`zipWith` maps the input arrays to a fresh list of arguments at every position. The callback receives the values as separate arguments, so the temporary list never escapes.",
    workload:
      "Zip two length-`n` lists using addition and the current index. Count temporary argument arrays created during traversal.",
    calculation:
      "All `n` positions have the same number of arguments. Filling one row repeatedly gives the callback the same values with a single allocation.",
    unit: "argument arrays",
    example: `import { zipWith } from "./package/src/array/zipWith.ts";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  return zipWith(values, values, (left, right, index) => left + right + index);
};`,
    controls: `export const controls = () => [zipWith([1, 2], [3], (a, b, index) => [a, b, index]), zipWith([], value => value), zipWith([1, 2], (value, index) => value + index)];`,
    probes: [["const elements: T[] =", "tallyWork(0, 1); const elements: T[] ="]],
    action: "FillZipArguments",
    setup: ["0", "1"],
    step: ["1", "0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Allocate a single argument array outside the loop and overwrite every slot at each position. Shorter inputs still contribute undefined.",
    patch: `diff --git a/src/array/zipWith.ts b/src/array/zipWith.ts
--- a/src/array/zipWith.ts
+++ b/src/array/zipWith.ts
@@ -112,8 +112,11 @@ export function zipWith<T, R>(arr1: readonly T[], ...rest: any[]): R[] {
   const maxIndex = Math.max(...arrs.map(arr => arr.length));
   const result: R[] = Array(maxIndex);
\x20
+  const elements: T[] = Array(arrs.length);
   for (let i = 0; i < maxIndex; i++) {
-    const elements: T[] = arrs.map(arr => arr[i]);
+    for (let column = 0; column < arrs.length; column++) {
+      elements[column] = arrs[column][i];
+    }
     result[i] = combine(...elements, i);
   }
\x20
`,
  },
  {
    kind: "performance",
    name: "fp-ts",
    project: "fp-ts",
    slug: "fp-ts-map-pop",
    file: "src/ReadonlyMap.ts",
    line: 283,
    title: "Popping a map entry searches for its key twice",
    summary:
      "`pop` looks up the value and then calls `deleteAt`. For a custom equality relation both operations scan the keys. The first lookup already found the exact stored key needed for deletion.",
    workload:
      "Remove the last key from a map of `n` entries with case-insensitive string equality. Count key comparisons and compare the removed value and remaining entries.",
    calculation:
      "A differently cased query matches only the last key. The two searches each make `n` comparisons. Reusing the matched key reduces that to one search.",
    unit: "key comparisons",
    example: `import { pop } from "./package/src/ReadonlyMap.ts";

const remove = pop({ equals: (a: string, b: string) => a.toLowerCase() === b.toLowerCase() });

export const run = (n: number) => {
  const values = new Map(Array.from({ length: n }, (_, i) => ["Key" + i, i] as const));
  return remove("KEY" + (n - 1))(values);
};`,
    controls: `export const controls = () => [remove('a')(new Map()), remove('missing')(new Map([['A', 1]]))];`,
    probes: [["E.equals(ka, k)", "tallyWork(E.equals(ka, k))"]],
    action: "PopMappedValue",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Call `lookupWithKey` once and delete the returned original key from a copy. A missing key still returns the empty option.",
    patch: `diff --git a/src/ReadonlyMap.ts b/src/ReadonlyMap.ts
--- a/src/ReadonlyMap.ts
+++ b/src/ReadonlyMap.ts
@@ -273,15 +273,14 @@ export const modifyAt = <K>(
  * @since 2.5.0
  */
 export function pop<K>(E: Eq<K>): (k: K) => <A>(m: ReadonlyMap<K, A>) => Option<readonly [A, ReadonlyMap<K, A>]> {
-  const lookupE = lookup(E)
-  const deleteAtE = deleteAt(E)
-  return (k) => {
-    const deleteAtEk = deleteAtE(k)
-    return (m) =>
-      pipe(
-        lookupE(k, m),
-        O.map((a) => [a, deleteAtEk(m)])
-      )
+  const find = lookupWithKey(E)
+  return (k) => (m) => {
+    const found = find(k, m)
+    if (_.isNone(found)) return _.none
+    const [key, value] = found.value
+    const rest = new Map(m)
+    rest.delete(key)
+    return _.some([value, rest])
   }
 }
\x20
diff --git a/src/Map.ts b/src/Map.ts
--- a/src/Map.ts
+++ b/src/Map.ts
@@ -205,15 +205,14 @@ export const modifyAt = <K>(E: Eq<K>): (<A>(k: K, f: (a: A) => A) => (m: Map<K,
  * @since 2.0.0
  */
 export function pop<K>(E: Eq<K>): (k: K) => <A>(m: Map<K, A>) => Option<[A, Map<K, A>]> {
-  const lookupE = lookup(E)
-  const deleteAtE = deleteAt(E)
-  return (k) => {
-    const deleteAtEk = deleteAtE(k)
-    return (m) =>
-      pipe(
-        lookupE(k, m),
-        O.map((a) => [a, deleteAtEk(m)])
-      )
+  const find = lookupWithKey(E)
+  return (k) => (m) => {
+    const found = find(k, m)
+    if (_.isNone(found)) return _.none
+    const [key, value] = found.value
+    const rest = new Map(m)
+    rest.delete(key)
+    return _.some([value, rest])
   }
 }
\x20
`,
  },
  {
    kind: "performance",
    name: "fraction.js",
    project: "Fraction.js",
    slug: "fraction-js-continued-prefixes",
    file: "src/fraction.js",
    line: 1036,
    title: "Fraction simplification rebuilds each approximation from scratch",
    summary:
      "Each longer prefix of a continued fraction defines a more precise candidate. `simplify` restarts at the end of each prefix and works backward through all earlier terms.",
    workload:
      "Build a fraction whose expansion has `n` ones followed by a two. Use a tolerance of `1e-60` to visit all `n` proper prefixes at the measured sizes. Count reciprocal calls during simplification.",
    calculation:
      "Prefix `i` needs `i − 1` reciprocal calls in the backward loop. Carrying the previous two numerators and denominators gives the next prefix by multiplication and addition. The formula counts prefixes visited.",
    unit: "reciprocal calls",
    example: `import Fraction from "./package/src/fraction.js";

export const run = (n: number) => {
  let top = 2n, bottom = 1n;
  for (let i = 0; i < n; i++) [top, bottom] = [top + bottom, top];
  return new Fraction(top, bottom).simplify(1e-60).toFraction();
};`,
    controls: `export const controls = () => [new Fraction(415, 93).simplify(0.1).toFraction(), new Fraction(-415, 93).simplify(0.01).toFraction(), new Fraction(5).simplify().toFraction()];`,
    probes: [["s['inverse']()", "tallyWork(s['inverse']())"]],
    action: "ExtendConvergent",
    setup: ["0", "0"],
    step: ["i - 1", "0"],
    original: "(n * (n - 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [6, 0],
      [10, 0],
      [15, 0],
      [21, 0],
      [28, 0],
      [36, 0],
      [45, 0],
      [66, 0],
      [120, 0],
      [276, 0],
      [496, 0],
      [1128, 0],
      [2016, 0],
    ],
    fix: "Extend each candidate from the previous two. Keep the original order, tolerance test and sign restoration, including the early return for a good enough candidate.",
    patch: `diff --git a/src/fraction.js b/src/fraction.js
--- a/src/fraction.js
+++ b/src/fraction.js
@@ -1029,12 +1029,16 @@ Fraction.prototype = {
     const thisABS = this['abs']();
     const cont = thisABS['toContinued']();
\x20
+    let p0 = C_ZERO, p1 = C_ONE;
+    let q0 = C_ONE, q1 = C_ZERO;
     for (let i = 1; i < cont.length; i++) {
-
-      let s = newFraction(cont[i - 1], C_ONE);
-      for (let k = i - 2; k >= 0; k--) {
-        s = s['inverse']()['add'](cont[k]);
-      }
+      const a = cont[i - 1];
+      const p = a * p1 + p0, q = a * q1 + q0;
+      p0 = p1;
+      p1 = p;
+      q0 = q1;
+      q1 = q;
+      const s = newFraction(p, q);
\x20
       let t = s['sub'](thisABS);
       if (t['n'] * ieps < t['d']) { // More robust than Math.abs(t.valueOf()) < eps
`,
  },
  {
    kind: "performance",
    name: "fuse.js",
    project: "Fuse.js",
    slug: "fuse-js-blank-results",
    file: "src/core/index.ts",
    line: 242,
    title: "A blank search builds every result before returning the first suggestion",
    summary:
      "The blank-query branch maps every document to an item and index pair, then slices that array. A picker showing one default suggestion creates and discards all the remaining pairs.",
    workload:
      "Index `n` titles and run an empty search with a one-result limit. Count result objects constructed by the blank branch. Compare the returned title and source position.",
    calculation:
      "Mapping first creates `n` pairs. Restricting the input to the requested prefix before mapping builds exactly one.",
    unit: "result objects",
    example: `import Fuse from "./package/src/core/index.ts";

export const run = (n: number) => {
  const titles = Array.from({ length: n }, (_, i) => "Book " + i);
  return new Fuse(titles).search("", { limit: 1 });
};`,
    controls: `export const controls = () => [0, 3, -1].map(limit => new Fuse(['abc', 'def']).search(' ', {limit}));`,
    probes: [
      [
        "({\n        item,\n        refIndex: idx\n      })",
        "tallyWork(({\n        item,\n        refIndex: idx\n      }))",
      ],
    ],
    action: "ListInitialSuggestions",
    setup: ["0", "1"],
    step: ["1", "0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Apply the limit to the input first. The slice still allocates a prefix array for a bounded request, but only displayed entries need result objects. The starting index stays zero.",
    patch: `diff --git a/src/core/index.ts b/src/core/index.ts
--- a/src/core/index.ts
+++ b/src/core/index.ts
@@ -239,14 +239,11 @@ export default class Fuse<T> {
\x20
     // Empty string query returns all docs (useful for search UIs)
     if (isString(query) && !query.trim()) {
-      let docs: FuseResult<T>[] = this._docs.map((item, idx) => ({
+      const items = isNumber(limit) && limit > -1 ? this._docs.slice(0, limit) : this._docs
+      return items.map((item, idx) => ({
         item,
         refIndex: idx
       }))
-      if (isNumber(limit) && limit > -1) {
-        docs = docs.slice(0, limit)
-      }
-      return docs
     }
\x20
     // The heap selects a sorted top-N, so it only applies when sorting is on.
`,
  },
  {
    kind: "performance",
    name: "fuse.js",
    project: "Fuse.js",
    slug: "fuse-js-removal-pass",
    file: "src/tools/FuseIndex.ts",
    line: 132,
    title: "Removing one title scans the search index twice",
    summary:
      "`removeAt` first looks for the deleted record, then starts at the beginning again to adjust later document indices. Removing the final title still runs both passes over the earlier records.",
    workload:
      "Delete the last of `n` indexed titles. Count record inspections in the removal loops and compare the surviving serialized records and their source positions.",
    calculation:
      "Finding the last title takes `n` inspections. The second pass checks `n − 1` survivors. Updating later indices during the search visits each record only once, even when records are out of order.",
    unit: "record inspections",
    example: `import Fuse from "./package/src/core/index.ts";

export const run = (n: number) => {
  const titles = Array.from({ length: n }, (_, i) => "Book " + i);
  const engine = new Fuse(titles);
  engine.removeAt(n - 1);
  return engine.getIndex().toJSON();
};`,
    controls: `export const controls = () => [0, 1, 2].map(i => {
  const engine = new Fuse(["a", "", "b"]);
  engine.removeAt(i);
  return engine.getIndex().toJSON();
});`,
    probes: [
      ["if (this.records[i].i === idx)", "tallyWork(0, 1); if (this.records[i].i === idx)"],
      ["if (this.records[i].i > idx)", "tallyWork(0, 1); if (this.records[i].i > idx)"],
      ["const record = this.records[i]", "tallyWork(0, 1); const record = this.records[i]"],
    ],
    action: "ShiftDocumentIds",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN 1 ELSE 2", "1"],
    original: "2 * n - 1",
    proposed: "n",
    minimum: 2,
    samples: [
      [7, 4],
      [9, 5],
      [11, 6],
      [13, 7],
      [15, 8],
      [17, 9],
      [19, 10],
      [23, 12],
      [31, 16],
      [47, 24],
      [63, 32],
      [95, 48],
      [127, 64],
    ],
    fix: "Record the position to remove while shifting higher document indices. Splice after the scan. If the deleted document was blank, there is no record to splice but later indices still move.",
    patch: `diff --git a/src/tools/FuseIndex.ts b/src/tools/FuseIndex.ts
--- a/src/tools/FuseIndex.ts
+++ b/src/tools/FuseIndex.ts
@@ -120,19 +120,13 @@ export default class FuseIndex<T = any> {
     // Find and remove the record at this doc-index, if one exists. Records are
     // typically sorted by .i but the algorithm doesn't depend on it — parsed
     // indexes via setIndexRecords may arrive in arbitrary order.
+    let removed = -1
     for (let i = 0, len = this.records.length; i < len; i += 1) {
-      if (this.records[i].i === idx) {
-        this.records.splice(i, 1)
-        break
-      }
-    }
-
-    // Decrement every record whose source-array index is now stale.
-    for (let i = 0, len = this.records.length; i < len; i += 1) {
-      if (this.records[i].i > idx) {
-        this.records[i].i -= 1
-      }
+      const record = this.records[i]
+      if (record.i === idx && removed === -1) removed = i
+      else if (record.i > idx) record.i -= 1
     }
+    if (removed !== -1) this.records.splice(removed, 1)
   }
   // Removes records for the docs at the specified source-array indices, then
   // shifts every surviving record's .i down by the count of removed indices
`,
  },
  {
    kind: "performance",
    name: "fuse.js",
    project: "Fuse.js",
    slug: "fuse-js-zero-norm-weight",
    file: "src/tools/fieldNorm.ts",
    line: 36,
    title: "Disabling field length weighting still counts every word",
    summary:
      "At a field weight of zero every positive token count produces the same factor, one. The indexer still checks every character for a word boundary and stores the result by token count.",
    workload:
      "Index `n` strings of `n` letters each with `fieldNormWeight` set to zero. Count characters inspected by the length normalizer and compare the complete serialized records.",
    calculation:
      "The normalizer reads `n²` characters. It treats an empty field as one token, so the base of its power is always positive. With a zero exponent the factor is independent of the text.",
    unit: "characters inspected",
    example: `import Fuse from "./package/src/core/index.ts";

export const run = (n: number) => {
  const titles = Array.from({ length: n }, () => "x".repeat(n));
  return new Fuse(titles, { fieldNormWeight: 0 }).getIndex().toJSON();
};`,
    controls: `export const controls = () => [0, 1, 2].map(fieldNormWeight => new Fuse(['red', 'red apple'], {fieldNormWeight, includeScore: true}).search('red'));`,
    probes: [["value.charCodeAt(i)", "tallyWork(value.charCodeAt(i))"]],
    action: "ScoreFieldLength",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Return the constant factor before counting words when weighting is off. Positive weights still distinguish long and short fields.",
    patch: `diff --git a/src/tools/fieldNorm.ts b/src/tools/fieldNorm.ts
--- a/src/tools/fieldNorm.ts
+++ b/src/tools/fieldNorm.ts
@@ -20,6 +20,7 @@ export default function norm(
\x20
   return {
     get(value: string): number {
+      if (weight === 0) return 1
       // Count words by tallying word-starts (transitions from separator/start
       // to non-separator). This avoids allocating a regex match array and
       // correctly handles leading and trailing separators, which the old
`,
  },
  {
    kind: "performance",
    name: "immer",
    project: "Immer",
    slug: "immer-splice-arguments",
    file: "src/plugins/arrayMethods.ts",
    line: 398,
    title: "Recording an insertion copies every splice argument after the first two",
    summary:
      "The array plugin already has the inserted values. To record their new positions, it slices the arguments after the start and delete count and walks the resulting temporary array once.",
    workload:
      "Insert `n` numbers into the middle of a draft with one splice. Count arguments copied for bookkeeping after the native operation. Compare the final array and both directions of its patch list.",
    calculation:
      "The two control arguments are skipped and all `n` values are copied. Passing a starting position to the recorder allows it to visit the same arguments in place.",
    unit: "copied arguments",
    example: `import { enableArrayMethods, enablePatches, produceWithPatches } from "./package/src/immer.ts";

enableArrayMethods();
enablePatches();

export const run = (n: number) => produceWithPatches([-1, -2], draft => {
  draft.splice(1, 0, ...Array.from({ length: n }, (_, index) => index));
});`,
    controls: `export const controls = () => produceWithPatches([2, 3], draft => { draft.push(4); draft.unshift(1); draft.splice(2, 1); });`,
    probes: [["args.slice(2)", "tallyItems(args.slice(2))"]],
    action: "RecordSpliceValues",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Start at argument two for splice and at zero for push and unshift. Subtract the starting offset when computing each destination key so the generated patches refer to the same positions.",
    patch: `diff --git a/src/plugins/arrayMethods.ts b/src/plugins/arrayMethods.ts
--- a/src/plugins/arrayMethods.ts
+++ b/src/plugins/arrayMethods.ts
@@ -222,10 +222,11 @@ export function enableArrayMethods() {
 \tfunction handleInsertedValues(
 \t\tstate: ProxyArrayState,
 \t\tstartIndex: number,
-		values: any[]
+		values: any[],
+		offset = 0
 \t) {
-		for (let i = 0; i < values.length; i++) {
-			const index = "" + (startIndex + i)
+		for (let i = offset; i < values.length; i++) {
+			const index = "" + (startIndex + i - offset)
 \t\t\tstate.assigned_!.set(index, true)
 \t\t\thandleCrossReference(state, index, values[i])
 \t\t}
@@ -395,7 +396,7 @@ export function enableArrayMethods() {
 \t\t\t\t\t\t// Handle cross-references for inserted values (args from index 2+)
 \t\t\t\t\t\tif (insertCount > 0) {
 \t\t\t\t\t\t\tconst startIndex = normalizeSliceIndex(args[0] ?? 0, lengthBefore)
-							handleInsertedValues(state, startIndex, args.slice(2))
+							handleInsertedValues(state, startIndex, args, 2)
 \t\t\t\t\t\t}
 \t\t\t\t\t\treturn res
 \t\t\t\t\t}
`,
  },
  {
    kind: "performance",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-sequence-boundary",
    file: "src/CollectionImpl.js",
    line: 618,
    title: "Looking up the exclusive end of a sequence runs a full search",
    summary:
      "Indexed lookup rejects positions greater than the known size. A position exactly equal to that size falls through to `find`, which visits every item without a match.",
    workload:
      "Insert a separator between `n` successive numbers. Request index `2n − 1`, the exact size of the result. Count comparisons of sequence keys with that index.",
    calculation:
      "The sequence contains `n` values and `n − 1` separators. Its final key is `2n − 2`. The existing bounds check can rule out the requested key immediately.",
    unit: "key comparisons",
    example: `import { Seq } from "./package/src/Immutable.js";

export const run = (n: number) => Seq(Array.from({ length: n }, (_, index) => index)).interpose(-1).get(2 * n - 1, -2);`,
    controls: `export const controls = () => [0, 1, 2, -1, 6].map(index => Seq([5, 6]).interpose(0).get(index, -1));`,
    probes: [
      [
        "this.find((_, key) => key === index, undefined, notSetValue)",
        "this.find((_, key) => tallyWork(key) === index, undefined, notSetValue)",
      ],
    ],
    action: "ReadPastSequence",
    setup: ["-1", "0"],
    step: ["2", "0"],
    original: "2 * n - 1",
    proposed: "0",
    minimum: 2,
    samples: [
      [7, 0],
      [9, 0],
      [11, 0],
      [13, 0],
      [15, 0],
      [17, 0],
      [19, 0],
      [23, 0],
      [31, 0],
      [47, 0],
      [63, 0],
      [95, 0],
      [127, 0],
    ],
    fix: "Include the exclusive end in the bounds check. Leave the search for sequences whose size is still unknown.",
    patch: `diff --git a/src/CollectionImpl.js b/src/CollectionImpl.js
--- a/src/CollectionImpl.js
+++ b/src/CollectionImpl.js
@@ -615,7 +615,7 @@ mixin(IndexedCollection, {
     index = wrapIndex(this, index);
     return index < 0 ||
       this.size === Infinity ||
-      (this.size !== undefined && index > this.size)
+      (this.size !== undefined && index >= this.size)
       ? notSetValue
       : this.find((_, key) => key === index, undefined, notSetValue);
   },
`,
  },
  {
    kind: "performance",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-skip-exhaustion",
    file: "src/Operations.js",
    line: 519,
    title: "A lazy slice keeps skipping after the source is exhausted",
    summary:
      "The iterator for a slice ignores the results it receives while skipping. If the source size is unknown, the requested offset can be much larger than the number of values left.",
    workload:
      "Filter a single-item sequence so its length is unknown. Skip `n` elements and ask the resulting iterator for its first value. Count calls to the source iterator.",
    calculation:
      "One call reads the item and the next signals completion. The current loop performs `n` skips plus a final read. Stopping at the completion signal needs only two calls.",
    unit: "iterator calls",
    example: `import { Seq } from "./package/src/Immutable.js";

export const run = (n: number) => Seq([7]).filter(() => true).skip(n).values().next();`,
    controls: `export const controls = () => [0, 1, 2].map(n => Array.from(Seq([5, 6, 7]).filter(() => true).skip(n)));`,
    probes: [
      ["while (skipped++ < resolvedBegin) {", "while (skipped++ < resolvedBegin) { tallyWork(0);"],
      [
        "const step = iterator.next();\n      if (useKeys",
        "const step = tallyWork(iterator.next());\n      if (useKeys",
      ],
    ],
    action: "SkipIteratorEntry",
    setup: ["1", "2"],
    step: ["1", "0"],
    original: "n + 1",
    proposed: "2",
    minimum: 2,
    samples: [
      [5, 2],
      [6, 2],
      [7, 2],
      [8, 2],
      [9, 2],
      [10, 2],
      [11, 2],
      [13, 2],
      [17, 2],
      [25, 2],
      [33, 2],
      [49, 2],
      [65, 2],
    ],
    fix: "Return the completion marker from the skip loop as soon as the source finishes. Short skips still yield the first remaining item.",
    patch: `diff --git a/src/Operations.js b/src/Operations.js
--- a/src/Operations.js
+++ b/src/Operations.js
@@ -516,7 +516,7 @@ export function sliceFactory(collection, begin, end, useKeys) {
     let iterations = 0;
     return new Iterator(() => {
       while (skipped++ < resolvedBegin) {
-        iterator.next();
+        if (iterator.next().done) return iteratorDone();
       }
       if (++iterations > sliceSize) {
         return iteratorDone();
`,
  },
  {
    kind: "performance",
    name: "immutable",
    project: "Immutable.js",
    slug: "immutable-stack-bounds",
    file: "src/Stack.js",
    line: 37,
    title: "A missing stack index walks every node",
    summary:
      "The stack stores its size, yet `get` follows the linked list until it reaches the end for an out-of-range index. A negative index below the lower bound has the same cost.",
    workload:
      "Request the element at index `n` from a stack of size `n`. Count the links followed in `get` and compare the supplied fallback.",
    calculation:
      "Every node has to advance the cursor once to exhaust the stack. The wrapped index and stored size already rule out a match.",
    unit: "links followed",
    example: `import { Stack } from "./package/src/Immutable.js";

export const run = (n: number) => Stack(Array.from({ length: n }, (_, index) => index)).get(n, -1);`,
    controls: `export const controls = () => [-5, -2, 0, 2, 3].map(index => Stack([1, 2, 3]).get(index, -1));`,
    probes: [["while (head && index--) {", "while (head && index--) { tallyWork(0);"]],
    action: "FollowStackLink",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Check the wrapped index before walking the linked list. Negative indexes that refer to an existing node still resolve relative to the end.",
    patch: `diff --git a/src/Stack.js b/src/Stack.js
--- a/src/Stack.js
+++ b/src/Stack.js
@@ -34,6 +34,7 @@ export class Stack extends IndexedCollection {
   get(index, notSetValue) {
     let head = this._head;
     index = wrapIndex(this, index);
+    if (index < 0 || index >= this.size) return notSetValue;
     while (head && index--) {
       head = head.next;
     }
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-dot-placeholder",
    file: "src/linearalgebra.js",
    line: 96,
    title: "jStat allocates an empty array for every scalar dot product",
    summary:
      "The matrix dot product computes one number per pair of rows. It writes a fresh array to each output slot and replaces it with the number without ever reading the array.",
    workload:
      "Take the rowwise dot product of two matrices with `n` rows and two columns. Count empty arrays stored in slots of the result.",
    calculation:
      "The outer loop installs a placeholder once per row. A single result array suffices because the running total lives in a local number. The count excludes that final result array.",
    unit: "discarded row arrays",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => {
  const rows = Array.from({ length: n }, (_, index) => [index, 2]);
  return jStat.dot(rows, rows);
};`,
    controls: `export const controls = () => [jStat.dot([2, 3], [4, 5]), jStat.dot([[1], [2]], [[3], [4]])];`,
    probes: [["res[row] = [];", "res[row] = tallyWork([]);"]],
    action: "WriteDotProduct",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Write the final sum directly to each slot. Preserve the scalar return for a single row.",
    patch: `diff --git a/src/linearalgebra.js b/src/linearalgebra.js
--- a/src/linearalgebra.js
+++ b/src/linearalgebra.js
@@ -93,7 +93,6 @@ jStat.extend({
     ncol = left[0].length,
     sum, col;
     for (; row < nrow; row++) {
-      res[row] = [];
       sum = 0;
       for (col = 0; col < ncol; col++)
       sum += left[row][col] * right[row][col];
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-poisson-buffer",
    file: "src/distribution.js",
    line: 1017,
    title: "jStat saves a probability table to return one sum",
    summary:
      "To compute a cumulative Poisson probability, jStat builds a list of every individual mass. It then walks that list backward and discards it.",
    workload:
      "Evaluate the cumulative probability through `n − 1` for a rate of five. Count probability values appended to temporary storage.",
    calculation:
      "Counts zero through `n − 1` contribute one mass each. Adding each mass as the loop counts down removes the temporary entries. The number of density evaluations stays the same.",
    unit: "stored probability values",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => jStat.poisson.cdf(n - 1, 5);`,
    controls: `export const controls = () => [-1, 0, 0.2, 2.5, 10].map(x => jStat.poisson.cdf(x, 1.5));`,
    probes: [
      ["sumarr.push(jStat.poisson.pdf(k, l))", "tallyWork(sumarr.push(jStat.poisson.pdf(k, l)))"],
    ],
    action: "AccumulatePoissonMass",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Start at the greatest integer at or below the cutoff. Accumulate in reverse order to preserve the rounding order used by `jStat.sum`. Negative cutoffs still give zero.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -1010,13 +1010,11 @@ jStat.extend(jStat.poisson, {
   },
\x20
   cdf: function cdf(x, l) {
-    var sumarr = [],
-    k = 0;
-    if (x < 0) return 0;
-    for (; k <= x; k++) {
-      sumarr.push(jStat.poisson.pdf(k, l));
+    var sum = 0;
+    for (var k = Math.floor(x); k >= 0; k--) {
+      sum += jStat.poisson.pdf(k, l);
     }
-    return jStat.sum(sumarr);
+    return sum;
   },
\x20
   mean : function(l) {
`,
  },
  {
    kind: "performance",
    name: "jstat",
    project: "jStat",
    slug: "jstat-zero-threshold",
    file: "src/distribution.js",
    line: 505,
    title: "jStat evaluates 400 beta terms at a zero threshold",
    summary:
      "The noncentral t distribution starts with the normal probability at the negated shift. At a threshold of zero this is already the answer. The convergence loop still evaluates two beta terms at least 200 times.",
    workload:
      "Request the probability at zero for `n` distributions with different degrees of freedom and a shift of one. Count calls to the beta cumulative probability function from the series.",
    calculation:
      "The beta argument is zero for every positive degree of freedom. Both terms vanish, but the minimum iteration count costs 400 calls per distribution. The normal probability is outside the count.",
    unit: "beta probability calls",
    example: `import jStat from "./package/dist/jstat.js";

export const run = (n: number) => Array.from({ length: n }, (_, index) => jStat.noncentralt.cdf(0, index + 2, 1));`,
    controls: `export const controls = () => [-1, 0, 1].map(x => jStat.noncentralt.cdf(x, 5, -0.5));`,
    probes: [
      ["jStat.beta.cdf(y, j + 0.5, dof / 2)", "tallyWork(jStat.beta.cdf(y, j + 0.5, dof / 2))"],
      ["jStat.beta.cdf(y, j+1, dof/2)", "tallyWork(jStat.beta.cdf(y, j+1, dof/2))"],
    ],
    action: "EvaluateZeroThreshold",
    setup: ["0", "0"],
    step: ["400", "0"],
    original: "400 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [1600, 0],
      [2000, 0],
      [2400, 0],
      [2800, 0],
      [3200, 0],
      [3600, 0],
      [4000, 0],
      [4800, 0],
      [6400, 0],
      [9600, 0],
      [12800, 0],
      [19200, 0],
      [25600, 0],
    ],
    fix: "Return the initial probability for a zero threshold and positive degrees of freedom. Keep the central distribution shortcut and the series for positive and negative thresholds.",
    patch: `diff --git a/src/distribution.js b/src/distribution.js
--- a/src/distribution.js
+++ b/src/distribution.js
@@ -494,6 +494,7 @@ jStat.extend(jStat.noncentralt, {
     }
\x20
     var prob = jStat.normal.cdf(-ncp, 0, 1);
+    if (x === 0 && dof > 0) return prob;
     var value = tol + 1;
     // use value at last two steps to determine convergence
     var lastvalue = value;
`,
  },
  {
    kind: "performance",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-concat-flatten",
    file: "lodash.js",
    line: 7018,
    title: "Concatenation flattens its arguments into a throwaway list",
    summary:
      "`concat` first copies its initial array. It flattens the remaining arguments into a separate list and appends that list to the copy. The flattener already accepts an output array.",
    workload:
      "Append a list of `n` integers to a single-element array. Count entries passed from the flattened temporary list into the final output.",
    calculation:
      "The temporary contains exactly `n` entries. Using the private output as the destination removes the transfer and leaves both input arrays intact.",
    unit: "transferred entries",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  const prefix = [-1];
  return [lodash.concat(prefix, values), prefix, values];
};`,
    controls: `export const controls = () => [lodash.concat(), lodash.concat(1, [2], [[3]], 4), lodash.concat([1], [2, 3], 'four')];`,
    probes: [["baseFlatten(args, 1)", "tallyItems(baseFlatten(args, 1))"]],
    action: "AppendConcatValue",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Pass the copied first argument to the existing flatten routine. It then appends the remaining values directly while preserving one-level flattening.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -7015,7 +7015,8 @@
       while (index--) {
         args[index - 1] = arguments[index];
       }
-      return arrayPush(isArray(array) ? copyArray(array) : [array], baseFlatten(args, 1));
+      var result = isArray(array) ? copyArray(array) : [array];
+      return baseFlatten(args, 1, undefined, false, result);
     }
\x20
     /**
`,
  },
  {
    kind: "performance",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-shared-pixels",
    file: "lodash.js",
    line: 2706,
    title: "Deep cloning shared pixel data copies the same buffer for every reference",
    summary:
      "`cloneDeep` initializes a typed array copy before checking its table of previously visited objects. Each repeated reference allocates a new buffer and then discards it in favor of the first copy.",
    workload:
      "Clone a list of `n` references to a single `n`-byte view. Count bytes copied by the buffer helper. Check that the copies still share one view independent of the original.",
    calculation:
      "The current code copies `n` bytes on each of `n` visits. Looking up the view first means only the first visit needs a buffer copy.",
    unit: "buffer bytes copied",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => {
  const pixels = new Uint8Array(n).fill(42);
  const copies: Uint8Array[] = lodash.cloneDeep(Array(n).fill(pixels));
  pixels[0] = 0;
  return [copies[0], copies.every(item => item === copies[0])];
};`,
    controls: `export const controls = () => { const a = { x: [1, 2] }; const repeated = lodash.cloneDeep([a, a]); return [repeated[0] === repeated[1], repeated[0] !== a, lodash.cloneDeep([new Uint8Array([1]), new Uint8Array([2])])]; };`,
    probes: [
      [
        "function cloneArrayBuffer(arrayBuffer) {",
        "function cloneArrayBuffer(arrayBuffer) { tallyWork(0, arrayBuffer.byteLength);",
      ],
    ],
    action: "CopyPixelBuffer",
    setup: ["0", "0"],
    step: ["n", "IF i = 1 THEN n ELSE 0"],
    original: "n * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [16, 4],
      [25, 5],
      [36, 6],
      [49, 7],
      [64, 8],
      [81, 9],
      [100, 10],
      [144, 12],
      [256, 16],
      [576, 24],
      [1024, 32],
      [2304, 48],
      [4096, 64],
    ],
    fix: "Check the existing clone table after the customizer and primitive checks, before allocating a destination. Register a new destination before visiting children to retain cycle handling.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -2679,6 +2679,10 @@
       if (!isObject(value)) {
         return value;
       }
+      var stacked = stack && stack.get(value);
+      if (stacked) {
+        return stacked;
+      }
       var isArr = isArray(value);
       if (isArr) {
         result = initCloneArray(value);
@@ -2708,10 +2712,7 @@
       }
       // Check for circular references and return its corresponding clone.
       stack || (stack = new Stack);
-      var stacked = stack.get(value);
-      if (stacked) {
-        return stacked;
-      }
+
       stack.set(value, result);
\x20
       if (isSet(value)) {
`,
  },
  {
    kind: "performance",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-single-sort-key",
    file: "lodash.js",
    line: 3786,
    title: "Sorting by one key creates a one-element criteria array for each item",
    summary:
      "`orderBy` supports several sort keys and always stores their values in a list. A single-key sort still creates one list per record, then reads only the first slot.",
    workload:
      "Sort `n` records by a single numeric rank, including ties. Count per-record criteria arrays and compare the final order.",
    calculation:
      "Each record needs one rank and its input position. Storing the rank directly removes `n` arrays while retaining the input index for stable ties.",
    unit: "criteria arrays",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => lodash.orderBy(Array.from({ length: n }, (_, id) => ({ id, rank: id % 3 })), ["rank"], ["desc"]);`,
    controls: `export const controls = () => [lodash.orderBy([2, 1, null, undefined, NaN]), lodash.orderBy([{ a: 1, b: 2 }, { a: 1, b: 1 }], ['a', 'b']), lodash.sortBy([2, -1, -2], Math.abs)];`,
    probes: [
      ["var criteria = arrayMap(iteratees,", "tallyWork(0, 1); var criteria = arrayMap(iteratees,"],
    ],
    action: "DecorateSortItem",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Use the existing ascending comparator on a scalar for single-key sorts. Multiply by the chosen direction and break ties by original index. Keep the multi-key path.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -3781,6 +3781,16 @@
\x20
       var index = -1;
       iteratees = arrayMap(iteratees, baseUnary(getIteratee()));
+      if (iteratees.length == 1) {
+        var getRank = iteratees[0],
+            direction = orders[0] == 'desc' ? -1 : 1;
+        var ranked = baseMap(collection, function(value) {
+          return { 'rank': getRank(value), 'index': ++index, 'value': value };
+        });
+        return baseSortBy(ranked, function(a, b) {
+          return direction * compareAscending(a.rank, b.rank) || a.index - b.index;
+        });
+      }
\x20
       var result = baseMap(collection, function(value, key, collection) {
         var criteria = arrayMap(iteratees, function(iteratee) {
`,
  },
  {
    kind: "performance",
    name: "lodash",
    project: "Lodash",
    slug: "lodash-unzip-results",
    file: "lodash.js",
    line: 8605,
    title: "Combining unzipped rows allocates a second outer list",
    summary:
      "`unzipWith` owns the array of groups returned by `unzip`. It maps that array into another list of equal length, leaving every consumed group reachable until the mapping pass finishes.",
    workload:
      "Combine two rows of `n` values with addition. Measure the number of extra result slots allocated by the final mapping pass.",
    calculation:
      "The first array already has one slot per group. Replacing its entries as the combiner returns eliminates the extra `n` slots.",
    unit: "extra result slots",
    example: `import lodash from "./package/lodash.js";

export const run = (n: number) => {
  const values = Array.from({ length: n }, (_, index) => index);
  return lodash.unzipWith([values, values], (a: number, b: number) => a + b);
};`,
    controls: `export const controls = () => [lodash.unzipWith([[1], [2, 3]], (...items: number[]) => items), lodash.unzipWith([]), lodash.unzipWith([[1, 2], [3, 4]])];`,
    probes: [
      [
        "return arrayMap(result, function(group) {",
        "tallyWork(0, result.length); return arrayMap(result, function(group) {",
      ],
    ],
    action: "CombineUnzippedGroup",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Replace each private group with its combined value. The combiner receives the group members as separate arguments, so it cannot retain the outer array.",
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -8602,9 +8602,10 @@
       if (iteratee == null) {
         return result;
       }
-      return arrayMap(result, function(group) {
-        return apply(iteratee, undefined, group);
-      });
+      for (var index = 0; index < result.length; index++) {
+        result[index] = apply(iteratee, undefined, result[index]);
+      }
+      return result;
     }
\x20
     /**
`,
  },
  {
    kind: "performance",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-split-cutoffs",
    file: "src/interval.js",
    line: 339,
    title: "Interval splitting checks every cut against the end twice",
    summary:
      "`splitAt` keeps only points contained in the interval, then compares every accepted point to the end again. The fallback for the last piece even compares the end to itself.",
    workload:
      "Divide a span of `n + 1` minutes at each internal minute. Count numeric upper-bound comparisons in the output loop and compare the exact start and end of every piece.",
    calculation:
      "All `n` cuts have already passed the exclusive upper bound in `contains`. The only additional point is the end itself. That makes all `n + 1` comparisons redundant.",
    unit: "extra upper-bound comparisons",
    example: `import { DateTime, Interval } from "./package/src/luxon.js";

export const run = (n: number) => {
  const start = DateTime.utc(2025, 1, 1);
  const span = Interval.after(start, { minutes: n + 1 });
  const cuts = Array.from({ length: n }, (_, i) => start.plus({ minutes: i + 1 }));
  return span.splitAt(...cuts).map(part => part.toISO());
};`,
    controls: `export const controls = () => Interval.after(DateTime.utc(2025, 1, 1), {days: 1}).splitAt(DateTime.utc(2024), DateTime.utc(2026)).map(part => part.toISO());`,
    probes: [["+added > +this.e", "tallyWork(+added > +this.e)"]],
    action: "AcceptSplitPoint",
    setup: ["1", "0"],
    step: ["1", "0"],
    original: "n + 1",
    proposed: "0",
    minimum: 2,
    samples: [
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [11, 0],
      [13, 0],
      [17, 0],
      [25, 0],
      [33, 0],
      [49, 0],
      [65, 0],
    ],
    fix: "Use the filtered point directly and fall back to the interval end after the last cut. The initial filter still rejects out-of-range dates.",
    patch: `diff --git a/src/interval.js b/src/interval.js
--- a/src/interval.js
+++ b/src/interval.js
@@ -335,8 +335,7 @@ export default class Interval {
       i = 0;
\x20
     while (s < this.e) {
-      const added = sorted[i] || this.e,
-        next = +added > +this.e ? this.e : added;
+      const next = sorted[i] || this.e;
       results.push(Interval.fromDateTimes(s, next));
       s = next;
       i += 1;
`,
  },
  {
    kind: "performance",
    name: "luxon",
    project: "Luxon",
    slug: "luxon-zero-unit-products",
    file: "src/duration.js",
    line: 806,
    title: "Unit conversion repeatedly multiplies remainders it has cleared",
    summary:
      "After converting an accumulated value, Luxon sets the remainder to zero. The next requested unit still multiplies that zero by a conversion factor, and the list of cleared units grows on every pass.",
    workload:
      "Split `n` whole-second durations into years through milliseconds with `shiftToAll`. Count multiplications that convert accumulated remainders. Compare every returned field.",
    calculation:
      "Across eight target units the loop visits zero through seven prior units, for 28 products per conversion. Whole seconds have no fractional carry, so none of those products contribute.",
    unit: "remainder products",
    example: `import { Duration } from "./package/src/luxon.js";

export const run = (n: number) => Array.from({ length: n }, (_, i) =>
  Duration.fromObject({ seconds: i + 1 }).shiftToAll().toObject()
);`,
    controls: `export const controls = () => [Duration.fromObject({hours: 1.5, seconds: -3}).shiftToAll().toObject(), Duration.fromObject({days: 1, minutes: 2}).shiftTo('hours','seconds').toObject()];`,
    probes: [
      ["this.matrix[ak][k] * accumulated[ak]", "tallyWork(this.matrix[ak][k] * accumulated[ak])"],
    ],
    action: "ShiftDurationUnits",
    setup: ["0", "0"],
    step: ["28", "0"],
    original: "28 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [112, 0],
      [140, 0],
      [168, 0],
      [196, 0],
      [224, 0],
      [252, 0],
      [280, 0],
      [336, 0],
      [448, 0],
      [672, 0],
      [896, 0],
      [1344, 0],
      [1792, 0],
    ],
    fix: "Skip matrix lookups and multiplication for cleared entries. Fractional carries and values that have yet to be converted still use the existing factors.",
    patch: `diff --git a/src/duration.js b/src/duration.js
--- a/src/duration.js
+++ b/src/duration.js
@@ -803,6 +803,7 @@ export default class Duration {
\x20
         // anything we haven't boiled down yet should get boiled to this unit
         for (const ak in accumulated) {
+          if (accumulated[ak] === 0) continue;
           own += this.matrix[ak][k] * accumulated[ak];
           accumulated[ak] = 0;
         }
`,
  },
  {
    kind: "performance",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-chirp-symmetry",
    file: "src/function/matrix/fft.js",
    line: 103,
    title: "An odd-length Fourier transform computes both halves of a symmetric chirp",
    summary:
      "The chirp calculation raises the same complex base to a power determined by the square of a signed index. Opposite indices produce equal powers, yet the loop evaluates both.",
    workload:
      "Transform a real signal of odd length `2n + 1`. Count complex powers used for the chirp and compare every real and imaginary output component.",
    calculation:
      "Indices run from `−2n` through `2n`. The zero term appears once, and the other `4n` positions come in pairs with identical squared indices.",
    unit: "complex powers",
    example: `import math from "./package/src/defaultInstance.js";

export const run = (n: number) => math.fft(Array.from({ length: 2 * n + 1 }, (_, i) => i % 5))
  .map((item: { re: number; im: number }) => [item.re, item.im]);`,
    controls: `export const controls = () => [math.fft([1]), math.fft([1, 2, 3]), math.fft([3, 1, 2, 0])].map(row => row.map(String));`,
    probes: [
      ["pow(w, divideScalar(pow(i, 2), 2))", "tallyWork(pow(w, divideScalar(pow(i, 2), 2)))"],
    ],
    action: "ComputeChirp",
    setup: ["1", "1"],
    step: ["4", "2"],
    original: "4 * n + 1",
    proposed: "2 * n + 1",
    minimum: 2,
    samples: [
      [17, 9],
      [21, 11],
      [25, 13],
      [29, 15],
      [33, 17],
      [37, 19],
      [41, 21],
      [49, 25],
      [65, 33],
      [97, 49],
      [129, 65],
      [193, 97],
      [257, 129],
    ],
    fix: "Compute one factor per nonnegative index. Place it at both symmetric positions. The subsequent products and divisions only read these factors.",
    patch: `diff --git a/src/function/matrix/fft.js b/src/function/matrix/fft.js
--- a/src/function/matrix/fft.js
+++ b/src/function/matrix/fft.js
@@ -98,9 +98,11 @@ export const createFft = /* #__PURE__ */ factory(name, dependencies, ({
   function _czt (arr) {
     const n = arr.length
     const w = exp(divideScalar(multiplyScalar(-1, multiplyScalar(I, tau)), n))
-    const chirp = []
-    for (let i = 1 - n; i < n; i++) {
-      chirp.push(pow(w, divideScalar(pow(i, 2), 2)))
+    const chirp = new Array(n + n - 1)
+    for (let i = 0; i < n; i++) {
+      const factor = pow(w, divideScalar(pow(i, 2), 2))
+      chirp[n - 1 - i] = factor
+      chirp[n - 1 + i] = factor
     }
     const N2 = pow(2, ceil(log2(n + n - 1)))
     const xp = [
`,
  },
  {
    kind: "performance",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-concat-prefixes",
    file: "src/function/matrix/concat.js",
    line: 118,
    title: "Joining vectors copied earlier elements at every step",
    summary:
      "`concat` clones each input and joins the copies in pairs. For vectors, every join copies all the elements from earlier arguments again.",
    workload:
      "Concatenate `n` single-element arrays. Count the result slots filled after cloning the inputs. Compare the final list and the source arrays.",
    calculation:
      "The pairwise joins fill arrays of lengths 2 through `n`, for a total of `n(n + 1)/2 − 1` slots. Appending each value once fills `n` slots in one result array.",
    unit: "concatenation slots",
    example: `import math from "./package/src/defaultInstance.js";

export const run = (n: number) => {
  const inputs = Array.from({ length: n }, (_, index) => [index]);
  return [math.concat(...inputs), inputs];
};`,
    controls: `export const controls = () => [math.concat([1, 2], [3, 4]), math.concat([[1]], [[2]], 1), math.concat([[1]], [[2]], 0), math.concat(math.matrix([1]), [2]).toArray()];`,
    probes: [
      ["a.concat(b)", "tallyItems(a.concat(b))", "src/utils/array.js"],
      ["joined.push(m[j])", "tallyWork(joined.push(m[j]))"],
    ],
    action: "JoinVectors",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN 0 ELSE i", "1"],
    original: "n + (n * (n - 1)) \\div 2 - 1",
    proposed: "n",
    minimum: 3,
    samples: [
      [9, 4],
      [14, 5],
      [20, 6],
      [27, 7],
      [35, 8],
      [44, 9],
      [54, 10],
      [77, 12],
      [135, 16],
      [299, 24],
      [527, 32],
      [1175, 48],
      [2079, 64],
    ],
    fix: "For dimension zero, append the cloned arrays to one result and preserve empty slots. This avoids passing every array as a separate argument to `concat`. Keep the original path for single inputs, custom arrays and inner dimensions. Return a matrix when any input is a matrix.",
    patch: `diff --git a/src/function/matrix/concat.js b/src/function/matrix/concat.js
--- a/src/function/matrix/concat.js
+++ b/src/function/matrix/concat.js
@@ -1,5 +1,5 @@
 import { isBigNumber, isMatrix, isNumber } from '../../utils/is.js'
-import { clone } from '../../utils/object.js'
+import { clone, hasOwnProperty } from '../../utils/object.js'
 import { arraySize, concat as _concat } from '../../utils/array.js'
 import { IndexError } from '../../error/IndexError.js'
 import { DimensionError } from '../../error/DimensionError.js'
@@ -113,6 +113,21 @@
         throw new SyntaxError('At least one matrix expected')
       }
\x20
+      if (dim === 0 && matrices.length > 1 &&
+          !hasOwnProperty(matrices[0], 'constructor') && !hasOwnProperty(matrices[0], 'concat') &&
+          matrices.every(m => Array.isArray(m) && Object.getPrototypeOf(m) === Array.prototype &&
+            !(Symbol.isConcatSpreadable in m))) {
+        const joined = []
+        for (const m of matrices) {
+          const length = m.length
+          for (let j = 0; j < length; j++) {
+            if (j in m) joined.push(m[j])
+            else joined.length++
+          }
+        }
+        return asMatrix ? matrix(joined) : joined
+      }
+
       let res = matrices.shift()
       while (matrices.length) {
         res = _concat(res, matrices.shift(), dim)
`,
  },
  {
    kind: "performance",
    name: "mathjs",
    project: "Math.js",
    slug: "mathjs-equal-pivot",
    file: "src/function/matrix/partitionSelect.js",
    line: 119,
    title: "Selecting the last of equal values eliminated one candidate per pass",
    summary:
      "`partitionSelect` groups values equal to the pivot with larger values. When all values tie and the requested position is last, each pass excludes only one value, whichever pivot it chooses.",
    workload:
      "Select position `n − 1` in an array of `n` sevens. Count comparator calls and check the selected value as well as the partitioned list.",
    calculation:
      "A pass over `i` equal values makes `i` comparisons and removes one candidate. The passes make `n(n + 1)/2 − 1` comparisons in total. Checking for identical values during partitioning lets the first pass finish the selection in `n` comparisons.",
    unit: "pivot comparisons",
    example: `import math from "./package/src/defaultInstance.js";

export const run = (n: number) => {
  const data = Array(n).fill(7);
  return [math.partitionSelect(data, n - 1), data];
};`,
    controls: `export const controls = () => [math.partitionSelect([4, 1, 7, 1, 3], 2), math.partitionSelect([3, 1, 6], 0, 'desc'), math.partitionSelect([5], 0)];`,
    probes: [["compare(arr[r], pivot)", "tallyWork(compare(arr[r], pivot))"]],
    action: "PartitionEqualValues",
    setup: ["0", "0"],
    step: ["IF i = 1 THEN 0 ELSE i", "1"],
    original: "n + (n * (n - 1)) \\div 2 - 1",
    proposed: "n",
    minimum: 3,
    samples: [
      [9, 4],
      [14, 5],
      [20, 6],
      [27, 7],
      [35, 8],
      [44, 9],
      [54, 10],
      [77, 12],
      [135, 16],
      [299, 24],
      [527, 32],
      [1175, 48],
      [2079, 64],
    ],
    fix: "Track whether every value in the current range matches the pivot under both the comparator and `Object.is`. If all match, return the value at the requested position. Otherwise continue Quickselect as before. Two values can each compare equal to the pivot under the default tolerance and still compare unequal to each other.",
    patch: `diff --git a/src/function/matrix/partitionSelect.js b/src/function/matrix/partitionSelect.js
--- a/src/function/matrix/partitionSelect.js
+++ b/src/function/matrix/partitionSelect.js
@@ -113,10 +113,12 @@
       let w = to
       const pivot = arr[Math.floor(Math.random() * (to - from + 1)) + from]
\x20
-      // stop if the reader and writer meets
+      // Approximate ties with the pivot need not be ties with each other.
+      let allIdentical = true
       while (r < w) {
-        // arr[r] >= pivot
-        if (compare(arr[r], pivot) >= 0) { // put the large values at the end
+        const order = compare(arr[r], pivot)
+        allIdentical = allIdentical && order === 0 && Object.is(arr[r], pivot)
+        if (order >= 0) { // put the large values at the end
           const tmp = arr[w]
           arr[w] = arr[r]
           arr[r] = tmp
@@ -126,8 +128,11 @@
         }
       }
\x20
-      // if we stepped up (r++) we need to step one down (arr[r] > pivot)
-      if (compare(arr[r], pivot) > 0) {
+      const order = compare(arr[r], pivot)
+      if (allIdentical && order === 0 && Object.is(arr[r], pivot)) {
+        return arr[k]
+      }
+      if (order > 0) {
         --r
       }
\x20
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-empty-product",
    file: "src/matrix.js",
    line: 886,
    title: "An empty matrix product reads every right-hand cell",
    summary:
      "A matrix with zero rows produces no output entries. The multiplication loop still copies the right operand one column at a time into a scratch buffer.",
    workload:
      "Multiply a zero-by-`n` matrix by an `n`-by-`n` identity matrix. Count reads used to populate that column buffer. Compare both dimensions of the result.",
    calculation:
      "Each of the `n` columns requires `n` reads before the empty row loop starts. The result shape follows directly from the dimensions.",
    unit: "right operand reads",
    example: `import Matrix from "./package/src/matrix.js";

export const run = (n: number) => {
  const product = new Matrix(0, n).mmul(Matrix.eye(n));
  return [product.rows, product.columns];
};`,
    controls: `export const controls = () => [Matrix.eye(2).mmul(Matrix.ones(2, 3)).to2DArray(), new Matrix(2, 0).mmul(new Matrix(0, 3)).to2DArray()];`,
    probes: [["Bcolj[k] = other.get(k, j);", "Bcolj[k] = tallyWork(other.get(k, j));"]],
    action: "ReadRightColumn",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Return the allocated result when it has no rows or no columns. Other inputs still use the column buffer.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -880,6 +880,7 @@ export class AbstractMatrix {
\x20
     let result = new Matrix(m, p);
\x20
+    if (m === 0 || p === 0) return result;
     let Bcolj = new Float64Array(n);
     for (let j = 0; j < p; j++) {
       for (let k = 0; k < n; k++) {
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-kronecker-block",
    file: "src/matrix.js",
    line: 1323,
    title: "The Kronecker product reads one scalar for every cell of a block",
    summary:
      "Each left-hand entry scales a whole copy of the right matrix. The inner loop calls the left matrix getter for every output cell, even though the left indices never change in that block.",
    workload:
      "Multiply a two-by-two matrix by an `n`-by-`n` matrix with `kroneckerProduct`. Count left operand reads inside the nested loops.",
    calculation:
      "The four blocks need four distinct scalars. Repeated lookup takes `4n²` reads, while one lookup per nonempty block needs four.",
    unit: "left operand reads",
    example: `import Matrix from "./package/src/matrix.js";

export const run = (n: number) => new Matrix([[2, 1], [3, -1]]).kroneckerProduct(Matrix.eye(n)).to2DArray();`,
    controls: `export const controls = () => [Matrix.eye(2).kroneckerProduct([[2, 5]]).to2DArray(), Matrix.eye(2).kroneckerProduct(new Matrix(0, 3)).to2DArray()];`,
    probes: [
      ["this.get(i, j) * other.get(k, l)", "tallyWork(this.get(i, j)) * other.get(k, l)"],
      ["const scale = this.get(i, j);", "const scale = tallyWork(this.get(i, j));"],
    ],
    action: "WriteProductBlock",
    setup: ["0", "4"],
    step: ["4 * n", "0"],
    original: "4 * n * n",
    proposed: "4",
    minimum: 2,
    samples: [
      [64, 4],
      [100, 4],
      [144, 4],
      [196, 4],
      [256, 4],
      [324, 4],
      [400, 4],
      [576, 4],
      [1024, 4],
      [2304, 4],
      [4096, 4],
      [9216, 4],
      [16384, 4],
    ],
    fix: "Read the scale once at the start of each block. Skip empty blocks and keep the existing output order.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -1316,11 +1316,13 @@ export class AbstractMatrix {
     let q = other.columns;
\x20
     let result = new Matrix(m * p, n * q);
+    if (!p || !q) return result;
     for (let i = 0; i < m; i++) {
       for (let j = 0; j < n; j++) {
+        const scale = this.get(i, j);
         for (let k = 0; k < p; k++) {
           for (let l = 0; l < q; l++) {
-            result.set(p * i + k, q * j + l, this.get(i, j) * other.get(k, l));
+            result.set(p * i + k, q * j + l, scale * other.get(k, l));
           }
         }
       }
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-max-norm-copy",
    file: "src/matrix.js",
    line: 842,
    title: "The maximum norm copies a matrix to return one number",
    summary:
      "`norm('max')` creates a dense copy, replaces every entry with its absolute value and scans the copy for a maximum. A scalar accumulator can retain that maximum.",
    workload:
      "Take the maximum norm of a square matrix of order `n` with negative diagonal entries. Count temporary matrix cells allocated by the absolute-value helper.",
    calculation:
      "The copy holds `n²` cells. Tracking the largest magnitude while walking the original matrix needs no second matrix.",
    unit: "temporary matrix cells",
    example: `import Matrix from "./package/src/matrix.js";

export const run = (n: number) => Matrix.eye(n).mul(-3).norm('max');`,
    controls: `export const controls = () => [Matrix.zeros(0, 0).norm('max'), Matrix.rowVector([-7, 2]).norm('max'), Matrix.rowVector([1, NaN]).norm('max')];`,
    probes: [["Matrix.abs(this)", "tallyWork(Matrix.abs(this), this.size)"]],
    action: "ScanMagnitudes",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Scan the input once and take absolute values as needed. Preserve the empty result and the original comparison order for `NaN` entries.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -838,8 +838,17 @@ export class AbstractMatrix {
\x20
   norm(type = 'frobenius') {
     switch (type) {
-      case 'max':
-        return Matrix.abs(this).max();
+      case 'max': {
+        if (this.isEmpty()) return NaN;
+        let max = Math.abs(this.get(0, 0));
+        for (let row = 0; row < this.rows; row++) {
+          for (let col = 0; col < this.columns; col++) {
+            const value = Math.abs(this.get(row, col));
+            if (value > max) max = value;
+          }
+        }
+        return max;
+      }
       case 'frobenius':
         return Math.sqrt(this.dot(this));
       default:
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-strassen-clone",
    file: "src/matrix.js",
    line: 1127,
    title: "Strassen multiplication clones its read-only left operand",
    summary:
      "The multiplication method clones the left matrix before deciding whether to pad or subdivide it. The small-matrix branch immediately passes the copy into ordinary multiplication.",
    workload:
      "Multiply two square matrices of order `n` below the recursion threshold. Count entries cloned at the entry point and compare the product and both inputs after the call.",
    calculation:
      "The initial clone contains all `n²` entries. Padding allocates a separate matrix when needed, and the base multiplication writes into a new result.",
    unit: "cloned entries",
    example: `import Matrix from "./package/src/matrix.js";

export const run = (n: number) => {
  const left = Matrix.eye(n);
  const right = Matrix.ones(n, n);
  const result = left.mmulStrassen(right);
  return [result.to2DArray(), left.to2DArray(), right.to2DArray()];
};`,
    controls: `export const controls = () => new Matrix([[2, 4], [7, 1]]).mmulStrassen([[2, 1], [1, 1]]).to2DArray();`,
    probes: [["let x = this.clone();", "let x = tallyWork(this.clone(), this.size);"]],
    action: "PrepareLeftMatrix",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Reuse the left input. Reassign the local reference when padding returns a new matrix. The recursion already creates separate blocks and intermediate results.",
    patch: `diff --git a/src/matrix.js b/src/matrix.js
--- a/src/matrix.js
+++ b/src/matrix.js
@@ -1124,7 +1124,7 @@ export class AbstractMatrix {
\x20
   mmulStrassen(y) {
     y = Matrix.checkMatrix(y);
-    let x = this.clone();
+    let x = this;
     let r1 = x.rows;
     let c1 = x.columns;
     let r2 = y.rows;
`,
  },
  {
    kind: "performance",
    name: "ml-matrix",
    project: "ml-matrix",
    slug: "ml-matrix-upper-zeroes",
    file: "src/dc/cholesky.js",
    line: 34,
    title: "Cholesky factorization clears an untouched triangle",
    summary:
      "The lower factor starts as a matrix of zero-filled typed arrays. After computing each row, the constructor writes zeros into the unused upper triangle again.",
    workload:
      "Factor the identity matrix of order `n`. Count explicit zero assignments above the diagonal and compare every entry of the returned factor.",
    calculation:
      "The row with `i − 1` cells to its right adds that many writes. Summed over the rows, this clears `n(n − 1)/2` cells whose initial values are still intact.",
    unit: "extra zero writes",
    example: `import { Matrix, CholeskyDecomposition } from "./package/src/index.js";

export const run = (n: number) => new CholeskyDecomposition(Matrix.eye(n)).lowerTriangularMatrix.to2DArray();`,
    controls: `export const controls = () => [new CholeskyDecomposition([[4, 2], [2, 5]]).lowerTriangularMatrix.to2DArray(), new CholeskyDecomposition([[1, 2], [2, 1]]).isPositiveDefinite()];`,
    probes: [["l.set(j, k, 0)", "tallyWork(l.set(j, k, 0))"]],
    action: "ClearUpperTriangle",
    setup: ["0", "0"],
    step: ["i - 1", "0"],
    original: "(n * (n - 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [6, 0],
      [10, 0],
      [15, 0],
      [21, 0],
      [28, 0],
      [36, 0],
      [45, 0],
      [66, 0],
      [120, 0],
      [276, 0],
      [496, 0],
      [1128, 0],
      [2016, 0],
    ],
    fix: "Remove the clearing loop. The constructor allocates fresh rows with `Float64Array`, and the factorization only writes on and below the diagonal.",
    patch: `diff --git a/src/dc/cholesky.js b/src/dc/cholesky.js
--- a/src/dc/cholesky.js
+++ b/src/dc/cholesky.js
@@ -30,9 +30,7 @@ export default class CholeskyDecomposition {
\x20
       positiveDefinite &&= d > 0;
       l.set(j, j, Math.sqrt(Math.max(d, 0)));
-      for (k = j + 1; k < dimension; k++) {
-        l.set(j, k, 0);
-      }
+
     }
\x20
     this.L = l;
`,
  },
  {
    kind: "performance",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-repeated-term",
    file: "inverted-index.js",
    line: 144,
    title: "A repeated search term intersects its own posting list",
    summary:
      "The inverted index retrieves one sorted document list per term. Repeating a word makes the query merge a list with itself, including a fresh result array for each repetition.",
    workload:
      "Index `n` documents with a shared term. Query for that term `n + 1` times. Count the document identifiers returned by intermediate intersections. Compare the final document list.",
    calculation:
      "Each of the `n` intersections emits all `n` identifiers. When the current result and the next posting list are the same array, their intersection is already available.",
    unit: "intermediate document identifiers",
    example: `import InvertedIndex from "./package/inverted-index.js";

export const run = (n: number) => {
  const index = new InvertedIndex();
  for (let i = 0; i < n; i++) index.add(["shared", String(i)]);
  return index.get(Array(n + 1).fill("shared"));
};`,
    controls: `export const controls = () => (() => { const index = new InvertedIndex(); index.add(["a", "b"]); index.add(["a"]); return [index.get(["a", "b"]), index.get(["a", "x"])]; })();`,
    probes: [
      [
        "helpers.intersectionUniqueArrays(results, c)",
        "tallyItems(helpers.intersectionUniqueArrays(results, c))",
      ],
    ],
    action: "IntersectPostings",
    setup: ["0", "0"],
    step: ["n", "0"],
    original: "n * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [16, 0],
      [25, 0],
      [36, 0],
      [49, 0],
      [64, 0],
      [81, 0],
      [100, 0],
      [144, 0],
      [256, 0],
      [576, 0],
      [1024, 0],
      [2304, 0],
      [4096, 0],
    ],
    fix: "Skip the merge when the references match. Distinct posting lists still use the ordered intersection algorithm.",
    patch: `diff --git a/inverted-index.js b/inverted-index.js
--- a/inverted-index.js
+++ b/inverted-index.js
@@ -141,7 +141,7 @@ InvertedIndex.prototype.get = function(query) {
       if (typeof c === 'undefined' || c.length === 0)
         return [];
\x20
-      results = helpers.intersectionUniqueArrays(results, c);
+      if (results !== c) results = helpers.intersectionUniqueArrays(results, c);
     }
   }
\x20
`,
  },
  {
    kind: "performance",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-symmetric-difference",
    file: "set.js",
    line: 259,
    title: "An in-place set difference stores every shared value",
    summary:
      "The symmetric difference helper collects common elements before deleting them. The second set already provides each element once, so it can drive both additions and deletions.",
    workload:
      "Take the symmetric difference of two distinct sets containing the same `n` numbers. Count the shared entries written to the deletion list and compare the resulting order.",
    calculation:
      "All `n` entries go through the temporary list. Toggling membership while traversing the second set requires no stored deletions.",
    unit: "queued deletions",
    example: `import { disjunct } from "./package/set.js";

export const run = (n: number) => {
  const left = new Set(Array.from({ length: n }, (_, index) => index));
  disjunct(left, new Set(left));
  return Array.from(left);
};`,
    controls: `export const controls = () => (() => { const a = new Set([1, 2, 3]); disjunct(a, new Set([2, 4, 5])); const values = Array.from(a); disjunct(a, a); return [values, a.size]; })();`,
    probes: [["toRemove.push(step.value)", "tallyWork(toRemove.push(step.value))"]],
    action: "ToggleMembership",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Toggle each value from the second set once. Surviving original values keep their order and new ones follow the second set's order. Clear the set directly if both arguments alias it.",
    patch: `diff --git a/set.js b/set.js
--- a/set.js
+++ b/set.js
@@ -249,26 +249,17 @@ exports.intersect = function(A, B) {
  * @param  {Set} B - Second set.
  */
 exports.disjunct = function(A, B) {
-  var iterator = A.values(),
-      step;
-
-  var toRemove = [];
-
-  while ((step = iterator.next(), !step.done)) {
-    if (B.has(step.value))
-      toRemove.push(step.value);
+  if (A === B) {
+    A.clear();
+    return;
   }
\x20
-  iterator = B.values();
-
+  var iterator = B.values(), step;
   while ((step = iterator.next(), !step.done)) {
-    if (!A.has(step.value))
+    if (!A.delete(step.value))
       A.add(step.value);
   }
\x20
-  for (var i = 0, l = toRemove.length; i < l; i++)
-    A.delete(toRemove[i]);
-
   return;
 };
\x20
`,
  },
  {
    kind: "performance",
    name: "mnemonist",
    project: "Mnemonist",
    slug: "mnemonist-union-ranks",
    file: "static-disjoint-set.js",
    line: 87,
    title: "A union by rank compares the ranks of two leaves",
    summary:
      "The disjoint set finds both roots, then chooses which tree to attach using the original arguments. Repeatedly joining a singleton to the same leaf puts a new root above the growing tree.",
    workload:
      "Join zero and one. Add `n` fresh singletons, each time using one as the second argument. Test connectivity between zero and one. Count upward parent steps in root searches.",
    calculation:
      "Searching from one during the joins takes one step, then two for each later join. The final check takes `n + 2` more steps. Using the root ranks keeps zero at the top and one a single step below it.",
    unit: "upward parent steps",
    example: `import DisjointSet from "./package/static-disjoint-set.js";

export const run = (n: number) => {
  const groups = new DisjointSet(n + 2);
  groups.union(0, 1);
  for (let i = 2; i < n + 2; i++) groups.union(i, 1);
  return [groups.connected(0, 1), groups.dimension];
};`,
    controls: `export const controls = () => (() => { const s = new DisjointSet(6); s.union(0, 2).union(3, 4).union(2, 4); return [s.compile(), s.dimension]; })();`,
    probes: [["    y = c;", "    y = tallyWork(c);"]],
    action: "MergeComponents",
    setup: ["1", "1"],
    step: ["3", "1"],
    original: "3 * n + 1",
    proposed: "n + 1",
    minimum: 2,
    samples: [
      [13, 5],
      [16, 6],
      [19, 7],
      [22, 8],
      [25, 9],
      [28, 10],
      [31, 11],
      [37, 13],
      [49, 17],
      [73, 25],
      [97, 33],
      [145, 49],
      [193, 65],
    ],
    fix: "Compare the ranks of the representatives returned by `find`. Keep path compression and the existing tie rule. The partition stays the same, though the internal representative may differ.",
    patch: `diff --git a/static-disjoint-set.js b/static-disjoint-set.js
--- a/static-disjoint-set.js
+++ b/static-disjoint-set.js
@@ -84,8 +84,8 @@ StaticDisjointSet.prototype.union = function(x, y) {
   this.dimension--;
\x20
   // x and y are not in the same set, we merge them
-  var xRank = this.ranks[x],
-      yRank = this.ranks[y];
+  var xRank = this.ranks[xRoot],
+      yRank = this.ranks[yRoot];
\x20
   if (xRank < yRank) {
     this.parents[xRoot] = yRoot;
`,
  },
  {
    kind: "performance",
    name: "radash",
    project: "Radash",
    slug: "radash-series-construction",
    file: "src/series.ts",
    line: 14,
    title: "Building a series copies both indexes at every step",
    summary:
      "Each new member of a series triggers two object spreads. They copy all earlier keys and all earlier positions before storing the new pair.",
    workload:
      "Build a series of `n` distinct integers. Count entries copied by the index spreads. Exercise the resulting order with endpoint, successor and comparison calls.",
    calculation:
      "At position `i` each index has `i − 1` entries. Copying both on every step moves `n(n − 1)` entries in total. The records belong to this constructor and can grow in place.",
    unit: "copied index entries",
    example: `import { series } from "./package/src/series.ts";

export const run = (n: number) => {
  const order = series(Array.from({ length: n }, (_, index) => index));
  return [order.first(), order.last(), order.next(n - 1), order.max(0, n - 1)];
};`,
    controls: `export const controls = () => { const values = ['a', 'b', 'a']; const s = series(values); values[0] = 'x'; return [s.first(), s.last(), s.previous('a'), s.next('b'), s.spin('a', -1)]; };`,
    probes: [
      [
        "...acc.indexesByKey",
        "...tallyWork(acc.indexesByKey, Reflect.ownKeys(acc.indexesByKey).length)",
      ],
      [
        "...acc.itemsByIndex",
        "...tallyWork(acc.itemsByIndex, Reflect.ownKeys(acc.itemsByIndex).length)",
      ],
    ],
    action: "IndexSeriesMember",
    setup: ["0", "0"],
    step: ["2 * (i - 1)", "0"],
    original: "n * (n - 1)",
    proposed: "0",
    minimum: 2,
    samples: [
      [12, 0],
      [20, 0],
      [30, 0],
      [42, 0],
      [56, 0],
      [72, 0],
      [90, 0],
      [132, 0],
      [240, 0],
      [552, 0],
      [992, 0],
      [2256, 0],
      [4032, 0],
    ],
    fix: "Fill both records during one traversal. Use a separate index for positions so later changes to the caller's list still leave the series members intact.",
    patch: `diff --git a/src/series.ts b/src/series.ts
--- a/src/series.ts
+++ b/src/series.ts
@@ -8,22 +8,12 @@ export const series = <T>(
   items: T[],
   toKey: (item: T) => string | symbol = item => \`\${item}\`
 ) => {
-  const { indexesByKey, itemsByIndex } = items.reduce(
-    (acc, item, idx) => ({
-      indexesByKey: {
-        ...acc.indexesByKey,
-        [toKey(item)]: idx
-      },
-      itemsByIndex: {
-        ...acc.itemsByIndex,
-        [idx]: item
-      }
-    }),
-    {
-      indexesByKey: {} as Record<string | symbol, number>,
-      itemsByIndex: {} as Record<number, T>
-    }
-  )
+  const indexesByKey: Record<string | symbol, number> = Object.create(null)
+  const itemsByIndex: Record<number, T> = {}
+  items.forEach((item, idx) => {
+    indexesByKey[toKey(item)] = idx
+    itemsByIndex[idx] = item
+  })
   /**
    * Given two values in the series, returns the
    * value that occurs earlier in the series
`,
  },
  {
    kind: "performance",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-clone-identity",
    file: "source/internal/_clone.js",
    line: 104,
    title: "Ramda made n(n + 1)/2 identity comparisons to clone a chain of n records",
    summary:
      "Ramda groups records by the types of their values in enumeration order. Every record in this chain has one `next` property pointing to an object, so they all share a bucket. Each lookup scans that bucket for a matching object identity.",
    workload:
      "Create a chain of `n` distinct records. Point the last record's `next` property back to that record. Count explicit identity comparisons in the lookup loops, including the lookup that closes the cycle.",
    calculation:
      "The first `n` lookups compare each new record with all earlier records, for `n(n − 1)/2` comparisons. The last lookup adds `n` comparisons, bringing the total to `n(n + 1)/2`. The count excludes operations inside the proposed `WeakMap`.",
    unit: "explicit identity comparisons",
    example: `import clone from "./package/source/clone.js";

export const run = (n: number) => {
  interface Link { next: Link }
  const last = {} as Link;
  last.next = last;
  let head = last;
  for (let index = 1; index < n; index++) head = { next: head };
  return clone(head);
};`,
    controls: `export const controls = () => { const shared = { x: 1 }; const pair = clone([shared, shared]); return [pair[0] === pair[1], pair[0] === shared, clone([null, 1, ''])]; };`,
    probes: [["element[0] === key", "tallyWork(element[0] === key)"]],
    action: "FindClonedNode",
    setup: ["0", "0"],
    step: ["i", "0"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [10, 0],
      [15, 0],
      [21, 0],
      [28, 0],
      [36, 0],
      [45, 0],
      [55, 0],
      [78, 0],
      [136, 0],
      [300, 0],
      [528, 0],
      [1176, 0],
      [2080, 0],
    ],
    fix: "Use a `WeakMap` to associate objects with their copies. This removes the JavaScript scans while preserving cycles and shared children. Keep the original table for runtimes without `WeakMap`.",
    patch: `diff --git a/source/internal/_clone.js b/source/internal/_clone.js
--- a/source/internal/_clone.js
+++ b/source/internal/_clone.js
@@ -12,7 +12,7 @@ import type from '../type.js';
  */
 export default function _clone(value, deep, map) {
\x20
-  map || (map = new _ObjectMap());
+  map || (map = typeof WeakMap === 'function' ? new WeakMap() : new _ObjectMap());
\x20
   // this avoids the slower switch with a quick if decision removing some milliseconds in each run.
   if (_isPrimitive(value)) {
`,
  },
  {
    kind: "performance",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-nested-flatten",
    file: "source/internal/_makeFlat.js",
    line: 19,
    title: "Flattening a nested list rewrites each value at every level",
    summary:
      "Every recursive call to `flatten` returns a new list. Its parent copies the entire list, including the values that already traveled through several deeper levels.",
    workload:
      "Build a list of `n` nested pairs, each containing an integer and the remaining list. Count writes to result arrays and compare the flattened sequences.",
    calculation:
      "The innermost nonempty level writes one number. Its parent writes two and the outer level writes `n`. One shared output needs one write per number.",
    unit: "result entries written",
    example: `import flatten from "./package/source/flatten.js";

export const run = (n: number) => {
  let nested: unknown[] = [];
  for (let index = n; index > 0; index--) nested = [index, nested];
  return flatten(nested);
};`,
    controls: `export const controls = () => [flatten([]), flatten([[1], 2, [3, [4]]]), flatten(['abc', new Uint8Array([2, 3])])];`,
    probes: [["result[result.length] =", "tallyWork(0, 1); result[result.length] ="]],
    action: "EmitFlatItem",
    setup: ["0", "0"],
    step: ["i", "1"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Pass a single destination through the recursive walk. Keep the one-level path for callers that only want to concatenate immediate children.",
    patch: `diff --git a/source/internal/_makeFlat.js b/source/internal/_makeFlat.js
--- a/source/internal/_makeFlat.js
+++ b/source/internal/_makeFlat.js
@@ -8,15 +8,19 @@ import _isArrayLike from './_isArrayLike.js';
  * @private
  */
 export default function _makeFlat(recursive) {
-  return function flatt(list) {
+  function append(list, result) {
     var value, jlen, j;
-    var result = [];
     var idx = 0;
     var ilen = list.length;
\x20
     while (idx < ilen) {
       if (_isArrayLike(list[idx])) {
-        value = recursive ? flatt(list[idx]) : list[idx];
+        if (recursive) {
+          append(list[idx], result);
+          idx += 1;
+          continue;
+        }
+        value = list[idx];
         j = 0;
         jlen = value.length;
         while (j < jlen) {
@@ -28,6 +32,10 @@ export default function _makeFlat(recursive) {
       }
       idx += 1;
     }
+  }
+  return function flatt(list) {
+    var result = [];
+    append(list, result);
     return result;
   };
 }
`,
  },
  {
    kind: "performance",
    name: "ramda",
    project: "Ramda",
    slug: "ramda-separator-lookahead",
    file: "source/splitWhenever.js",
    line: 24,
    title: "Splitting a list tests almost every separator twice",
    summary:
      "`splitWhenever` looks ahead to close the current group and then tests the same value again on the next iteration.",
    workload:
      "Split an ascending list of `n` numbers at multiples of three. Count predicate calls and compare the resulting groups.",
    calculation:
      "One check runs at every position and another runs at every position except the last. The separator itself can close a pending group in a single pass.",
    unit: "predicate calls",
    example: `import splitWhenever from "./package/source/splitWhenever.js";

export const run = (n: number) => splitWhenever((value: number) => Number(value) % 3 === 0, Array.from({ length: n }, (_, index) => index));`,
    controls: `export const controls = () => [[], [0, 0], [0, 1, 2, 0, 0, 3], [1, 2]].map(values => splitWhenever((value: number) => value === 0, values));`,
    probes: [["Number(value)", "tallyWork(Number(value))", "workload.ts"]],
    action: "TestSeparator",
    setup: ["0", "0"],
    step: ["IF i < n THEN 2 ELSE 1", "1"],
    original: "2 * n - 1",
    proposed: "n",
    minimum: 2,
    samples: [
      [7, 4],
      [9, 5],
      [11, 6],
      [13, 7],
      [15, 8],
      [17, 9],
      [19, 10],
      [23, 12],
      [31, 16],
      [47, 24],
      [63, 32],
      [95, 48],
      [127, 64],
    ],
    fix: "Emit nonempty groups when a separator arrives, then flush any final group. With a pure predicate, leading, trailing and consecutive separators still produce no empty groups.",
    patch: `diff --git a/source/splitWhenever.js b/source/splitWhenever.js
--- a/source/splitWhenever.js
+++ b/source/splitWhenever.js
@@ -20,12 +20,12 @@ var splitWhenever = _curryN(2, [], function splitWhenever(pred, list) {
   for (var i = 0;i < list.length;i = i + 1) {
     if (!pred(list[i])) {
       curr.push(list[i]);
-    }
-    if ((i < list.length - 1 && pred(list[i + 1]) || i === list.length - 1) && curr.length > 0) {
+    } else if (curr.length) {
       acc.push(curr);
       curr = [];
     }
   }
+  if (curr.length) { acc.push(curr); }
   return acc;
 });
 export default splitWhenever;
`,
  },
  {
    kind: "performance",
    name: "rxjs",
    project: "RxJS",
    slug: "rxjs-timed-snapshot",
    file: "src/internal/operators/bufferTime.ts",
    line: 138,
    title: "Time-only buffering takes a snapshot on every arrival",
    summary:
      "The operator snapshots its list of buffers to handle callbacks that can close a full buffer while it is iterating. With no size limit, an arrival only appends values. Time alone controls the closing callback.",
    workload:
      "Send `n` values before advancing a virtual clock and then complete. Count buffer-record references copied by the snapshot and check the emitted batches.",
    calculation:
      "One buffer is open throughout this stream, so each value triggers a one-entry copy. With no size-based emission the current records can be read directly.",
    unit: "buffer references copied",
    example: `import { Subject } from "./package/src/internal/Subject.ts";
import { bufferTime } from "./package/src/internal/operators/bufferTime.ts";
import { VirtualTimeScheduler } from "./package/src/internal/scheduler/VirtualTimeScheduler.ts";

export const run = (n: number) => {
  const source = new Subject<number>();
  const clock = new VirtualTimeScheduler();
  const groups: number[][] = [];
  source.pipe(bufferTime(10, clock)).subscribe(group => groups.push(group));
  for (let i = 0; i < n; i++) source.next(i);
  source.complete();
  return groups;
};`,
    controls: `export const controls = () => { const source = new Subject<number>(); const groups: number[][] = []; source.pipe(bufferTime(10, null, 2, new VirtualTimeScheduler())).subscribe(x => groups.push(x)); source.next(1); source.next(2); source.next(3); source.complete(); return groups; };`,
    probes: [["bufferRecords!.slice()", "tallyItems(bufferRecords!.slice())"]],
    action: "AppendTimedValue",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Read the live records only when reaching a maximum size cannot trigger a synchronous emission. Retain the snapshot for finite buffer limits.",
    patch: `diff --git a/src/internal/operators/bufferTime.ts b/src/internal/operators/bufferTime.ts
--- a/src/internal/operators/bufferTime.ts
+++ b/src/internal/operators/bufferTime.ts
@@ -135,7 +135,7 @@ export function bufferTime<T>(bufferTimeSpan: number, ...otherArgs: any[]): Oper
         // don't mutate the array. It's hard, but not impossible to
         // set up a buffer time that could mutate the array and
         // cause issues here.
-        const recordsCopy = bufferRecords!.slice();
+        const recordsCopy = maxBufferSize === Infinity ? bufferRecords! : bufferRecords!.slice();
         for (const record of recordsCopy) {
           // Loop over all buffers and
           const { buffer } = record;
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-one-cluster",
    file: "src/ckmeans.js",
    line: 248,
    title: "A single cluster still needs two tables in ckmeans",
    summary:
      "With one requested group, the only answer is the sorted input in a single array. The clustering code allocates a cost table and a table of split positions to find it.",
    workload:
      "Group `n` distinct values into one cluster. Count cells allocated by the two matrix constructors, excluding the sorted output.",
    calculation:
      "Each matrix has one row and `n` columns. No split can occur in the one-cluster case, so neither row contributes to a decision.",
    unit: "matrix cells",
    example: `import ckmeans from "./package/src/ckmeans.js";

export const run = (n: number) => ckmeans(Array.from({ length: n }, (_, index) => index).reverse(), 1);`,
    controls: `export const controls = () => [ckmeans([1, 1], 1), ckmeans([5, 2, 1, 4], 2), ckmeans([3], 1)];`,
    probes: [
      [
        "makeMatrix(nClusters, sorted.length)",
        "tallyWork(makeMatrix(nClusters, sorted.length), nClusters * sorted.length)",
      ],
    ],
    action: "FillClusterTable",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Return the sorted copy after checking the requested group count. Keep the distinct-value check and the full optimization for multiple groups.",
    patch: `diff --git a/src/ckmeans.js b/src/ckmeans.js
--- a/src/ckmeans.js
+++ b/src/ckmeans.js
@@ -235,6 +235,7 @@ function ckmeans(x, nClusters) {
     }
\x20
     const sorted = numericSort(x);
+    if (nClusters === 1) return [sorted];
     // we'll use this as the maximum number of clusters
     const uniqueCount = uniqueCountSorted(sorted);
\x20
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-permutation-storage",
    file: "src/permutation_test.js",
    line: 53,
    title: "A permutation test saves every statistic to count the extremes",
    summary:
      "Only the number of results at least as extreme as the observation contributes to the final probability. The test keeps all shuffled differences until the final pass.",
    workload:
      "Run `n` permutations with a fixed random source. Count values written to the table of shuffled statistics. Keep the original group sizes and shuffle order.",
    calculation:
      "Each shuffle contributes one difference to the temporary table. Comparing the difference immediately retains the running count without storing the differences.",
    unit: "saved test statistics",
    example: `import test from "./package/src/permutation_test.js";

export const run = (n: number) => test([1, 2, 6], [3, 5], "two_side", n, () => 0.375);`,
    controls: `export const controls = () => ["two_side", "greater", "less"].map(mode => test([2, 2], [2], mode, 4, () => 0.2));`,
    probes: [
      ["testStatDsn[i] = permTestStatistic;", "testStatDsn[i] = tallyWork(permTestStatistic);"],
    ],
    action: "ScorePermutation",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Apply the selected comparison inside the shuffle loop. This also removes the final pass that reads one position beyond the array.",
    patch: `diff --git a/src/permutation_test.js b/src/permutation_test.js
--- a/src/permutation_test.js
+++ b/src/permutation_test.js
@@ -49,8 +49,7 @@ function permutationTest(sampleX, sampleY, alternative, k, randomSource) {
     // the generated test statistics.
     const testStatistic = meanX - meanY;
\x20
-    // create test-statistic distribution
-    const testStatDsn = new Array(k);
+    let numExtremeTStats = 0;
\x20
     // combine datsets so we can easily shuffle later
     const allData = sampleX.concat(sampleY);
@@ -69,35 +68,12 @@ function permutationTest(sampleX, sampleY, alternative, k, randomSource) {
         // 2.re-calculate test statistic
         const permTestStatistic = mean(permLeft) - mean(permRight);
\x20
-        // 3. store test statistic to build test statistic distribution
-        testStatDsn[i] = permTestStatistic;
-    }
-
-    // Calculate p-value depending on alternative
-    // For this test, we calculate the percentage of 'extreme' test statistics (subject to our hypothesis)
-    // more info on permutation test p-value calculations: https://onlinecourses.science.psu.edu/stat464/node/35
-    let numExtremeTStats = 0;
-    if (alternative === "two_side") {
-        for (let i = 0; i <= k; i++) {
-            if (Math.abs(testStatDsn[i]) >= Math.abs(testStatistic)) {
-                numExtremeTStats += 1;
-            }
-        }
-    } else if (alternative === "greater") {
-        for (let i = 0; i <= k; i++) {
-            if (testStatDsn[i] >= testStatistic) {
-                numExtremeTStats += 1;
-            }
-        }
-    } else {
-        // alternative === 'less'
-        for (let i = 0; i <= k; i++) {
-            /* c8 ignore start */
-            if (testStatDsn[i] <= testStatistic) {
-                numExtremeTStats += 1;
-            }
-            /* c8 ignore end */
-        }
+        const extreme = alternative === "two_side"
+            ? Math.abs(permTestStatistic) >= Math.abs(testStatistic)
+            : alternative === "greater"
+              ? permTestStatistic >= testStatistic
+              : permTestStatistic <= testStatistic;
+        if (extreme) numExtremeTStats++;
     }
\x20
     return numExtremeTStats / k;
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-singleton-silhouettes",
    file: "src/silhouette.js",
    line: 22,
    title: "Silhouette scoring computes distances that no point reads",
    summary:
      "A point in a cluster by itself receives a score of zero. If all clusters are singletons, the scorer still allocates a square distance matrix and computes every pair.",
    workload:
      "Give each of `n` points its own label. Count calls to the Euclidean distance function.",
    calculation:
      "Point `i` contributes a distance to each of the `i − 1` earlier points. None of the singleton branches looks up a distance.",
    unit: "distance evaluations",
    example: `import silhouette from "./package/src/silhouette.js";

export const run = (n: number) => {
  const labels = Array.from({ length: n }, (_, index) => index);
  return silhouette(labels.map(index => [index, index + 2]), labels);
};`,
    controls: `export const controls = () => [silhouette([[0], [1], [3]], [0, 0, 1]), silhouette([[0], [0]], [0, 0])];`,
    probes: [
      [
        "euclideanDistance(points[i], points[j])",
        "tallyWork(euclideanDistance(points[i], points[j]))",
      ],
    ],
    action: "CompareSingletons",
    setup: ["0", "0"],
    step: ["i - 1", "0"],
    original: "(n * (n - 1)) \\div 2",
    proposed: "0",
    minimum: 2,
    samples: [
      [6, 0],
      [10, 0],
      [15, 0],
      [21, 0],
      [28, 0],
      [36, 0],
      [45, 0],
      [66, 0],
      [120, 0],
      [276, 0],
      [496, 0],
      [1128, 0],
      [2016, 0],
    ],
    fix: "Check the groups before computing distances. Return one zero per point when all groups contain one point. Mixed group sizes still need the distances to singleton clusters.",
    patch: `diff --git a/src/silhouette.js b/src/silhouette.js
--- a/src/silhouette.js
+++ b/src/silhouette.js
@@ -19,6 +19,9 @@ function silhouette(points, labels) {
         throw new Error("must have exactly as many labels as points");
     }
     const groupings = createGroups(labels);
+    if (groupings.every(group => group.length === 1)) {
+        return Array(points.length).fill(0);
+    }
     const distances = calculateAllDistances(points);
     const result = [];
     for (let i = 0; i < points.length; i++) {
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-tied-ranks",
    file: "src/wilcoxon_rank_sum.js",
    line: 33,
    title: "The Wilcoxon test stores every position in a tie",
    summary:
      "All equal observations occupy one contiguous interval after sorting. The rank sum test builds an array with every index in each such interval and later walks it to assign the average.",
    workload:
      "Combine two samples of `n` identical values. Count positions written into the temporary list of tied ranks.",
    calculation:
      "The first position starts the list. Each remaining observation appends its own position. With an exclusive upper bound, the first and last positions suffice.",
    unit: "stored tie positions",
    example: `import rankSum from "./package/src/wilcoxon_rank_sum.js";

export const run = (n: number) => rankSum(Array(n).fill(7), Array(n).fill(7));`,
    controls: `export const controls = () => [rankSum([4, 2, 6], [2, 2, 4, 5]), rankSum([1], [2, 3]), rankSum([1, 3, 3], [0, 3])];`,
    probes: [
      ["[pooledSamples[0].rank]", "tallyWork([pooledSamples[0].rank])"],
      ["tiedRanks.push(pooledSamples[i].rank)", "tallyWork(tiedRanks.push(pooledSamples[i].rank))"],
    ],
    action: "LocateRankRun",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Walk runs of equal values. Compute the average of the first and last one-based ranks, then add it for each member of the first sample.",
    patch: `diff --git a/src/wilcoxon_rank_sum.js b/src/wilcoxon_rank_sum.js
--- a/src/wilcoxon_rank_sum.js
+++ b/src/wilcoxon_rank_sum.js
@@ -26,41 +26,19 @@ function wilcoxonRankSum(sampleX, sampleY) {
         .concat(sampleY.map((y) => ({ label: "y", value: y })))
         .sort((a, b) => a.value - b.value);
\x20
-    for (let rank = 0; rank < pooledSamples.length; rank++) {
-        pooledSamples[rank].rank = rank;
-    }
-
-    let tiedRanks = [pooledSamples[0].rank];
-    for (let i = 1; i < pooledSamples.length; i++) {
-        if (pooledSamples[i].value === pooledSamples[i - 1].value) {
-            tiedRanks.push(pooledSamples[i].rank);
-            if (i === pooledSamples.length - 1) {
-                replaceRanksInPlace(pooledSamples, tiedRanks);
-            }
-        } else {
-            if (tiedRanks.length > 1) {
-                replaceRanksInPlace(pooledSamples, tiedRanks);
-            }
-            tiedRanks = [pooledSamples[i].rank];
-        }
-    }
-
-    function replaceRanksInPlace(pooledSamples, tiedRanks) {
-        const average = (tiedRanks[0] + tiedRanks[tiedRanks.length - 1]) / 2;
-        for (let i = 0; i < tiedRanks.length; i++) {
-            pooledSamples[tiedRanks[i]].rank = average;
-        }
-    }
-
     let rankSum = 0;
-
-    for (let i = 0; i < pooledSamples.length; i++) {
-        const sample = pooledSamples[i];
-        if (sample.label === "x") {
-            rankSum += sample.rank + 1;
+    for (let first = 0; first < pooledSamples.length;) {
+        let end = first + 1;
+        while (end < pooledSamples.length &&
+               pooledSamples[end].value === pooledSamples[first].value) {
+            end++;
         }
+        const average = (first + end + 1) / 2;
+        for (let i = first; i < end; i++) {
+            if (pooledSamples[i].label === "x") rankSum += average;
+        }
+        first = end;
     }
-
     return rankSum;
 }
\x20
`,
  },
  {
    kind: "performance",
    name: "simple-statistics",
    project: "Simple Statistics",
    slug: "simple-statistics-weight-validation",
    file: "src/weighted_variance.js",
    line: 20,
    title: "Weighted variance validates the same weights twice",
    summary:
      "The variance routine checks the weights and computes their sum. Its call to the weighted mean runs the entire validation again, including the sum.",
    workload:
      "Give `n` successive values positive weights. Count additions to the total inside the validation routine.",
    calculation:
      "The two validation calls each add `n` weights. One checked total serves both divisions. The model leaves the compensated mean and the deviation calculation unchanged.",
    unit: "validation additions",
    example: `import weightedVariance from "./package/src/weighted_variance.js";

export const run = (n: number) => weightedVariance(Array.from({ length: n }, (_, index) => index), Array(n).fill(2));`,
    controls: `export const controls = () => [weightedVariance([0, 2, 5], [0, 2, 3]), weightedVariance([4], [1])];`,
    probes: [
      [
        "totalWeight += weights[i];",
        "totalWeight += tallyWork(weights[i]);",
        "src/validate_weighted_input.js",
      ],
    ],
    action: "ValidateVarianceWeight",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Split out the compensated mean calculation. Pass the validated sum to it from both entry points, keeping the original error messages.",
    patch: `diff --git a/src/weighted_variance.js b/src/weighted_variance.js
--- a/src/weighted_variance.js
+++ b/src/weighted_variance.js
@@ -1,5 +1,5 @@
 import validateWeightedInput from "./validate_weighted_input.js";
-import weightedMean from "./weighted_mean.js";
+import { meanWithTotal } from "./weighted_mean.js";
\x20
 /**
  * The [weighted variance](https://en.wikipedia.org/wiki/Weighted_arithmetic_mean#Weighted_sample_variance)
@@ -17,7 +17,7 @@ import weightedMean from "./weighted_mean.js";
  */
 function weightedVariance(x, weights) {
     const totalWeight = validateWeightedInput(x, weights, "weightedVariance");
-    const mean = weightedMean(x, weights);
+    const mean = meanWithTotal(x, weights, totalWeight);
     let weightedSumSquaredDeviations = 0;
\x20
     for (let i = 0; i < x.length; i++) {
diff --git a/src/weighted_mean.js b/src/weighted_mean.js
--- a/src/weighted_mean.js
+++ b/src/weighted_mean.js
@@ -22,6 +22,10 @@ import validateWeightedInput from "./validate_weighted_input.js";
  */
 function weightedMean(x, weights) {
     const totalWeight = validateWeightedInput(x, weights, "weightedMean");
+    return meanWithTotal(x, weights, totalWeight);
+}
+
+export function meanWithTotal(x, weights, totalWeight) {
\x20
     let weightedSum = x[0] * weights[0];
     let correction = 0;
`,
  },
  {
    kind: "performance",
    name: "@tanstack/query-core",
    project: "TanStack Query",
    slug: "tanstack-query-core-equal-array-buffer",
    file: "packages/query-core/src/utils.ts",
    line: 408,
    title: "An unchanged query result fills an array it throws away",
    summary:
      "Structural sharing allocates a result buffer before comparing any rows. For an equal array of primitive values the function fills that buffer and returns the old array instead.",
    workload:
      "Compare two separate arrays containing the same `n` integers. Count the slots requested for the output array. Check that the previous result is reused and compare its contents.",
    calculation:
      "The eager allocation reserves `n` output positions. A scan of the common prefix can return the old array immediately when it reaches the end.",
    unit: "output slots",
    example: `import { replaceEqualDeep } from "./package/packages/query-core/src/utils.ts";

export const run = (n: number) => {
  const data = Array.from({ length: n }, (_, index) => index);
  const result = replaceEqualDeep(data, data.slice());
  return [result === data, result];
};`,
    controls: `export const controls = () => [replaceEqualDeep([1, 2, 3], [1, 2, 7]), replaceEqualDeep([{x:1}], [{x:1}]), replaceEqualDeep([1], [1, 2]), replaceEqualDeep({a: 1}, {b: 3})];`,
    probes: [["new Array(bSize)", "tallyItems(new Array(bSize))"]],
    action: "ReuseQueryArray",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Scan matching positions before allocating when the lengths agree. If a later entry differs, copy the matched prefix and resume the original deep comparison at the first mismatch.",
    patch: `diff --git a/packages/query-core/src/utils.ts b/packages/query-core/src/utils.ts
--- a/packages/query-core/src/utils.ts
+++ b/packages/query-core/src/utils.ts
@@ -405,11 +405,14 @@ export function replaceEqualDeep(a: any, b: any, depth = 0): any {
   const aSize = aItems.length
   const bItems = array ? b : Object.keys(b)
   const bSize = bItems.length
-  const copy: any = array ? new Array(bSize) : {}
-
   let equalItems = 0
-
-  for (let i = 0; i < bSize; i++) {
+  if (array && aSize === bSize) {
+    while (equalItems < aSize && a[equalItems] === b[equalItems]) equalItems++
+    if (equalItems === aSize) return a
+  }
+  const copy: any = array ? new Array(bSize) : {}
+  for (let i = 0; i < equalItems; i++) copy[i] = a[i]
+  for (let i = equalItems; i < bSize; i++) {
     const key: any = array ? i : bItems[i]
     const aItem = a[key]
     const bItem = b[key]
`,
  },
  {
    kind: "performance",
    name: "@tanstack/query-core",
    project: "TanStack Query",
    slug: "tanstack-query-core-first-mutation",
    file: "packages/query-core/src/mutationCache.ts",
    line: 329,
    title: "Finding the first idle mutation copies the entire cache",
    summary:
      "`MutationCache.find` turns its set into an array and only then begins testing entries. The first entry already satisfies the status filter in a newly built cache.",
    workload:
      "Build `n` idle mutations and find the first by status. Count the references copied by `getAll` for the lookup and return the matching mutation key.",
    calculation:
      "A snapshot of every entry costs `n` copies even for an immediate match. The original set already iterates in insertion order.",
    unit: "snapshot entries",
    example: `import { QueryClient } from "./package/packages/query-core/src/queryClient.ts";

export const run = (n: number) => {
  const client = new QueryClient();
  const cache = client.getMutationCache();
  for (let i = 0; i < n; i++) {
    cache.build(client, { mutationKey: ["edit", i], gcTime: Infinity });
  }
  return cache.find({ status: "idle" })?.options.mutationKey;
};`,
    controls: `export const controls = () => {
  const client = new QueryClient();
  const cache = client.getMutationCache();
  cache.build(client, { mutationKey: ["a"], gcTime: Infinity });
  return [cache.find({ status: "success" }), cache.find({ predicate: () => true })?.options.mutationKey];
};`,
    probes: [["Array.from(this.#mutations)", "tallyItems(Array.from(this.#mutations))"]],
    action: "LocateIdleMutation",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Iterate the set directly for status-only and unfiltered lookups. Preserve the snapshot for predicates and key comparisons, which may execute caller code.",
    patch: `diff --git a/packages/query-core/src/mutationCache.ts b/packages/query-core/src/mutationCache.ts
--- a/packages/query-core/src/mutationCache.ts
+++ b/packages/query-core/src/mutationCache.ts
@@ -326,6 +326,12 @@ export class MutationCache extends Subscribable<MutationCacheListener> {
   ): Mutation<TData, TError, TVariables, TOnMutateResult> | undefined {
     const defaultedFilters = { exact: true, ...filters }
\x20
+    if (!filters.predicate && !filters.mutationKey) {
+      for (const mutation of this.#mutations) {
+        if (matchMutation(defaultedFilters, mutation)) return mutation
+      }
+      return undefined
+    }
     return this.getAll().find((mutation) =>
       matchMutation(defaultedFilters, mutation),
     ) as Mutation<TData, TError, TVariables, TOnMutateResult> | undefined
`,
  },
  {
    kind: "performance",
    name: "@tanstack/query-core",
    project: "TanStack Query",
    slug: "tanstack-query-core-mutation-status",
    file: "packages/query-core/src/utils.ts",
    line: 279,
    title: "Filtering completed edits serializes keys for idle mutations",
    summary:
      "An exact mutation filter serializes both keys before checking the requested status. When every entry is idle, a search for successful mutations can reject them all without serializing any key.",
    workload:
      "Build `n` idle mutations, then search for a successful one with an exact key. Count key hashes during matching and compare the resulting list.",
    calculation:
      "Each candidate causes two hashes before the status check rejects it. Moving the status test first removes both hashes for every idle entry.",
    unit: "mutation key hashes",
    example: `import { QueryClient } from "./package/packages/query-core/src/queryClient.ts";

export const run = (n: number) => {
  const client = new QueryClient();
  const cache = client.getMutationCache();
  for (let i = 0; i < n; i++) {
    cache.build(client, { mutationKey: ["edit", i], gcTime: Infinity });
  }
  return cache.findAll({ exact: true, status: "success", mutationKey: ["edit", 1] })
    .map(mutation => mutation.options.mutationKey);
};`,
    controls: `export const controls = () => {
  const client = new QueryClient();
  const cache = client.getMutationCache();
  cache.build(client, { mutationKey: ["edit", 1], gcTime: Infinity });
  return cache.findAll({ exact: true, status: "idle", mutationKey: ["edit", 1] }).length;
};`,
    probes: [
      ["hashKey(mutation.options.mutationKey)", "tallyWork(hashKey(mutation.options.mutationKey))"],
      ["hashKey(mutationKey)", "tallyWork(hashKey(mutationKey))"],
    ],
    action: "FilterMutationState",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Reject a status mismatch before comparing keys. Queries with matching status still run the same key test, and the optional predicate still runs last.",
    patch: `diff --git a/packages/query-core/src/utils.ts b/packages/query-core/src/utils.ts
--- a/packages/query-core/src/utils.ts
+++ b/packages/query-core/src/utils.ts
@@ -271,6 +271,7 @@ export function matchMutation(
   mutation: Mutation<any, any>,
 ): boolean {
   const { exact, status, predicate, mutationKey } = filters
+  if (status && mutation.state.status !== status) return false
   if (mutationKey) {
     if (!mutation.options.mutationKey) {
       return false
`,
  },
  {
    kind: "performance",
    name: "@tanstack/table-core",
    project: "TanStack Table",
    slug: "tanstack-table-core-mixed-sort-chunks",
    file: "packages/table-core/src/features/row-sorting/sortFns.ts",
    line: 177,
    title: "Natural sorting scans two runs after their first characters decide the order",
    summary:
      "The alphanumeric comparator knows whether each current character is a digit. It still finds the ends of both runs before applying the rule that text comes before numbers.",
    workload:
      "Compare a word of `n` letters against a string of `n` digits with the built-in natural sort. Count character reads to classify the two runs and locate their ends.",
    calculation:
      "Both original scans read the full run, including its initial classification. Testing the two character classes immediately needs only the first character from each input.",
    unit: "character reads",
    example: `import { constructTable, coreFeatures, sortFn_alphanumeric } from "./package/packages/table-core/src/index.ts";
import { storeReactivityBindings } from "./package/packages/table-core/src/store-reactivity-bindings.ts";

const compare = (left: string | number, right: string | number) => {
  const table = constructTable({
    features: { ...coreFeatures, coreReactivityFeature: storeReactivityBindings() },
    data: [{ value: left }, { value: right }],
    columns: [{ id: "value", accessorKey: "value" }]
  });
  const [first, second] = table.getCoreRowModel().rows;
  return sortFn_alphanumeric(first, second, "value");
};

export const run = (n: number) => compare("a".repeat(n), "7".repeat(n));`,
    controls: `export const controls = () => [compare('2', 'a'), compare('r9', 'r10'), compare('same', 'same')];`,
    probes: [
      ["aStr.charCodeAt(ai)", "tallyWork(aStr.charCodeAt(ai))"],
      ["bStr.charCodeAt(bi)", "tallyWork(bStr.charCodeAt(bi))"],
      ["str.charCodeAt(end)", "tallyWork(str.charCodeAt(end))"],
    ],
    action: "CompareChunkKinds",
    setup: ["0", "2"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "2",
    minimum: 2,
    samples: [
      [8, 2],
      [10, 2],
      [12, 2],
      [14, 2],
      [16, 2],
      [18, 2],
      [20, 2],
      [24, 2],
      [32, 2],
      [48, 2],
      [64, 2],
      [96, 2],
      [128, 2],
    ],
    fix: "Return immediately when the two character classes differ. Only matching classes need the run boundaries for comparison.",
    patch: `diff --git a/packages/table-core/src/features/row-sorting/sortFns.ts b/packages/table-core/src/features/row-sorting/sortFns.ts
--- a/packages/table-core/src/features/row-sorting/sortFns.ts
+++ b/packages/table-core/src/features/row-sorting/sortFns.ts
@@ -174,6 +174,10 @@ function compareAlphanumeric(aStr: string, bStr: string) {
     const aIsNumeric = isDigit(aStr.charCodeAt(ai))
     const bIsNumeric = isDigit(bStr.charCodeAt(bi))
\x20
+    if (aIsNumeric !== bIsNumeric) {
+      return aIsNumeric ? 1 : -1
+    }
+
     const aEnd = findChunkEnd(aStr, ai, aIsNumeric)
     const bEnd = findChunkEnd(bStr, bi, bIsNumeric)
\x20
@@ -195,11 +199,6 @@ function compareAlphanumeric(aStr: string, bStr: string) {
       continue
     }
\x20
-    // One is a string chunk, one is a number chunk — the string sorts first
-    if (aIsNumeric !== bIsNumeric) {
-      return aIsNumeric ? 1 : -1
-    }
-
     // Both are numeric chunks
     const numericComparison = compareNumericChunks(
       aStr,
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-attribute-clone",
    file: "src/core/BufferAttribute.js",
    line: 666,
    title: "A float attribute clone copies its data twice",
    summary:
      "The float attribute constructor copies the input to a typed array. The following `copy` call immediately replaces that allocation with another copy of the same source.",
    workload:
      "Clone a three-component attribute with `n` entries. Count components copied by the constructor and the copy method. Mutate the clone and compare both arrays.",
    calculation:
      "Each of the two constructors copies `3n` components. Starting the clone with an empty view leaves the final copy responsible for all `3n`.",
    unit: "copied components",
    example: `import { Float32BufferAttribute, BufferAttribute } from "./package/src/core/BufferAttribute.js";

export const run = (n: number) => {
  const values = Float32Array.from({ length: n * 3 }, (_, i) => i);
  const original = new Float32BufferAttribute(values, 3);
  const copy = original.clone();
  copy.setX(0, -1);
  return [original.array, copy.array, copy.count];
};`,
    controls: `export const controls = () => [new BufferAttribute(new Uint8Array([1, 2]), 1, true).clone().array, new Float32BufferAttribute([], 2).clone().count];`,
    probes: [
      [
        "new this.constructor( this.array, this.itemSize )",
        "new this.constructor( tallyItems( this.array ), this.itemSize )",
      ],
      [
        "new source.array.constructor( source.array )",
        "new source.array.constructor( tallyItems( source.array ) )",
      ],
      [
        "new this.constructor( this.array.subarray( 0, 0 ), this.itemSize )",
        "new this.constructor( tallyItems( this.array.subarray( 0, 0 ) ), this.itemSize )",
      ],
    ],
    action: "CloneFloatAttribute",
    setup: ["0", "0"],
    step: ["6", "3"],
    original: "6 * n",
    proposed: "3 * n",
    minimum: 2,
    samples: [
      [24, 12],
      [30, 15],
      [36, 18],
      [42, 21],
      [48, 24],
      [54, 27],
      [60, 30],
      [72, 36],
      [96, 48],
      [144, 72],
      [192, 96],
      [288, 144],
      [384, 192],
    ],
    fix: "Give the clone constructor a zero-length typed view. The existing copy method still transfers data and metadata. This proposal assumes the subclass accepts an empty input.",
    patch: `diff --git a/src/core/BufferAttribute.js b/src/core/BufferAttribute.js
--- a/src/core/BufferAttribute.js
+++ b/src/core/BufferAttribute.js
@@ -663,7 +663,7 @@ class BufferAttribute extends EventDispatcher {
 \t */
 \tclone() {
\x20
-		return new this.constructor( this.array, this.itemSize ).copy( this );
+		return new this.constructor( this.array.subarray( 0, 0 ), this.itemSize ).copy( this );
\x20
 \t}
\x20
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-closed-frame-crosses",
    file: "src/extras/core/Curve.js",
    line: 417,
    title: "Closed curves compute binormals before correcting their twist",
    summary:
      "A closed curve adjusts each normal to make the first and last frames line up. It computes each binormal once before that correction and again afterward.",
    workload:
      "Compute the frames on a closed curve split into `n` segments. Count cross products that write binormals after the first frame. Compare all three vectors in every frame.",
    calculation:
      "The last `n` frames each receive two cross products. The twist calculation reads tangents and normals only. Computing the final binormal after the adjustment takes one cross product per frame.",
    unit: "binormal cross products",
    example: `import { CatmullRomCurve3 } from "./package/src/extras/curves/CatmullRomCurve3.js";
import { Vector3 } from "./package/src/math/Vector3.js";

export const run = (n: number) => {
  const loop = new CatmullRomCurve3([
    new Vector3(1, 0, 0), new Vector3(0, 1, 1),
    new Vector3(-1, 0, 0), new Vector3(0, -1, 0)
  ], true);
  const frames = loop.computeFrenetFrames(n, true);
  return [frames.tangents, frames.normals, frames.binormals].map(list => list.map(v => v.toArray()));
};`,
    controls: `export const controls = () => new CatmullRomCurve3([new Vector3(0, 0, 0), new Vector3(1, 1, 0), new Vector3(2, 0, 1)]).computeFrenetFrames(5, false).binormals.map(v => v.toArray());`,
    probes: [
      [
        "binormals[ i ].crossVectors( tangents[ i ], normals[ i ] )",
        "tallyWork(binormals[ i ].crossVectors( tangents[ i ], normals[ i ] ))",
      ],
    ],
    action: "FinishCurveFrame",
    setup: ["0", "0"],
    step: ["2", "1"],
    original: "2 * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [8, 4],
      [10, 5],
      [12, 6],
      [14, 7],
      [16, 8],
      [18, 9],
      [20, 10],
      [24, 12],
      [32, 16],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
    ],
    fix: "Allocate each binormal without copying the previous one. For closed curves, let the twist correction fill it. Open curves still compute it on the first pass.",
    patch: `diff --git a/src/extras/core/Curve.js b/src/extras/core/Curve.js
--- a/src/extras/core/Curve.js
+++ b/src/extras/core/Curve.js
@@ -400,7 +400,7 @@ class Curve {
\x20
 \t\t\tnormals[ i ] = normals[ i - 1 ].clone();
\x20
-			binormals[ i ] = binormals[ i - 1 ].clone();
+			binormals[ i ] = new Vector3();
\x20
 \t\t\tvec.crossVectors( tangents[ i - 1 ], tangents[ i ] );
\x20
@@ -414,7 +414,7 @@ class Curve {
\x20
 \t\t\t}
\x20
-			binormals[ i ].crossVectors( tangents[ i ], normals[ i ] );
+			if ( closed !== true ) binormals[ i ].crossVectors( tangents[ i ], normals[ i ] );
\x20
 \t\t}
\x20
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-deinterleave-staging",
    file: "src/core/InterleavedBufferAttribute.js",
    line: 462,
    title: "De-interleaving a buffer builds a second full list of values",
    summary:
      "Cloning one attribute outside a shared geometry extracts its components into a growable array. The method then copies that array into the typed buffer it returns.",
    workload:
      "Extract the last two coordinates of each three-component record for `n` records. Count writes into the temporary JavaScript array.",
    calculation:
      "The stride determines the source positions and the item size determines the exact output length. Staging two values per record adds `2n` temporary writes.",
    unit: "temporary component writes",
    example: `import { InterleavedBuffer } from "./package/src/core/InterleavedBuffer.js";
import { InterleavedBufferAttribute } from "./package/src/core/InterleavedBufferAttribute.js";

export const run = (n: number) => {
  const data = new InterleavedBuffer(Float32Array.from({ length: n * 3 }, (_, i) => i), 3);
  const view = new InterleavedBufferAttribute(data, 2, 1);
  return Array.from(view.clone().array);
};`,
    controls: `export const controls = () => new InterleavedBufferAttribute(new InterleavedBuffer(new Uint16Array([1, 4, 7, 9]), 2), 1, 0, true).clone().array;`,
    probes: [
      [
        "array.push( this.data.array[ index + j ] )",
        "tallyWork(array.push( this.data.array[ index + j ] ))",
      ],
    ],
    action: "ExtractAttribute",
    setup: ["0", "0"],
    step: ["2", "0"],
    original: "2 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [8, 0],
      [10, 0],
      [12, 0],
      [14, 0],
      [16, 0],
      [18, 0],
      [20, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
      [96, 0],
      [128, 0],
    ],
    fix: "Allocate the final typed array from the record count and item size. Fill successive output positions as the stride loop reads each component.",
    patch: `diff --git a/src/core/InterleavedBufferAttribute.js b/src/core/InterleavedBufferAttribute.js
--- a/src/core/InterleavedBufferAttribute.js
+++ b/src/core/InterleavedBufferAttribute.js
@@ -451,7 +451,7 @@ class InterleavedBufferAttribute {
\x20
 \t\t\tlog( 'InterleavedBufferAttribute.clone(): Cloning an interleaved buffer attribute will de-interleave buffer data.' );
\x20
-			const array = [];
+			const array = new this.array.constructor( this.count * this.itemSize );
\x20
 \t\t\tfor ( let i = 0; i < this.count; i ++ ) {
\x20
@@ -459,13 +459,13 @@ class InterleavedBufferAttribute {
\x20
 \t\t\t\tfor ( let j = 0; j < this.itemSize; j ++ ) {
\x20
-					array.push( this.data.array[ index + j ] );
+					array[ i * this.itemSize + j ] = this.data.array[ index + j ];
\x20
 \t\t\t\t}
\x20
 \t\t\t}
\x20
-			return new BufferAttribute( new this.array.constructor( array ), this.itemSize, this.normalized );
+			return new BufferAttribute( array, this.itemSize, this.normalized );
\x20
 \t\t} else {
\x20
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-flat-normal-reset",
    file: "src/core/BufferGeometry.js",
    line: 1038,
    title: "Non-indexed geometry clears every normal before replacing it",
    summary:
      "Recomputing vertex normals clears the existing buffer. On a non-indexed mesh, each triangle owns its three vertices and writes every normal before anything reads the previous value.",
    workload:
      "Compute normals twice for `n` triangles without an index. Count the explicit zero writes on the second pass. Compare the complete normal buffer.",
    calculation:
      "The reset writes one zero vector per vertex. The face loop immediately assigns all `3n` vectors. Only an indexed mesh needs a zero starting point for accumulation.",
    unit: "normal resets",
    example: `import { BufferGeometry } from "./package/src/core/BufferGeometry.js";
import { BufferAttribute } from "./package/src/core/BufferAttribute.js";

export const run = (n: number) => {
  const mesh = new BufferGeometry();
  const positions = Array.from({ length: n }, (_, i) => [i, 0, 0, i, 1, 0, i, 0, 1]);
  mesh.setAttribute("position", new BufferAttribute(new Float32Array(positions.flat()), 3));
  mesh.computeVertexNormals();
  mesh.computeVertexNormals();
  return Array.from(mesh.getAttribute("normal").array);
};`,
    controls: `export const controls = () => {
  const mesh = new BufferGeometry();
  mesh.setIndex([0, 1, 2]);
  mesh.setAttribute("position", new BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
  mesh.computeVertexNormals();
  mesh.computeVertexNormals();
  return Array.from(mesh.getAttribute("normal").array);
};`,
    probes: [
      ["normalAttribute.setXYZ( i, 0, 0, 0 )", "tallyWork(normalAttribute.setXYZ( i, 0, 0, 0 ))"],
    ],
    action: "ResetFaceNormals",
    setup: ["0", "0"],
    step: ["3", "0"],
    original: "3 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [12, 0],
      [15, 0],
      [18, 0],
      [21, 0],
      [24, 0],
      [27, 0],
      [30, 0],
      [36, 0],
      [48, 0],
      [72, 0],
      [96, 0],
      [144, 0],
      [192, 0],
    ],
    fix: "Reset previously allocated normals only for indexed geometry. Keep both the face calculations and the final normalization step unchanged.",
    patch: `diff --git a/src/core/BufferGeometry.js b/src/core/BufferGeometry.js
--- a/src/core/BufferGeometry.js
+++ b/src/core/BufferGeometry.js
@@ -1029,7 +1029,7 @@ class BufferGeometry extends EventDispatcher {
 \t\t\t\tnormalAttribute = new BufferAttribute( new Float32Array( positionAttribute.count * 3 ), 3 );
 \t\t\t\tthis.setAttribute( 'normal', normalAttribute );
\x20
-			} else {
+			} else if ( index ) {
\x20
 \t\t\t\t// reset existing normals to zero
\x20
`,
  },
  {
    kind: "performance",
    name: "three",
    project: "Three.js",
    slug: "three-polyhedron-slice",
    file: "src/geometries/PolyhedronGeometry.js",
    line: 63,
    title: "Polyhedron construction duplicates every coordinate before converting it",
    summary:
      "The normal attribute receives a slice of the vertex list. Its constructor then builds an independent float array from that slice. The temporary JavaScript array has no later reader.",
    workload:
      "Construct a polyhedron from `n` triangle faces without subdivision. Count coordinates copied by the slice. Compare all positions and normals, including a control with subdivision.",
    calculation:
      "Each triangle has three vertices with three coordinates each. The slice copies `9n` values before the attribute takes its own copy.",
    unit: "intermediate coordinate copies",
    example: `import { PolyhedronGeometry } from "./package/src/geometries/PolyhedronGeometry.js";

export const run = (n: number) => {
  const faces = Array.from({ length: n }, () => [0, 1, 2]).flat();
  const shape = new PolyhedronGeometry([1, 0, 0, 0, 1, 0, 0, 0, 1], faces);
  return [shape.attributes.position.array, shape.attributes.normal.array];
};`,
    controls: `export const controls = () => new PolyhedronGeometry([1, 0, 0, 0, 1, 0, 0, 0, 1], [0, 1, 2], 2, 1).attributes.normal.array;`,
    probes: [["vertexBuffer.slice()", "tallyItems(vertexBuffer.slice())"]],
    action: "CopyFaceCoordinates",
    setup: ["0", "0"],
    step: ["9", "0"],
    original: "9 * n",
    proposed: "0",
    minimum: 2,
    samples: [
      [36, 0],
      [45, 0],
      [54, 0],
      [63, 0],
      [72, 0],
      [81, 0],
      [90, 0],
      [108, 0],
      [144, 0],
      [216, 0],
      [288, 0],
      [432, 0],
      [576, 0],
    ],
    fix: "Pass the vertex list to the attribute constructor directly. It still allocates its own typed array, so normal updates leave positions untouched.",
    patch: `diff --git a/src/geometries/PolyhedronGeometry.js b/src/geometries/PolyhedronGeometry.js
--- a/src/geometries/PolyhedronGeometry.js
+++ b/src/geometries/PolyhedronGeometry.js
@@ -60,7 +60,7 @@ class PolyhedronGeometry extends BufferGeometry {
 \t\t// build non-indexed geometry
\x20
 \t\tthis.setAttribute( 'position', new Float32BufferAttribute( vertexBuffer, 3 ) );
-		this.setAttribute( 'normal', new Float32BufferAttribute( vertexBuffer.slice(), 3 ) );
+		this.setAttribute( 'normal', new Float32BufferAttribute( vertexBuffer, 3 ) );
 \t\tthis.setAttribute( 'uv', new Float32BufferAttribute( uvBuffer, 2 ) );
\x20
 \t\tif ( detail === 0 ) {
`,
  },
  {
    kind: "performance",
    name: "@tweenjs/tween.js",
    project: "Tween.js",
    slug: "tweenjs-tween-js-playing-group",
    file: "src/Group.ts",
    line: 52,
    title: "Checking for an active tween reads every group member first",
    summary:
      "`allStopped` asks for the complete list of tweens before applying a short-circuit test. When the first one is playing, the other objects never participate in the decision.",
    workload:
      "Construct a group with `n` members and start its first tween. Count reads of the group's member objects during the stopped-state check.",
    calculation:
      "Creating the list reads all `n` objects. Inspecting each entry directly stops after the first one in this group. This count excludes enumeration of property names.",
    unit: "member reads",
    example: `import Tween from "./package/src/Tween.ts";
import Group from "./package/src/Group.ts";

export const run = (n: number) => {
  const entries = Array.from({ length: n }, () => new Tween({ x: 0 }));
  const group = new Group(...entries);
  entries[0].start(0);
  return group.allStopped();
};`,
    controls: `export const controls = () => [new Group().allStopped(), new Group(new Tween({x: 2})).allStopped()];`,
    probes: [["this._tweens[tweenId]", "tallyWork(this._tweens[tweenId])"]],
    action: "CheckRunningGroup",
    setup: ["0", "1"],
    step: ["1", "0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Inspect the group in place and return at the first playing member. With an empty group or only stopped tweens the loop falls through to true.",
    patch: `diff --git a/src/Group.ts b/src/Group.ts
--- a/src/Group.ts
+++ b/src/Group.ts
@@ -49,7 +49,10 @@ export default class Group {
\x20
 \t/** Return true if all tweens in the group are not paused or playing. */
 \tallStopped() {
-		return this.getAll().every(tween => !tween.isPlaying())
+		for (const tweenId in this._tweens) {
+			if (Object.prototype.hasOwnProperty.call(this._tweens, tweenId) && this._tweens[tweenId].isPlaying()) return false
+		}
+		return true
 \t}
\x20
 \tupdate(time?: number): void
`,
  },
  {
    kind: "performance",
    name: "valtio",
    project: "Valtio",
    slug: "valtio-proxied-member",
    file: "src/vanilla/utils/proxySet.ts",
    line: 4,
    title: "Membership tests wrap objects that are already reactive",
    summary:
      "Checking a set for an object first puts it inside a temporary reactive holder. Even an object returned by the set's own iterator goes through this conversion, which gives back the same proxy.",
    workload:
      "Read a reactive member once and look it up `n` times. Count temporary holders created by the conversion helper. Include the one needed to convert the original plain object.",
    calculation:
      "One holder converts the initial member. Another `n` holders wrap that already-reactive member on lookup. Its identity is available directly in the proxy state table.",
    unit: "temporary proxy holders",
    example: `import { proxySet } from "./package/src/vanilla/utils/proxySet.ts";

export const run = (n: number) => {
  const set = proxySet([{ id: 1 }]);
  const member = Array.from(set)[0];
  return Array.from({ length: n }, () => set.has(member));
};`,
    controls: `export const controls = () => {
  const original = { id: 1 };
  const set = proxySet([original, null]);
  return [set.has(original), set.has(null), set.has({ id: 1 }), set.delete(original), set.size];
};`,
    probes: [["proxy({ x })", "tallyWork(proxy({ x }))"]],
    action: "TestProxyMembership",
    setup: ["1", "1"],
    step: ["1", "0"],
    original: "n + 1",
    proposed: "1",
    minimum: 2,
    samples: [
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [11, 1],
      [13, 1],
      [17, 1],
      [25, 1],
      [33, 1],
      [49, 1],
      [65, 1],
    ],
    fix: "Reuse a value already known to the proxy state map. Keep normalization for ordinary objects and skip the holder for null.",
    patch: `diff --git a/src/vanilla/utils/proxySet.ts b/src/vanilla/utils/proxySet.ts
--- a/src/vanilla/utils/proxySet.ts
+++ b/src/vanilla/utils/proxySet.ts
@@ -1,8 +1,9 @@
 import { proxy, unstable_getInternalStates } from '../../vanilla.ts'
\x20
 const { proxyStateMap, snapCache } = unstable_getInternalStates()
-const maybeProxify = (x: any) => (typeof x === 'object' ? proxy({ x }).x : x)
 const isProxy = (x: any) => proxyStateMap.has(x)
+const maybeProxify = (x: any) =>
+  typeof x === 'object' && x !== null && !isProxy(x) ? proxy({ x }).x : x
\x20
 type RSetLike<T> = { has(value: T): boolean }
\x20
`,
  },
  {
    kind: "performance",
    name: "valtio",
    project: "Valtio",
    slug: "valtio-second-set",
    file: "src/vanilla/utils/proxySet.ts",
    line: 138,
    title: "Set union rebuilds a reactive result it has already populated",
    summary:
      "The union creates a new reactive set, adds all values to it, then passes that result to the reactive set constructor. The second constructor enumerates the same members again.",
    workload:
      "Unite two disjoint groups of `n` integers. Count members written to backing arrays by constructors, including the receiver and the converted argument. Check the result's insertion order.",
    calculation:
      "The two input constructions store `2n` values. Reconstructing the completed union writes another `2n`, although the populated result can be returned directly.",
    unit: "constructor writes",
    example: `import { proxySet } from "./package/src/vanilla/utils/proxySet.ts";

export const run = (n: number) => {
  const left = proxySet(Array.from({ length: n }, (_, index) => index));
  const right = new Set(Array.from({ length: n }, (_, i) => n + i));
  return Array.from(left.union(right));
};`,
    controls: `export const controls = () => {
  const source = proxySet([1, 2]);
  const other = new Set([2, 3]);
  const joined = source.union(other);
  joined.delete(1);
  return [[...source], [...joined], [...source.intersection(other)], [...source.difference(other)], [...source.symmetricDifference(other)]];
};`,
    probes: [["initialData[initialIndex++] = v", "tallyWork(initialData[initialIndex++] = v)"]],
    action: "FinishSetUnion",
    setup: ["0", "0"],
    step: ["4", "2"],
    original: "4 * n",
    proposed: "2 * n",
    minimum: 2,
    samples: [
      [16, 8],
      [20, 10],
      [24, 12],
      [28, 14],
      [32, 16],
      [36, 18],
      [40, 20],
      [48, 24],
      [64, 32],
      [96, 48],
      [128, 64],
      [192, 96],
      [256, 128],
    ],
    fix: "Return the fresh result of each set operation directly. It already supports reactive updates. Callers still receive a collection independent of the two inputs.",
    patch: `diff --git a/src/vanilla/utils/proxySet.ts b/src/vanilla/utils/proxySet.ts
--- a/src/vanilla/utils/proxySet.ts
+++ b/src/vanilla/utils/proxySet.ts
@@ -118,7 +118,7 @@ export function proxySet<T>(initialValues?: Iterable<T> | null) {
         result.add(value)
       }
     }
-    return proxySet(result)
+    return result
   }
\x20
   function unionImpl<T, U>(
@@ -135,7 +135,7 @@ export function proxySet<T>(initialValues?: Iterable<T> | null) {
     const result = proxySet<unknown>()
     for (const v of this.values()) result.add(v)
     for (const v of otherSet.values()) result.add(v)
-    return proxySet(result)
+    return result
   }
\x20
   function differenceImpl<T, U>(
@@ -151,7 +151,7 @@ export function proxySet<T>(initialValues?: Iterable<T> | null) {
     const otherSet = proxySet(asIterable(other))
     const result = proxySet<T>()
     for (const v of this.values()) if (!otherSet.has(v)) result.add(v)
-    return proxySet(result)
+    return result
   }
\x20
   function symmetricDifferenceImpl<T, U>(
@@ -172,7 +172,7 @@ export function proxySet<T>(initialValues?: Iterable<T> | null) {
     for (const v of this.values()) if (!otherSet.has(v)) result.add(v)
     // (v as T) -> v is unknown from RSetLike<unknown>, but has() accepts T and safely handles type mismatches
     for (const v of otherSet.values()) if (!this.has(v as T)) result.add(v)
-    return proxySet(result)
+    return result
   }
\x20
   const vObject: InternalProxySet<T> = {
`,
  },
  {
    kind: "performance",
    name: "zod",
    project: "Zod",
    slug: "zod-display-segments",
    file: "packages/zod/src/v4/core/errors.ts",
    line: 516,
    title: "Printing a field path builds a second list of the same keys",
    summary:
      "`toDotPath` maps a path to its keys, then loops over those keys to build the display text. String and number segments pass through the first step unchanged.",
    workload:
      "Print a path of `n` numbered property names. Count entries written to the intermediate key list and verify the resulting dot notation.",
    calculation:
      "The first map creates a list of `n` keys. Extracting the key while formatting each segment removes that entire list.",
    unit: "temporary path keys",
    example: `import z from "./package/packages/zod/src/v4/index.ts";

export const run = (n: number) => z.core.toDotPath(Array.from({ length: n }, (_, index) => "part" + index));`,
    controls: `export const controls = () => [z.core.toDotPath(['item', 3, 'a.b', Symbol('c')]), z.core.toDotPath([{ key: 'list' }, { key: 1 }]), z.core.toDotPath([])];`,
    probes: [
      [
        '_path.map((seg: any) => (typeof seg === "object" ? seg.key : seg))',
        'tallyItems(_path.map((seg: any) => (typeof seg === "object" ? seg.key : seg)))',
      ],
    ],
    action: "RenderPathSegment",
    setup: ["0", "0"],
    step: ["1", "0"],
    original: "n",
    proposed: "0",
    minimum: 2,
    samples: [
      [4, 0],
      [5, 0],
      [6, 0],
      [7, 0],
      [8, 0],
      [9, 0],
      [10, 0],
      [12, 0],
      [16, 0],
      [24, 0],
      [32, 0],
      [48, 0],
      [64, 0],
    ],
    fix: "Resolve a wrapped key inside the rendering loop. Keep the existing handling of numeric indexes, symbols and quoted property names.",
    patch: `diff --git a/packages/zod/src/v4/core/errors.ts b/packages/zod/src/v4/core/errors.ts
--- a/packages/zod/src/v4/core/errors.ts
+++ b/packages/zod/src/v4/core/errors.ts
@@ -513,8 +513,8 @@ export function treeifyError<T, U>(error: $ZodError<T>, mapper = (issue: $ZodIss
  */
 export function toDotPath(_path: readonly (string | number | symbol | StandardSchemaV1.PathSegment)[]): string {
   const segs: string[] = [];
-  const path: PropertyKey[] = _path.map((seg: any) => (typeof seg === "object" ? seg.key : seg));
-  for (const seg of path) {
+  for (const segment of _path) {
+    const seg = typeof segment === "object" ? segment.key : segment;
     if (typeof seg === "number") segs.push(\`[\${seg}]\`);
     else if (typeof seg === "symbol") segs.push(\`[\${JSON.stringify(String(seg))}]\`);
     else if (/[^\\w$]/.test(seg)) segs.push(\`[\${JSON.stringify(seg)}]\`);
`,
  },
  {
    kind: "performance",
    name: "zod",
    project: "Zod",
    slug: "zod-indent-block",
    file: "packages/zod/src/v4/core/doc.ts",
    line: 37,
    title: "Zod rebuilds the indentation for every line in a block",
    summary:
      "The code writer determines a common minimum indent for a whole block, then calls `repeat` for every line to add the same prefix at the new depth.",
    workload:
      "Write `n` lines at a fixed indentation depth using the document writer. Count prefix constructions and check all emitted lines.",
    calculation:
      "The current indentation stays fixed throughout one write call. Constructing its prefix once replaces `n` identical calls with one.",
    unit: "indent prefix constructions",
    example: `import { Doc } from "./package/packages/zod/src/v4/core/doc.ts";

export const run = (n: number) => {
  const writer = new Doc();
  writer.indented(block => block.write(Array(n).fill("  value").join("\\n")));
  return writer.content;
};`,
    controls: `export const controls = () => { const doc = new Doc(); doc.write(''); doc.write('a\\n  b'); doc.indented(block => block.write('    c\\n  d')); return doc.content; };`,
    probes: [['" ".repeat(this.indent * 2)', 'tallyWork(" ".repeat(this.indent * 2))']],
    action: "IndentGeneratedLine",
    setup: ["0", "1"],
    step: ["1", "0"],
    original: "n",
    proposed: "1",
    minimum: 2,
    samples: [
      [4, 1],
      [5, 1],
      [6, 1],
      [7, 1],
      [8, 1],
      [9, 1],
      [10, 1],
      [12, 1],
      [16, 1],
      [24, 1],
      [32, 1],
      [48, 1],
      [64, 1],
    ],
    fix: "Construct the prefix at the start of the block and write each line directly. This also removes the two intermediate mapped arrays.",
    patch: `diff --git a/packages/zod/src/v4/core/doc.ts b/packages/zod/src/v4/core/doc.ts
--- a/packages/zod/src/v4/core/doc.ts
+++ b/packages/zod/src/v4/core/doc.ts
@@ -34,9 +34,9 @@ export class Doc {
     const content = arg as string;
     const lines = content.split("\\n").filter((x) => x);
     const minIndent = Math.min(...lines.map((x) => x.length - x.trimStart().length));
-    const dedented = lines.map((x) => x.slice(minIndent)).map((x) => " ".repeat(this.indent * 2) + x);
-    for (const line of dedented) {
-      this.content.push(line);
+    const prefix = " ".repeat(this.indent * 2);
+    for (const line of lines) {
+      this.content.push(prefix + line.slice(minIndent));
     }
   }
\x20
`,
  },
  {
    kind: "performance",
    name: "zod",
    project: "Zod",
    slug: "zod-issue-serialization",
    file: "packages/zod/src/v4/classic/errors.ts",
    line: 62,
    title: "Adding an issue serializes every preceding message again",
    summary:
      "The core error object already formats its message on first read. The deprecated `addIssue` method in the classic API bypasses that behavior and serializes all accumulated issues after every append.",
    workload:
      "Add `n` issues with distinct positions through the classic error API. Read the message once at the end and count issue entries sent to the JSON serializer.",
    calculation:
      "The first append serializes one issue and the last serializes `n`. Invalidating the formatted message on each append lets a single read serialize the final `n` entries once.",
    unit: "serialized issue entries",
    example: `import z from "./package/packages/zod/src/v4/index.ts";

export const run = (n: number) => {
  const error = new z.ZodError([]);
  for (let index = 0; index < n; index++) {
    error.addIssue({ code: "custom", path: [index], message: "Missing value" });
  }
  return error.message;
};`,
    controls: `export const controls = () => { const err = new z.ZodError([]); const first = err.message; err.addIssues([{ code: 'custom', path: [], message: 'One' }]); const next = err.message; err.addIssue({ code: 'custom', path: [0], message: 'Two' }); return [first, next, err.message, err.toString()]; };`,
    probes: [
      ["JSON.stringify(self.issues,", "JSON.stringify(tallyItems(self.issues),"],
      [
        "JSON.stringify(internals.def,",
        "JSON.stringify(tallyItems(internals.def),",
        "packages/zod/src/v4/core/errors.ts",
      ],
    ],
    action: "AppendIssue",
    setup: ["0", "0"],
    step: ["i", "IF i = n THEN n ELSE 0"],
    original: "(n * (n + 1)) \\div 2",
    proposed: "n",
    minimum: 2,
    samples: [
      [10, 4],
      [15, 5],
      [21, 6],
      [28, 7],
      [36, 8],
      [45, 9],
      [55, 10],
      [78, 12],
      [136, 16],
      [300, 24],
      [528, 32],
      [1176, 48],
      [2080, 64],
    ],
    fix: "Clear the stored message when either append method changes the list. Reuse the existing lazy getter to format it on demand. Formatting then reflects the issues at read time.",
    patch: `diff --git a/packages/zod/src/v4/classic/errors.ts b/packages/zod/src/v4/classic/errors.ts
--- a/packages/zod/src/v4/classic/errors.ts
+++ b/packages/zod/src/v4/classic/errors.ts
@@ -1,6 +1,5 @@
 import * as core from "../core/index.js";
 import { $ZodError } from "../core/index.js";
-import * as util from "../core/util.js";
\x20
 /** @deprecated Use \`z.core.$ZodIssue\` from \`@zod/core\` instead, especially if you are building a library on top of Zod. */
 export type ZodIssue = core.$ZodIssue;
@@ -59,11 +58,11 @@ const initializer = (inst: ZodError, issues: core.$ZodIssue[]) => {
   _lazyMethod(proto, "flatten", (self) => (mapper: any) => core.flattenError(self, mapper));
   _lazyMethod(proto, "addIssue", (self) => (issue: any) => {
     self.issues.push(issue);
-    self.message = JSON.stringify(self.issues, util.jsonStringifyReplacer, 2);
+    delete (self._zod as { message?: string }).message;
   });
   _lazyMethod(proto, "addIssues", (self) => (issues: any) => {
     self.issues.push(...issues);
-    self.message = JSON.stringify(self.issues, util.jsonStringifyReplacer, 2);
+    delete (self._zod as { message?: string }).message;
   });
   Object.defineProperty(proto, "isEmpty", {
     configurable: true,
`,
  },
  {
    kind: "performance",
    name: "zod",
    project: "Zod",
    slug: "zod-union-error-path",
    file: "packages/zod/src/v4/core/errors.ts",
    line: 429,
    title: "Formatting a union error copies the parent path for every branch",
    summary:
      "`treeifyError` rebuilds the same parent path for each unsuccessful union alternative. A leaf with no local path immediately copies the entire prefix again.",
    workload:
      "Build a union error with `n` alternatives at a path of `n` components. Each alternative contributes a message at that same location. Count entries copied into joined paths and compare the complete error tree.",
    calculation:
      "Each branch copies `n` components on entry and `n` more at its leaf. Sharing one parent path leaves only the first `n` copies. Walking those paths in the output tree still takes work.",
    unit: "copied path entries",
    example: `import z from "./package/packages/zod/src/v4/index.ts";

export const run = (n: number) => {
  const errors = Array.from({ length: n }, (_, i) =>
    [{ code: "custom" as const, path: [], message: String(i) }]);
  const path = Array.from({ length: n }, (_, i) => "field" + i);
  return z.treeifyError(new z.ZodError([{ code: "invalid_union", errors, path, message: "No match" }]));
};`,
    controls: `export const controls = () => { const result = z.object({ name: z.union([z.boolean(), z.string()]) }).safeParse({ name: 1 }); return result.success ? null : z.treeifyError(result.error); };`,
    probes: [["[...path, ...issue.path]", "tallyItems([...path, ...issue.path])"]],
    action: "ReportUnionBranch",
    setup: ["0", "0"],
    step: ["2 * n", "1"],
    original: "2 * n * n",
    proposed: "n",
    minimum: 2,
    samples: [
      [32, 4],
      [50, 5],
      [72, 6],
      [98, 7],
      [128, 8],
      [162, 9],
      [200, 10],
      [288, 12],
      [512, 16],
      [1152, 24],
      [2048, 32],
      [4608, 48],
      [8192, 64],
    ],
    fix: "Join the parent path once before processing alternatives. Reuse the read-only prefix when the leaf contributes no more components. Keep a separate path for each distinct child.",
    patch: `diff --git a/packages/zod/src/v4/core/errors.ts b/packages/zod/src/v4/core/errors.ts
--- a/packages/zod/src/v4/core/errors.ts
+++ b/packages/zod/src/v4/core/errors.ts
@@ -426,13 +426,14 @@ export function treeifyError<T, U>(error: $ZodError<T>, mapper = (issue: $ZodIss
     for (const issue of error.issues) {
       if (issue.code === "invalid_union" && issue.errors.length) {
         // regular union error
-        issue.errors.map((issues) => processError({ issues }, [...path, ...issue.path]));
+        const parent = [...path, ...issue.path];
+        for (const issues of issue.errors) processError({ issues }, parent);
       } else if (issue.code === "invalid_key") {
         processError({ issues: issue.issues }, [...path, ...issue.path]);
       } else if (issue.code === "invalid_element") {
         processError({ issues: issue.issues }, [...path, ...issue.path]);
       } else {
-        const fullpath = [...path, ...issue.path];
+        const fullpath = issue.path.length ? [...path, ...issue.path] : path;
         if (fullpath.length === 0) {
           result.errors.push(mapper(issue));
           continue;
`,
  },
];
