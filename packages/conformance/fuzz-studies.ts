import findings from "./security/findings.json";
import { parseCanonical } from "./security/canonical";

interface FuzzStudy {
  name: string;
  bundle?: "node" | "browser";
  entry?: string;
  dependencies?: string[];
  compile?: { entry: string; outDir: string };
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
  mechanism: (input: string) => string;
  record: (input: string) => string;
  verb: string;
}

const fingerprint = `const fingerprint = (value: unknown): string => {
  if (value === null) return "null";
  if (value === undefined) return "undefined";
  if (typeof value === "number")
    return Number.isNaN(value) ? "NaN" : Object.is(value, -0) ? "-0" : String(value);
  if (typeof value === "bigint") return value + "n";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "boolean") return String(value);
  if (Array.isArray(value)) {
    const parts: string[] = [];
    for (let index = 0; index < value.length; index++)
      parts.push(index in value ? fingerprint(value[index]) : "hole");
    return "[" + parts.join(",") + "]";
  }
  return "{" + Object.keys(value)
    .sort()
    .map((key) => JSON.stringify(key) + ":" + fingerprint((value as Record<string, unknown>)[key]))
    .join(",") + "}";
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

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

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
  const record = isRecord(value) ? value : {};
  const entries = Object.keys(record).map(
    (key) => `[${JSON.stringify(key)}]: ${literal(record[key])}`,
  );
  return `{${entries.join(",")}}`;
};

const rfdc: FuzzRoot = {
  project: "rfdc",
  version: "1.4.1",
  file: "index.js",
  line: 66,
  verb: "Cloning",
  cause:
    "The fix keeps the source array length and defines a `__proto__` key as an own property, so the copy keeps its holes and its prototype key.",
  mechanism: (input: string) =>
    input.includes('"__proto__"') ? "prototype key" : input.includes("hole") ? "sparse hole" : "copy",
  patch: `diff --git a/index.js b/index.js
index a964561..423948a 100644
--- a/index.js
+++ b/index.js
@@ -27,9 +27,17 @@ function rfdc (opts) {
\x20
   return opts.proto ? cloneProto : clone
\x20
+  function setKey (o, k, v) {
+    if (k === '__proto__') {
+      Object.defineProperty(o, k, { value: v, enumerable: true, writable: true, configurable: true })
+    } else {
+      o[k] = v
+    }
+  }
+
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
`,
  record: (input: string) => `import createClone from "./package/index.js";

${fingerprint}

const clone = createClone();
const value = ${literal(parseCanonical(input))};
const copy = clone(value);
console.log(JSON.stringify({ safe: fingerprint(copy) === fingerprint(value) }));`,
};

const objectHash: FuzzRoot = {
  project: "object-hash",
  version: "2.2.0",
  file: "index.js",
  line: 190,
  verb: "Hashing",
  cause:
    "The fix restores the hash context after each dispatch, so a subtree that the value shares with another key hashes the same as a freshly copied one.",
  mechanism: () => "shared subtree",
  patch: `diff --git a/index.js b/index.js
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
`,
  record: (input: string) => {
    const parsed = parseCanonical(input);
    const base = literal(isRecord(parsed) ? parsed.left : undefined);
    return `import hash from "./package/index.js";

const base = ${base};
const shared = { left: base, right: base };
const copied = { left: ${base}, right: ${base} };
console.log(JSON.stringify({ safe: hash(shared) === hash(copied) }));`;
  },
};


const compareRecord = (importName: string, specifier: string, input: string) => `import { ${importName} } from "${specifier}";

const value = ${literal(parseCanonical(input))};
const copy = ${literal(parseCanonical(input))};
console.log(JSON.stringify({ safe: ${importName}(value, copy) === true }));`;

const dequal: FuzzRoot = {
  project: "dequal",
  version: "2.0.3",
  file: "src/index.js",
  line: 13,
  verb: "Comparing",
  cause:
    "The fix reads an own `constructor` key as data, so two records that carry that field compare by value.",
  mechanism: () => "constructor key",
  patch: `diff --git a/src/index.js b/src/index.js
--- a/src/index.js
+++ b/src/index.js
@@ -10,7 +10,7 @@
 	var ctor, len, tmp;
 	if (foo === bar) return true;
\x20
-	if (foo && bar && (ctor=foo.constructor) === bar.constructor) {
+	if (foo && bar && (ctor=has.call(foo, 'constructor') ? Object : foo.constructor) === (has.call(bar, 'constructor') ? Object : bar.constructor)) {
 		if (ctor === Date) return foo.getTime() === bar.getTime();
 		if (ctor === RegExp) return foo.toString() === bar.toString();
\x20
`,
  record: (input: string) => compareRecord("dequal", "./package/src/index.js", input),
};

const underscore: FuzzRoot = {
  bundle: "node",
  entry: "underscore-esm.js",
  project: "underscore",
  version: "1.13.8",
  file: "underscore-esm.js",
  line: 438,
  verb: "Comparing",
  cause:
    "The fix reads an own `constructor` key as data, so two records that carry that field compare by value.",
  mechanism: () => "constructor key",
  patch: `diff --git a/underscore-esm.js b/underscore-esm.js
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
`,
  record: (input: string) => compareRecord("isEqual", "./module.js", input),
};

const fastEquals: FuzzRoot = {
  bundle: "node",
  entry: "src/index.ts",
  project: "fast-equals",
  version: "6.4.2",
  file: "src/comparator.ts",
  line: 156,
  verb: "Comparing",
  cause:
    "The fix reads an own `constructor` key as data, so two records that carry that field compare by value.",
  mechanism: () => "constructor key",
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
  record: (input: string) => compareRecord("deepEqual", "./module.js", input),
};

const roots: Record<string, FuzzRoot> = {
  rfdc,
  "object-hash": objectHash,
  dequal,
  underscore,
  "fast-equals": fastEquals,
};

const short = (text: string) => (text.length > 72 ? `${text.slice(0, 69)}...` : text);

export const NPM_FUZZ_STUDIES: FuzzStudy[] = [];
for (const [index, finding] of findings.entries()) {
  const root = roots[finding.pkg];
  if (!root) continue;
  const mechanism = root.mechanism(finding.input);
  NPM_FUZZ_STUDIES.push({
    name: finding.pkg,
    version: root.version,
    bundle: root.bundle,
    entry: root.entry,
    slug: `${finding.pkg}-fuzz-${index}`,
    file: root.file,
    line: root.line,
    project: root.project,
    title: `${root.verb} a value with a ${mechanism} changed it (${index})`,
    summary: `${short(finding.input)} became ${short(finding.actual)}.`,
    example: `${root.verb} \`${short(finding.input)}\` gave \`${short(finding.actual)}\`. The package's own contract with the caller is that the result keeps the value's content, so a caller that trusts the copy sees different data.`,
    cause: root.cause,
    action: "check()",
    observation: "safe",
    actual: false,
    expected: true,
    invariant: "keepsContract",
    property:
      "The model runs the package on the recorded witness and reads whether the result kept the value's content. The invariant `keepsContract` requires it to.",
    trace,
    states: 2,
    record: root.record(finding.input),
    model,
    patch: root.patch,
  });
}
