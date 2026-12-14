import { parseCanonical } from "./security/canonical";

interface FuzzStudy {
  name: string;
  dependencies?: string[];
  compile?: { entry: string; outDir: string };
  bundle?: "node" | "browser";
  entry?: string;
  version: string;
  slug: string;
  file: string;
  line: number;
  project: string;
  title: string;
  summary: string;
  example: string;
  cause: string;
  action: string;
  observation: string;
  actual: boolean;
  expected: boolean;
  invariant: string;
  property: string;
  trace: string;
  states: number;
  record: string;
  model: string;
  patch: string;
}

interface FuzzRoot {
  bundle?: "node" | "browser";
  entry?: string;
  project: string;
  version: string;
  file: string;
  line: number;
  cause: string;
  patch: string;
  verb: string;
  record: (witness: string) => string;
}

const fingerprint = `const fingerprint = (value: unknown): string => {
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
};`;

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

const literal = (value: unknown): string => {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (Object.is(value, -0)) return "-0";
    return String(value);
  }
  if (typeof value === "bigint") return `${value}n`;
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    let text = "[";
    for (let index = 0; index < value.length; index++) {
      if (index > 0) text += ",";
      if (index in value) text += literal(value[index]);
    }
    if (value.length > 0 && !(value.length - 1 in value)) text += ",";
    return `${text}]`;
  }
  const entries = Object.entries(value).map(
    (entry) => `[${JSON.stringify(entry[0])}]: ${literal(entry[1])}`,
  );
  return `{${entries.join(",")}}`;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const copyRecord = (importLine: string, expression: string) => (witness: string) =>
  `${importLine}

${fingerprint}

const value = ${literal(parseCanonical(witness))};
const copy = ${expression};
console.log(JSON.stringify({ safe: fingerprint(copy) === fingerprint(value) }));`;

const compareRecord = (importName: string, specifier: string) => (witness: string) =>
  `import { ${importName} } from "${specifier}";

const value = ${literal(parseCanonical(witness))};
const copy = ${literal(parseCanonical(witness))};
console.log(JSON.stringify({ safe: ${importName}(value, copy) === true }));`;

const rfdcRecord = (factory: string) => (witness: string) =>
  `import createClone from "./package/index.js";

${fingerprint}

const clone = ${factory};
const value = ${literal(parseCanonical(witness))};
const copy = clone(value);
console.log(JSON.stringify({ safe: fingerprint(copy) === fingerprint(value) }));`;

const hashRecord = (witness: string) => {
  const parsed = parseCanonical(witness);
  const base = literal(isRecord(parsed) ? parsed.left : undefined);
  return `import hash from "./package/index.js";

const base = ${base};
const shared = { left: base, right: base };
const copied = { left: ${base}, right: ${base} };
console.log(JSON.stringify({ safe: hash(shared) === hash(copied) }));`;
};

const rfdcPatch = `diff --git a/index.js b/index.js
index a964561..b3fad64 100644
--- a/index.js
+++ b/index.js
@@ -1,6 +1,14 @@
 'use strict'
 module.exports = rfdc
\x20
+function setKey (o, k, v) {
+  if (k === '__proto__') {
+    Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true })
+  } else {
+    o[k] = v
+  }
+}
+
 function copyBuffer (cur) {
   if (cur instanceof Buffer) {
     return Buffer.from(cur)
@@ -29,7 +37,7 @@ function rfdc (opts) {
\x20
   function cloneArray (a, fn) {
     const keys = Object.keys(a)
-    const a2 = new Array(keys.length)
+    const a2 = new Array(a.length)
     for (let i = 0; i < keys.length; i++) {
       const k = keys[i]
       const cur = a[k]
@@ -57,13 +65,13 @@ function rfdc (opts) {
       if (Object.hasOwnProperty.call(o, k) === false) continue
       const cur = o[k]
       if (typeof cur !== 'object' || cur === null) {
-        o2[k] = cur
+        setKey(o2, k, cur)
       } else if (cur.constructor !== Object && (handler = constructorHandlers.get(cur.constructor))) {
-        o2[k] = handler(cur, clone)
+        setKey(o2, k, handler(cur, clone))
       } else if (ArrayBuffer.isView(cur)) {
-        o2[k] = copyBuffer(cur)
+        setKey(o2, k, copyBuffer(cur))
       } else {
-        o2[k] = clone(cur)
+        setKey(o2, k, clone(cur))
       }
     }
     return o2
@@ -79,13 +87,13 @@ function rfdc (opts) {
     for (const k in o) {
       const cur = o[k]
       if (typeof cur !== 'object' || cur === null) {
-        o2[k] = cur
+        setKey(o2, k, cur)
       } else if (cur.constructor !== Object && (handler = constructorHandlers.get(cur.constructor))) {
-        o2[k] = handler(cur, cloneProto)
+        setKey(o2, k, handler(cur, cloneProto))
       } else if (ArrayBuffer.isView(cur)) {
-        o2[k] = copyBuffer(cur)
+        setKey(o2, k, copyBuffer(cur))
       } else {
-        o2[k] = cloneProto(cur)
+        setKey(o2, k, cloneProto(cur))
       }
     }
     return o2
@@ -111,7 +119,7 @@ function rfdcCircles (opts) {
\x20
   function cloneArray (a, fn) {
     const keys = Object.keys(a)
-    const a2 = new Array(keys.length)
+    const a2 = new Array(a.length)
     for (let i = 0; i < keys.length; i++) {
       const k = keys[i]
       const cur = a[k]
@@ -146,17 +154,17 @@ function rfdcCircles (opts) {
       if (Object.hasOwnProperty.call(o, k) === false) continue
       const cur = o[k]
       if (typeof cur !== 'object' || cur === null) {
-        o2[k] = cur
+        setKey(o2, k, cur)
       } else if (cur.constructor !== Object && (handler = constructorHandlers.get(cur.constructor))) {
-        o2[k] = handler(cur, clone)
+        setKey(o2, k, handler(cur, clone))
       } else if (ArrayBuffer.isView(cur)) {
-        o2[k] = copyBuffer(cur)
+        setKey(o2, k, copyBuffer(cur))
       } else {
         const i = refs.indexOf(cur)
         if (i !== -1) {
           o2[k] = refsNew[i]
         } else {
-          o2[k] = clone(cur)
+          setKey(o2, k, clone(cur))
         }
       }
     }
@@ -177,17 +185,17 @@ function rfdcCircles (opts) {
     for (const k in o) {
       const cur = o[k]
       if (typeof cur !== 'object' || cur === null) {
-        o2[k] = cur
+        setKey(o2, k, cur)
       } else if (cur.constructor !== Object && (handler = constructorHandlers.get(cur.constructor))) {
-        o2[k] = handler(cur, cloneProto)
+        setKey(o2, k, handler(cur, cloneProto))
       } else if (ArrayBuffer.isView(cur)) {
-        o2[k] = copyBuffer(cur)
+        setKey(o2, k, copyBuffer(cur))
       } else {
         const i = refs.indexOf(cur)
         if (i !== -1) {
           o2[k] = refsNew[i]
         } else {
-          o2[k] = cloneProto(cur)
+          setKey(o2, k, cloneProto(cur))
         }
       }
     }
`;

const klonaPatch = `diff --git a/src/index.js b/src/index.js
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
`;

const lodashPatch = `diff --git a/lodash.js b/lodash.js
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
`;

const objectHashPatch = `diff --git a/index.js b/index.js
index 962bf62..a253186 100644
--- a/index.js
+++ b/index.js
@@ -187,7 +187,10 @@ function typeHasher(options, writeTo, context){
\x20
       //console.log("[DEBUG] Dispatch: ", value, "->", type, " -> ", "_" + type);
\x20
-      return this['_' + type](value);
+      var contextLength = context.length;
+      var result = this['_' + type](value);
+      context.length = contextLength;
+      return result;
     },
     _object: function(object) {
       var pattern = (/\\[object (.*)\\]/i);
`;

const dequalPatch = `diff --git a/src/index.js b/src/index.js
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
`;

const underscorePatch = `diff --git a/underscore-esm.js b/underscore-esm.js
--- a/underscore-esm.js
+++ b/underscore-esm.js
@@ -435,7 +435,8 @@
\x20
       // Objects with different constructors are not equivalent, but \`Object\`s or \`Array\`s
       // from different frames are.
-      var aCtor = a.constructor, bCtor = b.constructor;
+      var aCtor = has$1(a, 'constructor') ? Object : a.constructor;
+      var bCtor = has$1(b, 'constructor') ? Object : b.constructor;
       if (aCtor !== bCtor && !(isFunction$1(aCtor) && aCtor instanceof aCtor &&
                                isFunction$1(bCtor) && bCtor instanceof bCtor)
           && ('constructor' in a && 'constructor' in b)) {
`;

const fastEqualsPatch = `diff --git a/src/comparator.ts b/src/comparator.ts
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
`;

const roots: Record<string, FuzzRoot> = {
  "rfdc|clone": {
    project: "rfdc",
    version: "1.4.1",
    file: "index.js",
    line: 66,
    verb: "Cloning",
    cause:
      "The fix keeps the source array length and defines a `__proto__` key as an own property, so the copy keeps its holes and its prototype key.",
    patch: rfdcPatch,
    record: rfdcRecord("createClone()"),
  },
  "rfdc|cloneProto": {
    project: "rfdc",
    version: "1.4.1",
    file: "index.js",
    line: 85,
    verb: "Cloning",
    cause:
      "The fix keeps the source array length and defines a `__proto__` key as an own property on the prototype-preserving clone.",
    patch: rfdcPatch,
    record: rfdcRecord("createClone({ proto: true })"),
  },
  "rfdc|cloneCircles": {
    project: "rfdc",
    version: "1.4.1",
    file: "index.js",
    line: 160,
    verb: "Cloning",
    cause:
      "The fix keeps the source array length and defines a `__proto__` key as an own property on the circular-reference clone.",
    patch: rfdcPatch,
    record: rfdcRecord("createClone({ circles: true })"),
  },
  "klona|clone": {
    project: "klona",
    version: "2.0.6",
    file: "src/index.js",
    line: 33,
    verb: "Cloning",
    cause: "The fix copies only the indices that the source actually has, so holes stay holes.",
    patch: klonaPatch,
    record: copyRecord('import { klona } from "./package/src/index.js";', "klona(value)"),
  },
  "lodash|clone": {
    project: "Lodash",
    version: "4.17.21",
    file: "lodash.js",
    line: 2732,
    verb: "Cloning",
    cause: "The fix skips indices the source does not own, so a sparse array stays sparse.",
    patch: lodashPatch,
    record: copyRecord('import lodash from "./package/lodash.js";', "lodash.cloneDeep(value)"),
  },
  "dequal|isEqual": {
    project: "dequal",
    version: "2.0.3",
    file: "src/index.js",
    line: 13,
    verb: "Comparing",
    cause:
      "The fix reads an own `constructor` key as data, so two records that carry that field compare by value.",
    patch: dequalPatch,
    record: compareRecord("dequal", "./package/src/index.js"),
  },
  "underscore|isEqual": {
    bundle: "node",
    entry: "underscore-esm.js",
    project: "underscore",
    version: "1.13.8",
    file: "underscore-esm.js",
    line: 438,
    verb: "Comparing",
    cause:
      "The fix reads an own `constructor` key as data, so two records that carry that field compare by value.",
    patch: underscorePatch,
    record: compareRecord("isEqual", "./module.js"),
  },
  "fast-equals|isEqual": {
    bundle: "node",
    entry: "src/index.ts",
    project: "fast-equals",
    version: "6.4.2",
    file: "src/comparator.ts",
    line: 156,
    verb: "Comparing",
    cause:
      "The fix reads an own `constructor` key as data, so two records that carry that field compare by value.",
    patch: fastEqualsPatch,
    record: compareRecord("deepEqual", "./module.js"),
  },
  "object-hash|hash": {
    project: "object-hash",
    version: "2.2.0",
    file: "index.js",
    line: 190,
    verb: "Hashing",
    cause:
      "The fix restores the hash context after each dispatch, so a subtree that the value shares with another key hashes the same as a freshly copied one.",
    patch: objectHashPatch,
    record: hashRecord,
  },
};

export const NPM_FUZZ_STUDIES: FuzzStudy[] = [];
interface Representative {
  root: string;
  slug: string;
  witness: string;
  title: string;
  summary: string;
  example: string;
}

const representatives: Representative[] = [
  {
    root: "klona|clone",
    slug: "klona-holes",
    witness: "array:[hole]",
    title: "klona filled a sparse array's hole with undefined",
    summary: "`klona([,])` returned a copy whose hole was an own `undefined`.",
    example:
      "klona copies an array by walking every index and assigning it, so a hole becomes an own `undefined`. A caller that checks `index in copy`, or serializes the copy, sees a different array than the source.",
  },
  {
    root: "lodash|clone",
    slug: "lodash-holes",
    witness: "array:[hole]",
    title: "cloneDeep filled a sparse array's hole with undefined",
    summary: "`cloneDeep([,])` returned a copy whose hole was an own `undefined`.",
    example:
      "Lodash's deep clone iterates every index of an array and assigns the value, so a hole becomes an own `undefined`. A sparse array that a caller relies on, such as one built by `delete`, comes back dense.",
  },
  {
    root: "dequal|isEqual",
    slug: "dequal-constructor",
    witness: 'object:{"constructor":array:[]}',
    title: "dequal compared a record with a constructor field unequal to its copy",
    summary: "`dequal({constructor: []}, {constructor: []})` returned false.",
    example:
      "The comparator reads `value.constructor` to choose a strategy. When the record carries its own `constructor` field, that field shadows the prototype's, so two equal records compare unequal. A cache or a dedupe pass then treats equal payloads as different.",
  },
  {
    root: "underscore|isEqual",
    slug: "underscore-constructor",
    witness: 'object:{"constructor":array:[]}',
    title: "underscore.isEqual rejected equal records with a constructor field",
    summary: "`isEqual({constructor: []}, {constructor: []})` returned false.",
    example:
      "The comparator compares `a.constructor` with `b.constructor`. When `constructor` is a data field holding an object, the two fields are different objects and the records compare unequal, so equal payloads take different paths.",
  },
  {
    root: "fast-equals|isEqual",
    slug: "fast-equals-constructor",
    witness: 'object:{"constructor":array:[]}',
    title: "fast-equals rejected equal records with a constructor field",
    summary: "`deepEqual({constructor: []}, {constructor: []})` returned false.",
    example:
      "The comparator uses `value.constructor` as the record's type. A record whose own `constructor` field holds an array is compared as that array's type, so two equal records compare unequal.",
  },
];

for (const representative of representatives) {
  const root = roots[representative.root];
  if (!root) throw new Error(`Unknown fuzz root: ${representative.root}`);
  NPM_FUZZ_STUDIES.push({
    name: representative.root.split("|")[0],
    version: root.version,
    bundle: root.bundle,
    entry: root.entry,
    slug: representative.slug,
    file: root.file,
    line: root.line,
    project: root.project,
    title: representative.title,
    summary: representative.summary,
    example: representative.example,
    cause: root.cause,
    action: "check()",
    observation: "safe",
    actual: false,
    expected: true,
    invariant: "keepsContract",
    property:
      "The model runs the package on the representative input and reads whether the result kept the value's content. The invariant `keepsContract` requires it to.",
    trace,
    states: 2,
    record: root.record(representative.witness),
    model,
    patch: root.patch,
  });
}
