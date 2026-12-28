import type { NpmStudy } from "./npm-studies";

interface FuzzStudy extends NpmStudy {
  slug: string;
}

const model = `import { outputs } from "./outputs.ts";

let tested = false;
let safe = true;

export const check = () => {
  tested = true;
  safe = outputs.safe;
};

export const keepsContract = () => !tested || safe;`;

const trace = String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ safe = TRUE

State 2: <check>
/\ tested = TRUE
/\ safe = FALSE`;

const contract = {
  action: "check()",
  observation: "safe",
  actual: false,
  expected: true,
  invariant: "keepsContract",
  property:
    "The model runs the package on the representative input and reads whether the result kept the value's content. The invariant `keepsContract` requires it to.",
  trace,
  states: 2,
};

const getCopyRecord = (importLine: string, expression: string) =>
  `${importLine}

const fingerprint = (value: unknown): string => {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "number") return Number.isNaN(value) ? "NaN" : Object.is(value, -0) ? "-0" : String(value);
  if (typeof value === "bigint") return value + "n";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let index = 0; index < value.length; index++) parts.push(index in value ? fingerprint(value[index]) : "hole");
    return "[" + parts.join(",") + "]";
  }
  return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + fingerprint(value[key])).join(",") + "}";
};

const value = [,];
const copy = ${expression};
console.log(JSON.stringify({ safe: fingerprint(copy) === fingerprint(value) }));`;

const getComparisonRecord = (importName: string, specifier: string) =>
  `import { ${importName} } from "${specifier}";

const value = {["constructor"]: []};
const copy = {["constructor"]: []};
console.log(JSON.stringify({ safe: ${importName}(value, copy) === true }));`;

const unbundled = { bundle: undefined, entry: undefined };
const comparisonFix =
  "The fix reads an own `constructor` key as data, so two records that carry that field compare by value.";

export const NPM_FUZZ_STUDIES: FuzzStudy[] = [
  {
    name: "klona",
    version: "2.0.6",
    ...unbundled,
    slug: "klona-holes",
    file: "src/index.js",
    line: 33,
    project: "klona",
    title: "klona filled a sparse array's hole with undefined",
    summary: "`klona([,])` returned a copy whose hole was an own `undefined`.",
    example:
      "klona copies an array by walking every index and assigning it, so a hole becomes an own `undefined`. A caller that checks `index in copy`, or serializes the copy, sees a different array than the source.",
    cause: "The fix copies only the indices that the source actually has, so holes stay holes.",
    ...contract,
    record: getCopyRecord('import { klona } from "./package/src/index.js";', "klona(value)"),
    model,
    patch: `diff --git a/src/index.js b/src/index.js
--- a/src/index.js
+++ b/src/index.js
@@ -32,7 +32,7 @@
\x20\tif (str === '[object Array]') {
\x20\t	k = x.length;
\x20\t	for (tmp=Array(k); k--;) {
-			tmp[k] = klona(x[k]);
+			if (k in x) tmp[k] = klona(x[k]);
\x20\t	}
\x20\t	return tmp;
\x20\t}
`,
  },
  {
    name: "lodash",
    version: "4.17.21",
    ...unbundled,
    slug: "lodash-holes",
    file: "lodash.js",
    line: 2732,
    project: "Lodash",
    title: "cloneDeep filled a sparse array's hole with undefined",
    summary: "`cloneDeep([,])` returned a copy whose hole was an own `undefined`.",
    example:
      "Lodash's deep clone iterates every index of an array and assigns the value, so a hole becomes an own `undefined`. A sparse array that a caller relies on, such as one built by `delete`, comes back dense.",
    cause: "The fix skips indices the source does not own, so a sparse array stays sparse.",
    ...contract,
    record: getCopyRecord('import lodash from "./package/lodash.js";', "lodash.cloneDeep(value)"),
    model,
    patch: `diff --git a/lodash.js b/lodash.js
--- a/lodash.js
+++ b/lodash.js
@@ -2730,6 +2730,9 @@
\x20
       var props = isArr ? undefined : keysFunc(value);
       arrayEach(props || value, function(subValue, key) {
+        if (!props && !(key in value)) {
+          return;
+        }
         if (props) {
           key = subValue;
           subValue = value[key];
@@ -4835,7 +4838,7 @@
\x20
       array || (array = Array(length));
       while (++index < length) {
-        array[index] = source[index];
+        if (index in source) array[index] = source[index];
       }
       return array;
     }
`,
  },
  {
    name: "dequal",
    version: "2.0.3",
    ...unbundled,
    slug: "dequal-constructor",
    file: "src/index.js",
    line: 13,
    project: "dequal",
    title: "dequal compared a record with a constructor field unequal to its copy",
    summary: "`dequal({constructor: []}, {constructor: []})` returned false.",
    example:
      "The comparator reads `value.constructor` to choose a strategy. When the record carries its own `constructor` field, that field shadows the prototype's, so two equal records compare unequal. A cache or a dedupe pass then treats equal payloads as different.",
    cause: comparisonFix,
    ...contract,
    record: getComparisonRecord("dequal", "./package/src/index.js"),
    model,
    patch: `diff --git a/src/index.js b/src/index.js
--- a/src/index.js
+++ b/src/index.js
@@ -10,7 +10,7 @@
\x20\tvar ctor, len, tmp;
\x20\tif (foo === bar) return true;
\x20
-	if (foo && bar && (ctor=foo.constructor) === bar.constructor) {
+	if (foo && bar && (ctor=has.call(foo, 'constructor') ? Object : foo.constructor) === (has.call(bar, 'constructor') ? Object : bar.constructor)) {
\x20\t	if (ctor === Date) return foo.getTime() === bar.getTime();
\x20\t	if (ctor === RegExp) return foo.toString() === bar.toString();
\x20
`,
  },
  {
    name: "underscore",
    bundle: "node",
    entry: "underscore-esm.js",
    version: "1.13.8",
    slug: "underscore-constructor",
    file: "underscore-esm.js",
    line: 438,
    project: "underscore",
    title: "underscore.isEqual rejected equal records with a constructor field",
    summary: "`isEqual({constructor: []}, {constructor: []})` returned false.",
    example:
      "The comparator compares `a.constructor` with `b.constructor`. When `constructor` is a data field holding an object, the two fields are different objects and the records compare unequal, so equal payloads take different paths.",
    cause:
      "The fix reads an own `constructor` key as data, so two records that carry that field compare by value.",
    action: "check()",
    observation: "safe",
    actual: false,
    expected: true,
    invariant: "keepsContract",
    property:
      "The first action compares two objects that each hold an empty array under the key constructor. The second uses the key items. The invariant requires isEqual to return true.",
    trace:
      "State 1: <Initial predicate>\n/\\ tested = FALSE\n/\\ safe = TRUE\n\nState 2: <check>\n/\\ tested = TRUE\n/\\ safe = FALSE",
    states: 2,
    model:
      'import { isEqual } from "./module.js";\n\nlet tested = false;\nlet safe = true;\n\nexport const check = () => {\n  tested = true;\n  safe = isEqual({ ["constructor"]: [] }, { ["constructor"]: [] });\n};\n\nexport const checkOrdinaryKey = () => {\n  tested = true;\n  safe = isEqual({ ["items"]: [] }, { ["items"]: [] });\n};\n\nexport const keepsContract = () => !tested || safe;\n',
    patch:
      "diff --git a/underscore-esm.js b/underscore-esm.js\n--- a/underscore-esm.js\n+++ b/underscore-esm.js\n@@ -435,7 +435,8 @@\n \n       // Objects with different constructors are not equivalent, but `Object`s or `Array`s\n       // from different frames are.\n-      var aCtor = a.constructor, bCtor = b.constructor;\n+      var aCtor = has$1(a, 'constructor') ? Object : a.constructor;\n+      var bCtor = has$1(b, 'constructor') ? Object : b.constructor;\n       if (aCtor !== bCtor && !(isFunction$1(aCtor) && aCtor instanceof aCtor &&\n                                isFunction$1(bCtor) && bCtor instanceof bCtor)\n           && ('constructor' in a && 'constructor' in b)) {\n",
  },
  {
    name: "fast-equals",
    version: "6.4.2",
    bundle: "node",
    entry: "src/index.ts",
    slug: "fast-equals-constructor",
    file: "src/comparator.ts",
    line: 156,
    project: "fast-equals",
    title: "fast-equals rejected equal records with a constructor field",
    summary: "`deepEqual({constructor: []}, {constructor: []})` returned false.",
    example:
      "The comparator uses `value.constructor` as the record's type. A record whose own `constructor` field holds an array is compared as that array's type, so two equal records compare unequal.",
    cause: comparisonFix,
    ...contract,
    record: getComparisonRecord("deepEqual", "./module.js"),
    model,
    patch: `diff --git a/src/comparator.ts b/src/comparator.ts
--- a/src/comparator.ts
+++ b/src/comparator.ts
@@ -153,7 +153,8 @@
       return false;
     }
\x20
-    const constructor = a.constructor;
+    const constructor = Object.prototype.hasOwnProperty.call(a, "constructor") ? Object : a.constructor;
+    const otherConstructor = Object.prototype.hasOwnProperty.call(b, "constructor") ? Object : b.constructor;
\x20
     // Checks are listed in order of commonality of use-case:
     //   1. Common complex object types (plain object, array)
@@ -166,7 +167,7 @@
\x20
     // Constructors should match, otherwise there is potential for false positives
     // between class and subclass or custom object and POJO.
-    if (constructor !== b.constructor) {
+    if (constructor !== otherConstructor) {
       return strictNullPrototypeComparison ? false : isNullPrototypeComparable(a, b) && areObjectsEqual(a, b, state);
     }
\x20
`,
  },
];
