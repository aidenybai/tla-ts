export const NPM_STUDIES = [
  {
    name: "eventemitter3",
    version: "5.0.4",
    file: "index.js",
    line: 198,
    project: "EventEmitter3",
    title: "A once listener ran twice in EventEmitter3",
    summary:
      "When a listener emitted the same event again, a second `once()` listener ran in both calls.",
    example:
      "Two listeners subscribed to `ready` with `once()`. The first emitted `ready` again. The nested call removed the second listener from the emitter, but the outer loop still held the original list. It called the second listener again.",
    cause:
      "The fix marks each registration before invoking it. When the outer loop resumes, it skips any one-time listener that already ran.",
    action: "emit(true, false)",
    observation: "calls",
    actual: 2,
    expected: 1,
    invariant: "runsOnce",
    property:
      "`emit` tries both a single emission and a nested emission, with and without a third listener. `runsOnce` says the second listener must run exactly once in all four cases.",
    trace: String.raw`State 1: <Initial predicate>
/\ calls = 0
/\ didEmit = FALSE

State 2: <emit(TRUE,FALSE)>
/\ calls = 2
/\ didEmit = TRUE`,
    states: 2,
    model: `import EventEmitter from "./package/index.js";

let calls = 0;
let didEmit = false;

export const emit = (isNested: boolean, hasExtraListener: boolean) => {
  calls = 0;
  const bus = new EventEmitter();
  bus.once("ready", () => {
    if (isNested) bus.emit("ready");
  });
  bus.once("ready", () => { calls++; });
  if (hasExtraListener) bus.on("ready", () => {});
  bus.emit("ready");
  didEmit = true;
};

export const runsOnce = () => !didEmit || calls === 1;`,
    patch: `diff --git a/index.js b/index.js
index 6ea485c..766c3a3 100644
--- a/index.js
+++ b/index.js
@@ -175,5 +175,8 @@ EventEmitter.prototype.emit = function emit(event, a1, a2, a3, a4, a5) {
\x20
   if (listeners.fn) {
-    if (listeners.once) this.removeListener(event, listeners.fn, undefined, true);
+    if (listeners.once) {
+      listeners.fired = true;
+      this.removeListener(event, listeners.fn, undefined, true);
+    }
\x20
     switch (len) {
@@ -196,5 +199,9 @@ EventEmitter.prototype.emit = function emit(event, a1, a2, a3, a4, a5) {
\x20
     for (i = 0; i < length; i++) {
-      if (listeners[i].once) this.removeListener(event, listeners[i].fn, undefined, true);
+      if (listeners[i].once) {
+        if (listeners[i].fired) continue;
+        listeners[i].fired = true;
+        this.removeListener(event, listeners[i].fn, undefined, true);
+      }
\x20
       switch (len) {
`,
  },
  {
    name: "nanoevents",
    version: "10.0.0",
    file: "index.js",
    line: 15,
    project: "Nano Events",
    title: "Unbinding one listener removed two in Nano Events",
    summary:
      "Registering a callback twice and unbinding the second registration left the first one silent.",
    example:
      "Each call to `on()` returns a function that removes that subscription. When the same callback subscribed twice, the second unbind function filtered out every copy. The next event reached neither subscription.",
    cause:
      "The fix wraps the callback once per subscription. The unbind function removes only its own wrapper.",
    action: "listen(true)",
    observation: "calls",
    actual: 0,
    expected: 1,
    invariant: "keepsFirst",
    property:
      "`listen` registers a callback. It either emits the event immediately or adds and removes a second registration first. `keepsFirst` checks that the original callback runs once.",
    trace: String.raw`State 1: <Initial predicate>
/\ calls = 0
/\ didEmit = FALSE

State 2: <listen(TRUE)>
/\ calls = 0
/\ didEmit = TRUE`,
    states: 2,
    model: `import { createNanoEvents } from "./package/index.js";

let calls = 0;
let didEmit = false;

export const listen = (shouldRepeat: boolean) => {
  calls = 0;
  const bus = createNanoEvents();
  const count = () => { calls++; };
  bus.on("ready", count);
  if (shouldRepeat) {
    const unbind = bus.on("ready", count);
    unbind();
  }
  bus.emit("ready");
  didEmit = true;
};

export const keepsFirst = () => !didEmit || calls === 1;`,
    patch: `diff --git a/index.js b/index.js
index 7f891d8..a1705a5 100644
--- a/index.js
+++ b/index.js
@@ -13,7 +13,8 @@ export let createNanoEvents = () => ({
   events: {},
   on(event, cb) {
-    ;(this.events[event] ||= []).push(cb)
+    let listener = (...args) => cb(...args)
+    ;(this.events[event] ||= []).push(listener)
     return () => {
-      this.events[event] = this.events[event]?.filter(i => cb !== i)
+      this.events[event] = this.events[event]?.filter(i => listener !== i)
     }
   }
`,
  },
  {
    name: "dequal",
    version: "2.0.3",
    file: "src/index.js",
    line: 49,
    project: "dequal",
    title: "Different map keys compared equal in dequal",
    summary: "Two maps with different keys compared equal when both stored `undefined`.",
    example:
      "One map stored `undefined` at key 1. Another stored it at key 0. A lookup for key 1 in the second map returned `undefined`, just as it would for a stored value. The maps compared equal.",
    cause:
      "The fix calls `has()` before comparing values. A missing key now makes the maps unequal.",
    action: "compare(1, 0)",
    observation: "isEqual",
    actual: true,
    expected: false,
    invariant: "keysAgree",
    property:
      "`compare` puts one entry in each map. It picks key 0 or 1 independently and always stores `undefined`. `keysAgree` checks that the maps compare equal exactly when their keys match.",
    trace: String.raw`State 1: <Initial predicate>
/\ isEqual = FALSE
/\ hasSameKey = FALSE

State 2: <compare(1,0)>
/\ isEqual = TRUE
/\ hasSameKey = FALSE`,
    states: 2,
    model: `import { dequal } from "./package/src/index.js";

let isEqual = false;
let hasSameKey = false;

export const compare = (left: 0 | 1, right: 0 | 1) => {
  hasSameKey = left === right;
  isEqual = dequal(new Map([[left, undefined]]), new Map([[right, undefined]]));
};

export const keysAgree = () => isEqual === hasSameKey;`,
    patch: `diff --git a/src/index.js b/src/index.js
index d0b1e2d..80233e2 100644
--- a/src/index.js
+++ b/src/index.js
@@ -47,5 +47,5 @@ export function dequal(foo, bar) {
 \t\t\t\t\tif (!tmp) return false;
 \t\t\t\t}
-\t\t\t\tif (!dequal(len[1], bar.get(tmp))) {
+\t\t\t\tif (!bar.has(tmp) || !dequal(len[1], bar.get(tmp))) {
 \t\t\t\t\treturn false;
 \t\t\t\t}
`,
  },
  {
    name: "ramda",
    version: "0.32.0",
    file: "source/internal/_equals.js",
    line: 29,
    project: "Ramda",
    title: "Swapping two sets changed the result in Ramda",
    summary:
      "`equals(a, b)` returned `false` and `equals(b, a)` returned `true` for the same two sets.",
    example:
      "One set held objects with IDs 0 and 1. A second set held two distinct objects with ID 0. Both of those objects matched the same element in the first set. In the other direction, the object with ID 1 had no match.",
    cause:
      "The fix removes each match from a temporary array. The next comparison has to find a different element.",
    action: "compare(1, 0)",
    observation: "[isForwardEqual, isReverseEqual]",
    actual: [false, true],
    expected: [false, false],
    invariant: "isSymmetric",
    property:
      "`compare` builds two sets, each with one object whose ID is 0 and another whose ID is 0 or 1. `isSymmetric` compares the results of calling `equals` in both directions.",
    trace: String.raw`State 1: <Initial predicate>
/\ isForwardEqual = FALSE
/\ isReverseEqual = FALSE

State 2: <compare(1,0)>
/\ isForwardEqual = FALSE
/\ isReverseEqual = TRUE`,
    states: 3,
    model: `import equals from "./package/source/equals.js";

let isForwardEqual = false;
let isReverseEqual = false;

export const compare = (first: 0 | 1, second: 0 | 1) => {
  const left = new Set([{ id: 0 }, { id: first }]);
  const right = new Set([{ id: 0 }, { id: second }]);
  isForwardEqual = equals(left, right);
  isReverseEqual = equals(right, left);
};

export const isSymmetric = () => isForwardEqual === isReverseEqual;`,
    patch: `diff --git a/source/internal/_equals.js b/source/internal/_equals.js
index 5c29f75..cb3726d 100644
--- a/source/internal/_equals.js
+++ b/source/internal/_equals.js
@@ -1,4 +1,3 @@
 import _arrayFromIterator from './_arrayFromIterator.js';
-import _includesWith from './_includesWith.js';
 import _functionName from './_functionName.js';
 import _has from './_has.js';
@@ -26,8 +25,15 @@ function _uniqContentEquals(aIterator, bIterator, stackA, stackB) {
   }
\x20
-  // if *a* array contains any element that is not included in *b*
-  return !_includesWith(function(b, aItem) {
-    return !_includesWith(eq, aItem, b);
-  }, b, a);
+  for (var i = 0; i < a.length; i++) {
+    var j = 0;
+    while (j < b.length && !eq(a[i], b[j])) {
+      j++;
+    }
+    if (j === b.length) {
+      return false;
+    }
+    b.splice(j, 1);
+  }
+  return true;
 }
\x20
`,
  },
  {
    name: "rfdc",
    version: "1.4.1",
    file: "index.js",
    line: 32,
    project: "rfdc",
    title: "Cloning a sparse array changed its length in rfdc",
    summary: "Cloning `new Array(1)` returned an array of length 0.",
    example:
      "`new Array(1)` has length 1 and no indexed properties. The clone used the number of enumerable keys as its length, so the empty slot disappeared. The path for circular references made the same mistake.",
    cause:
      "Both cloning paths allocate the copy with the source array's length. Copying only existing keys then preserves the holes.",
    action: "clone(1, false)",
    observation: "copyLength",
    actual: 0,
    expected: 1,
    invariant: "keepsLength",
    property:
      "`clone` copies arrays with zero, one or two empty slots. It runs each case with circular reference tracking on and off. `keepsLength` compares the lengths of the source and copy.",
    trace: String.raw`State 1: <Initial predicate>
/\ length = 0
/\ copyLength = 0

State 2: <clone(1,FALSE)>
/\ length = 1
/\ copyLength = 0`,
    states: 3,
    model: `import rfdc from "./package/index.js";

let length = 0;
let copyLength = 0;

export const clone = (size: 0 | 1 | 2, circles: boolean) => {
  length = size;
  copyLength = rfdc({ circles })(new Array(size)).length;
};

export const keepsLength = () => copyLength === length;`,
    patch: `diff --git a/index.js b/index.js
index a964561..0541f86 100644
--- a/index.js
+++ b/index.js
@@ -30,5 +30,5 @@ function rfdc (opts) {
   function cloneArray (a, fn) {
     const keys = Object.keys(a)
-    const a2 = new Array(keys.length)
+    const a2 = new Array(a.length)
     for (let i = 0; i < keys.length; i++) {
       const k = keys[i]
@@ -112,5 +112,5 @@ function rfdcCircles (opts) {
   function cloneArray (a, fn) {
     const keys = Object.keys(a)
-    const a2 = new Array(keys.length)
+    const a2 = new Array(a.length)
     for (let i = 0; i < keys.length; i++) {
       const k = keys[i]
`,
  },
  {
    name: "fast-json-stable-stringify",
    version: "2.1.0",
    file: "index.js",
    line: 21,
    project: "fast-json-stable-stringify",
    title: "toJSON lost its key in fast-json-stable-stringify",
    summary:
      "The serializer called `toJSON()` without the property name, so a method that returned its key made the property disappear.",
    example:
      'An object under the key `a` defined `toJSON(key)` to return its key. `JSON.stringify()` produced `{"a":"a"}`. The stable serializer omitted the argument, received `undefined` and produced `{}`.',
    cause:
      "The fix passes the property name to `toJSON()`. An array element receives its index as a string. The root receives an empty string.",
    action: 'serialize("a")',
    observation: "serialized",
    actual: "{}",
    expected: '{"a":"a"}',
    invariant: "passesKey",
    property:
      "`serialize` puts the object at the root, under a property or in an array. `passesKey` compares each result with `JSON.stringify()`.",
    trace: String.raw`State 1: <Initial predicate>
/\ serialized = ""
/\ expected = ""

State 2: <serialize("a")>
/\ serialized = "{}"
/\ expected = "{\"a\":\"a\"}"`,
    states: 4,
    model: `import stringify from "./package/index.js";

let serialized = "";
let expected = "";

export const serialize = (key: "a" | "b" | "root") => {
  const item = { toJSON: (name: string) => name };
  const value = key === "a" ? { a: item } : key === "b" ? [item] : item;
  expected = JSON.stringify(value);
  serialized = stringify(value);
};

export const passesKey = () => serialized === expected;`,
    patch: `diff --git a/index.js b/index.js
index c44e6a4..937ebdd 100644
--- a/index.js
+++ b/index.js
@@ -17,7 +17,7 @@ module.exports = function (data, opts) {
\x20
     var seen = [];
-    return (function stringify (node) {
+    return (function stringify (node, parentKey) {
         if (node && node.toJSON && typeof node.toJSON === 'function') {
-            node = node.toJSON();
+            node = node.toJSON(parentKey);
         }
\x20
@@ -31,5 +31,5 @@ module.exports = function (data, opts) {
             for (i = 0; i < node.length; i++) {
                 if (i) out += ',';
-                out += stringify(node[i]) || 'null';
+                out += stringify(node[i], String(i)) || 'null';
             }
             return out + ']';
@@ -48,5 +48,5 @@ module.exports = function (data, opts) {
         for (i = 0; i < keys.length; i++) {
             var key = keys[i];
-            var value = stringify(node[key]);
+            var value = stringify(node[key], key);
\x20
             if (!value) continue;
@@ -56,4 +56,4 @@ module.exports = function (data, opts) {
         seen.splice(seenIndex, 1);
         return '{' + out + '}';
-    })(data);
+    })(data, '');
 };
`,
  },
  {
    name: "flatted",
    version: "3.6.1",
    file: "esm/index.js",
    line: 44,
    project: "flatted",
    title: "A reviver left a deleted key in flatted",
    summary: "When a reviver returned `undefined`, `Object.keys()` still listed the property.",
    example:
      "A reviver returned `undefined` for the key `drop`. `JSON.parse()` would delete the property. The flatted parser assigned `undefined` to it, so the key still appeared in `Object.keys()`.",
    cause:
      "The fix deletes the property when the reviver returns `undefined`. It does the same when the parser resolves a reference later.",
    action: "revive(false)",
    observation: "hasKey",
    actual: true,
    expected: false,
    invariant: "removesKey",
    property:
      "`revive` round-trips a property that holds either a number or a nested object. `removesKey` checks that the result no longer has the key.",
    trace: String.raw`State 1: <Initial predicate>
hasKey = FALSE

State 2: <revive(FALSE)>
hasKey = TRUE`,
    states: 1,
    model: `import { parse, stringify } from "./package/esm/index.js";

let hasKey = false;

export const revive = (isNested: boolean) => {
  const value = { drop: isNested ? {} : 1 };
  const result = parse(stringify(value), (key, item) => key === "drop" ? undefined : item);
  hasKey = "drop" in result;
};

export const removesKey = () => !hasKey;`,
    patch: `diff --git a/esm/index.js b/esm/index.js
index f9ab174..816f8b4 100644
--- a/esm/index.js
+++ b/esm/index.js
@@ -27,4 +27,10 @@ const box = value => {
 };
\x20
+const reviveProperty = (reviver, holder, key, value) => {
+  const result = reviver.call(holder, key, value);
+  if (result === undefined) delete holder[key];
+  else holder[key] = result;
+};
+
 const resolver = (input, lazy, parsed, $) => output => {
   for (let ke = keys(output), {length} = ke, y = 0; y < length; y++) {
@@ -39,8 +45,8 @@ const resolver = (input, lazy, parsed, $) => output => {
       }
       else
-        output[k] = $.call(output, k, tmp);
+        reviveProperty($, output, k, tmp);
     }
     else if (output[k] !== ignore)
-      output[k] = $.call(output, k, value);
+      reviveProperty($, output, k, value);
   }
   return output;
@@ -81,5 +87,5 @@ export const parse = (text, reviver) => {
     while (i--) {
       const {o, k, r} = lazy[i];
-      o[k] = $.call(o, k, r);
+      reviveProperty($, o, k, r);
     }
   }
`,
  },
  {
    name: "json-schema-traverse",
    version: "1.0.0",
    file: "index.js",
    line: 83,
    project: "json-schema-traverse",
    title: "A slash split a key in json-schema-traverse",
    summary:
      "The visitor reported `/a/b` for a single key named `a/b`. Its JSON Pointer should be `/a~1b`.",
    example:
      "With `allKeys` enabled, the visitor reached a child named `a/b`. It appended the name directly to the path. A reader following `/a/b` would look for a child `b` inside `a`.",
    cause:
      "The fix uses the same escaping function for custom keywords and names under `properties`. It writes `~1` for a slash and `~0` for a tilde.",
    action: 'visit("a/b")',
    observation: "pointer",
    actual: "/a/b",
    expected: "/a~1b",
    invariant: "escapesPointer",
    property:
      "`visit` tries the names `name`, `a/b` and `a~b`. `escapesPointer` checks the JSON Pointer passed to the visitor for each name.",
    trace: String.raw`State 1: <Initial predicate>
/\ pointer = ""
/\ expected = ""

State 2: <visit("a/b")>
/\ pointer = "/a/b"
/\ expected = "/a~1b"`,
    states: 6,
    model: `import traverse from "./package/index.js";

let pointer = "";
let expected = "";

export const visit = (key: "name" | "a/b" | "a~b") => {
  expected = key === "name" ? "/name" : key === "a/b" ? "/a~1b" : "/a~0b";
  traverse({ [key]: {} }, { allKeys: true }, (_schema: unknown, path: string) => {
    pointer = path;
  });
};

export const escapesPointer = () => pointer === expected;`,
    patch: `diff --git a/index.js b/index.js
index e521bfa..554546c 100644
--- a/index.js
+++ b/index.js
@@ -81,5 +81,5 @@ function _traverse(opts, pre, post, schema, jsonPtr, rootSchema, parentJsonPtr,
         }
       } else if (key in traverse.keywords || (opts.allKeys && !(key in traverse.skipKeywords))) {
-        _traverse(opts, pre, post, sch, jsonPtr + '/' + key, rootSchema, jsonPtr, key, schema);
+        _traverse(opts, pre, post, sch, jsonPtr + '/' + escapeJsonPtr(key), rootSchema, jsonPtr, key, schema);
       }
     }
`,
  },
  {
    name: "semver",
    version: "7.8.6",
    file: "internal/identifiers.js",
    line: 13,
    project: "semver",
    title: "Consecutive prereleases compared equal in semver",
    summary: "The numeric identifiers `9007199254740992` and `9007199254740993` compared equal.",
    example:
      "The prerelease `1.0.0-9007199254740993` should sort after `1.0.0-9007199254740992`. Converting both numeric identifiers to JavaScript numbers rounded them to the same value, so the comparator returned 0.",
    cause:
      "The fix removes leading zeros and compares digit counts. For identifiers of equal length, comparing the digits as strings gives their numeric order.",
    action: 'compareNext("900719925474099")',
    observation: "order",
    actual: 0,
    expected: -1,
    invariant: "ordersNumbers",
    property:
      "`compareNext` appends 2 and 3 to the same decimal prefix. It tries a short prefix and one that exceeds the safe integer range. `ordersNumbers` checks that the smaller prerelease sorts first.",
    trace: String.raw`State 1: <Initial predicate>
order = -1

State 2: <compareNext("900719925474099")>
order = 0`,
    states: 3,
    model: `import compare from "./package/functions/compare.js";

let order = -1;

export const compareNext = (prefix: "1" | "900719925474099") => {
  order = compare("1.0.0-" + prefix + "2", "1.0.0-" + prefix + "3");
};

export const ordersNumbers = () => order < 0;`,
    patch: `diff --git a/internal/identifiers.js b/internal/identifiers.js
index d053472..3f18d84 100644
--- a/internal/identifiers.js
+++ b/internal/identifiers.js
@@ -11,6 +11,9 @@ const compareIdentifiers = (a, b) => {
\x20
   if (anum && bnum) {
-    a = +a
-    b = +b
+    a = String(a).replace(/^0+(?=\\d)/, '')
+    b = String(b).replace(/^0+(?=\\d)/, '')
+    if (a.length !== b.length) {
+      return a.length < b.length ? -1 : 1
+    }
   }
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/isExists/index.ts",
    line: 26,
    project: "date-fns",
    title: "isExists rejected January 1 in date-fns",
    summary:
      "`isExists(1, 0, 1)` returned `false` because the date constructor changed year 1 to 1901.",
    example:
      "`isExists` constructs a date and compares the result with the requested year, month and day. The `Date` constructor adds 1900 to years from 0 through 99. When asked about January 1 in year 1, the function compared 1901 with 1 and rejected the date.",
    cause:
      "The fix sets the year, month and day together with `setFullYear()`, which preserves the supplied year.",
    action: "checkJanuary(1)",
    observation: "doesExist",
    actual: false,
    expected: true,
    invariant: "hasJanuaryFirst",
    property:
      "`checkJanuary` calls `isExists` for January 1 in years 1, 99, 100 and 2000. `hasJanuaryFirst` checks that the date exists in each year.",
    trace: String.raw`State 1: <Initial predicate>
doesExist = TRUE

State 2: <checkJanuary(1)>
doesExist = FALSE`,
    states: 1,
    bundle: "browser",
    model: `import { isExists } from "./module.js";

let doesExist = true;

export const checkJanuary = (year: 1 | 99 | 100 | 2000) => {
  doesExist = isExists(year, 0, 1);
};

export const hasJanuaryFirst = () => doesExist;`,
    patch: `diff --git a/pkgs/core/src/isExists/index.ts b/pkgs/core/src/isExists/index.ts
index 03dc517..cf5a22a 100644
--- a/pkgs/core/src/isExists/index.ts
+++ b/pkgs/core/src/isExists/index.ts
@@ -24,5 +24,6 @@
  */
 export function isExists(year: number, month: number, day: number): boolean {
-  const date = new Date(year, month, day);
+  const date = new Date(0);
+  date.setFullYear(year, month, day);
   return (
     date.getFullYear() === year &&
`,
  },
  {
    name: "ms",
    version: "2.1.3",
    file: "index.js",
    line: 160,
    project: "ms",
    title: "Rounding a duration left a plural unit in ms",
    summary: "The long format rounded −1,500 milliseconds to `-1 seconds`.",
    example:
      "`Math.round(-1.5)` returns −1. The formatter chose the unit from the absolute duration before rounding. At exactly −1,500 milliseconds, it chose the plural and printed `-1 seconds`.",
    cause: "The fix rounds once and uses that count for both the number and the unit.",
    action: "format(-1500)",
    observation: "text",
    actual: "-1 seconds",
    expected: "-1 second",
    invariant: "agreesWithCount",
    property:
      "`format` tries −1,501, −1,500, −1,499 and 1,500 milliseconds. `agreesWithCount` reads the printed number and checks that only 1 and −1 take the singular.",
    trace: String.raw`State 1: <Initial predicate>
text = ""

State 2: <format(-1500)>
text = "-1 seconds"`,
    states: 4,
    model: `import ms from "./package/index.js";

let text = "";

export const format = (duration: -1501 | -1500 | -1499 | 1500) => {
  text = ms(duration, { long: true });
};

export const agreesWithCount = () => {
  if (text === "") return true;
  const count = Number(text.split(" ")[0]);
  return text.endsWith(Math.abs(count) === 1 ? " second" : " seconds");
};`,
    patch: `diff --git a/index.js b/index.js
index ea734fb..c7486e8 100644
--- a/index.js
+++ b/index.js
@@ -139,14 +139,14 @@ function fmtLong(ms) {
   var msAbs = Math.abs(ms);
   if (msAbs >= d) {
-    return plural(ms, msAbs, d, 'day');
+    return plural(ms, d, 'day');
   }
   if (msAbs >= h) {
-    return plural(ms, msAbs, h, 'hour');
+    return plural(ms, h, 'hour');
   }
   if (msAbs >= m) {
-    return plural(ms, msAbs, m, 'minute');
+    return plural(ms, m, 'minute');
   }
   if (msAbs >= s) {
-    return plural(ms, msAbs, s, 'second');
+    return plural(ms, s, 'second');
   }
   return ms + ' ms';
@@ -157,6 +157,6 @@ function fmtLong(ms) {
  */
\x20
-function plural(ms, msAbs, n, name) {
-  var isPlural = msAbs >= n * 1.5;
-  return Math.round(ms / n) + ' ' + name + (isPlural ? 's' : '');
+function plural(ms, n, name) {
+  var count = Math.round(ms / n);
+  return count + ' ' + name + (Math.abs(count) === 1 ? '' : 's');
 }
`,
  },
  {
    name: "bytes",
    version: "3.1.2",
    file: "index.js",
    line: 26,
    project: "bytes",
    title: "Formatting a size left a trailing zero in bytes",
    summary: "With three decimal places and `fixedDecimals` off, 1,034 bytes became `1.010KB`.",
    example:
      "With three decimal places, 1,034 bytes rounds to `1.010KB`. With `fixedDecimals` off, the formatter should trim the last zero. The pattern stopped at the first zero after the decimal point and left both zeros in place.",
    cause:
      "The new pattern matches through the last nonzero digit, so the formatter trims only the trailing zeros.",
    action: "format(1034)",
    observation: "text",
    actual: "1.010KB",
    expected: "1.01KB",
    invariant: "trimsZeros",
    property:
      "`format` converts 1,024, 1,034 and 1,126 bytes to kilobytes. `trimsZeros` checks that a fractional part never ends in zero.",
    trace: String.raw`State 1: <Initial predicate>
text = ""

State 2: <format(1034)>
text = "1.010KB"`,
    states: 4,
    model: `import bytes from "./package/index.js";

let text = "";

export const format = (size: 1024 | 1034 | 1126) => {
  text = bytes.format(size, { decimalPlaces: 3, fixedDecimals: false });
};

export const trimsZeros = () => !text.includes(".") || !text.endsWith("0KB");`,
    patch: `diff --git a/index.js b/index.js
index 6f2d0f8..6d0cdad 100644
--- a/index.js
+++ b/index.js
@@ -24,5 +24,5 @@ module.exports.parse = parse;
 var formatThousandsRegExp = /\\B(?=(\\d{3})+(?!\\d))/g;
\x20
-var formatDecimalsRegExp = /(?:\\.0*|(\\.[^0]+)0+)$/;
+var formatDecimalsRegExp = /(?:\\.0*|(\\.\\d*[1-9])0+)$/;
\x20
 var map = {
`,
  },
  {
    name: "async-mutex",
    version: "0.5.0",
    file: "src/Semaphore.ts",
    line: 84,
    project: "async-mutex",
    title: "Cancellation left a waiter blocked in async-mutex",
    summary:
      "After `cancel()` cleared the queue, a new caller acquired the semaphore while `waitForUnlock()` stayed pending.",
    example:
      "A semaphore had one free permit. A request for two permits blocked a caller waiting for one. Canceling the request cleared the queue without waking the waiter. A new caller could acquire the permit while the earlier promise stayed pending.",
    cause:
      "The fix checks the waiters after clearing the queue, just as `release()` does after returning a permit.",
    action: "cancel(0)",
    observation: "didWake",
    actual: false,
    expected: true,
    invariant: "waiterResumes",
    property:
      "`cancel` queues the request for two permits, then calls `waitForUnlock()` with equal or higher priority. `waiterResumes` checks that the request rejects, the waiter wakes and a new caller gets the permit.",
    trace: String.raw`State 1: <Initial predicate>
/\ didStart = FALSE
/\ didCancel = FALSE
/\ didWake = FALSE
/\ didAcquire = FALSE

State 2: <cancel(0)>
/\ didStart = TRUE
/\ didCancel = TRUE
/\ didWake = FALSE
/\ didAcquire = TRUE`,
    states: 3,
    bundle: "browser",
    model: `import Semaphore from "./module.js";

let didStart = false;
let didCancel = false;
let didWake = false;
let didAcquire = false;

export const cancel = (priority: 0 | 1) => {
  if (didStart) return;
  didStart = true;
  const gate = new Semaphore(1);
  gate.acquire(2).catch(() => { didCancel = true; });
  gate.waitForUnlock(1, priority).then(() => { didWake = true; });
  gate.cancel();
  gate.acquire().then(() => { didAcquire = true; });
};

export const waiterResumes = () => !didStart || (didCancel && didAcquire && didWake);`,
    patch: `diff --git a/src/Semaphore.ts b/src/Semaphore.ts
index b912f2d..8e4d3bd 100644
--- a/src/Semaphore.ts
+++ b/src/Semaphore.ts
@@ -83,4 +83,5 @@ class Semaphore implements SemaphoreInterface {
         this._queue.forEach((entry) => entry.reject(this._cancelError));
         this._queue = [];
+        this._drainUnlockWaiters();
     }
\x20
`,
  },
  {
    name: "eventemitter2",
    version: "6.4.9",
    file: "lib/eventemitter2.js",
    line: 928,
    project: "EventEmitter2",
    title: "A nested event exceeded the listener limit in EventEmitter2",
    summary:
      "A nested call to `emit()` used up a listener's last call. The outer loop called it again.",
    example:
      "Two listeners subscribed with `once()`. The first emitted the same event again. The nested call decremented the second listener's counter to zero and removed it. The outer loop still had a copy, decremented the counter to −1 and called the listener again.",
    cause:
      "The listener wrapper now returns when its counter is already zero. That keeps a second copy of the wrapper from calling the listener.",
    action: "emit(true)",
    observation: "calls",
    actual: 2,
    expected: 1,
    invariant: "callsOnce",
    property:
      "`emit` tries a single emission and a nested emission. `callsOnce` checks that the second listener runs exactly once in either case.",
    trace: String.raw`State 1: <Initial predicate>
/\ calls = 0
/\ didEmit = FALSE

State 2: <emit(TRUE)>
/\ calls = 2
/\ didEmit = TRUE`,
    states: 2,
    bundle: "browser",
    model: `import EventEmitter from "./module.js";

let calls = 0;
let didEmit = false;

export const emit = (isNested: boolean) => {
  const bus = new EventEmitter();
  calls = 0;
  bus.once("ready", () => { if (isNested) bus.emit("ready"); });
  bus.once("ready", () => { calls++; });
  bus.emit("ready");
  didEmit = true;
};

export const callsOnce = () => !didEmit || calls === 1;`,
    patch: `diff --git a/lib/eventemitter2.js b/lib/eventemitter2.js
index 7c2e550..50a9b60 100644
--- a/lib/eventemitter2.js
+++ b/lib/eventemitter2.js
@@ -926,4 +926,5 @@
\x20
     function listener() {
+      if (ttl === 0) return;
       if (--ttl === 0) {
         self.off(event, listener);
`,
  },
  {
    name: "dayjs",
    version: "1.11.23",
    file: "src/index.js",
    line: 151,
    project: "Day.js",
    title: "The start of year 1 fell in 1901 in Day.js",
    summary: "On a date in year 1, `startOf('year')` returned January 1, 1901.",
    example:
      "For June 15 in year 1, `startOf('year')` returned January 1, 1901. The same shift affected the start of the month. Both the local `Date` constructor and `Date.UTC()` add 1900 to years from 0 through 99.",
    cause:
      "The fix starts at midnight and sets the full year, month and day together. The local and UTC setters preserve the year as supplied.",
    action: 'start(1, "year")',
    observation: "after",
    actual: 1901,
    expected: 1,
    invariant: "keepsSameYear",
    property:
      "`start` moves June 15 to the start of the month or year. It tries years 1, 99 and 100. `keepsYear` compares the year before and after each call.",
    trace: String.raw`State 1: <Initial predicate>
/\ before = 0
/\ after = 0

State 2: <start(1,"year")>
/\ before = 1
/\ after = 1901`,
    states: 4,
    bundle: "browser",
    model: `import dayjs from "./module.js";

let before = 0;
let after = 0;

export const start = (year: 1 | 99 | 100, unit: "year" | "month") => {
  const date = new Date(2000, 5, 15);
  date.setFullYear(year);
  before = date.getFullYear();
  after = dayjs(date).startOf(unit).year();
};

export const keepsYear = () => before === after;`,
    patch: `diff --git a/src/index.js b/src/index.js
index 061ade1..95f4896 100644
--- a/src/index.js
+++ b/src/index.js
@@ -147,7 +147,10 @@ class Dayjs {
     const isStartOf = !Utils.u(startOf) ? startOf : true
     const unit = Utils.p(units)
+    const utcPad = \`set\${this.$u ? 'UTC' : ''}\`
     const instanceFactory = (d, m) => {
-      const ins = Utils.w(this.$u ?
-        Date.UTC(this.$y, m, d) : new Date(this.$y, m, d), this)
+      const date = new Date(0)
+      date[\`\${utcPad}Hours\`](0, 0, 0, 0)
+      date[\`\${utcPad}FullYear\`](this.$y, m, d)
+      const ins = Utils.w(date, this)
       return isStartOf ? ins : ins.endOf(C.D)
     }
@@ -161,5 +164,4 @@ class Dayjs {
     }
     const { $W, $M, $D } = this
-    const utcPad = \`set\${this.$u ? 'UTC' : ''}\`
     switch (unit) {
       case C.Y:
`,
  },
  {
    name: "lodash",
    version: "4.18.1",
    file: "_createRound.js",
    line: 26,
    project: "Lodash",
    title: "Rounding a large integer returned NaN in Lodash",
    summary: "`round(1e308, 1)` returned `NaN` because shifting the decimal point overflowed.",
    example:
      "Lodash shifts the decimal point before rounding. For `round(1e308, 1)`, JavaScript read the shifted value `1e309` as `Infinity`. Shifting back produced the string `Infinitye-1`, which converts to `NaN`.",
    cause:
      "An integer has no fractional part. When you ask for decimal places, `round`, `ceil` and `floor` can return it unchanged. The patch updates the shared helper in the standalone modules and the full Lodash build.",
    action: "roundValue(308, 1)",
    observation: "String(rounded)",
    actual: "NaN",
    expected: "1e+308",
    invariant: "keepsInteger",
    property:
      "`roundValue` rounds 1, `1e15` and `1e308` to zero or one decimal place. `keepsInteger` checks that each result equals the original integer.",
    trace: String.raw`State 1: <Initial predicate>
/\ value = 0
/\ rounded = 0

State 2: <roundValue(308,1)>
/\ value = "1e+308"
/\ rounded = "NaN"`,
    states: 4,
    model: `import round from "./package/round.js";

let value = 0;
let rounded = 0;

export const roundValue = (exponent: 0 | 15 | 308, places: 0 | 1) => {
  value = 10 ** exponent;
  rounded = round(value, places);
};

export const keepsInteger = () => Object.is(value, rounded);`,
    patch: `diff --git a/_createRound.js b/_createRound.js
index 88be5df..60caa7f 100644
--- a/_createRound.js
+++ b/_createRound.js
@@ -20,4 +20,7 @@ function createRound(methodName) {
     number = toNumber(number);
     precision = precision == null ? 0 : nativeMin(toInteger(precision), 292);
+    if (precision > 0 && number % 1 === 0) {
+      return number;
+    }
     if (precision && nativeIsFinite(number)) {
       // Shift with exponential notation to avoid floating-point issues.
diff --git a/lodash.js b/lodash.js
index 8634cab..1098017 100644
--- a/lodash.js
+++ b/lodash.js
@@ -5510,4 +5510,7 @@
         number = toNumber(number);
         precision = precision == null ? 0 : nativeMin(toInteger(precision), 292);
+        if (precision > 0 && number % 1 === 0) {
+          return number;
+        }
         if (precision && nativeIsFinite(number)) {
           // Shift with exponential notation to avoid floating-point issues.
`,
  },
  {
    name: "split2",
    version: "4.2.0",
    file: "index.js",
    line: 63,
    project: "split2",
    title: "split2 emitted a line it had marked for skipping",
    summary:
      "With `skipOverflow` on and a limit of 2, the stream emitted `abc` when it ended without a newline.",
    example:
      "A stream with `maxLength: 2` and `skipOverflow: true` buffered `abc`. A newline in the next chunk made it discard the line. Ending the stream without a newline sent all three characters to the reader.",
    cause:
      "The stream marked the buffer as too long, but `flush()` emitted every nonempty buffer. The fix checks the same flag before emitting the last line.",
    action: 'finish("abc", false)',
    observation: "lines",
    actual: ["abc"],
    expected: [],
    invariant: "skipsOverflow",
    property:
      "Node writes `ab` or `abc`, then ends the stream with or without a newline. TLA-ts checks the recorded results because it can't run Node streams directly. `skipsOverflow` requires the reader to receive `ab` and discard `abc` in either case.",
    trace: String.raw`State 1: <Initial predicate>
/\ last = ""
/\ lines = <<>>

State 2: <finish("abc",FALSE)>
/\ last = "abc"
/\ lines = <<"abc">>`,
    states: 5,
    record: String.raw`import split from "./package/index.js";

const read = async (chunk: string, ending: string) => {
  const stream = split({ maxLength: 2, skipOverflow: true });
  stream.write(chunk);
  stream.end(ending);
  return stream.toArray();
};

const collect = async (chunk: string) => ({
  ended: await read(chunk, ""),
  terminated: await read(chunk, "\n"),
});

console.log(JSON.stringify({ ab: await collect("ab"), abc: await collect("abc") }));`,
    model: `import { outputs } from "./outputs.ts";

let last = "";
let lines: string[] = [];

export const finish = (chunk: "ab" | "abc", hasNewline: boolean) => {
  last = chunk;
  lines = hasNewline ? outputs[chunk].terminated : outputs[chunk].ended;
};

export const skipsOverflow = () => {
  if (last === "" || last.length > 2) return lines.length === 0;
  return lines.length === 1 && lines[0] === last;
};`,
    patch: `diff --git a/index.js b/index.js
index 9b59f6c..1835855 100644
--- a/index.js
+++ b/index.js
@@ -61,5 +61,5 @@ function flush (cb) {
   this[kLast] += this[kDecoder].end()
\x20
-  if (this[kLast]) {
+  if (!this.overflow && this[kLast]) {
     try {
       push(this, this.mapper(this[kLast]))
`,
  },
  {
    name: "zustand",
    version: "5.1.0",
    file: "src/vanilla/shallow.ts",
    line: 16,
    project: "Zustand",
    title: "Changing the first tag went unnoticed in Zustand",
    summary:
      '`shallow()` treated two sets of search parameters as equal even though `get("tag")` returned different values.',
    example:
      "One query had `tag=one&tag=last`. Another had `tag=two&tag=last`. Reading the first tag returned `one` and `two`. The comparison converted each list to a map, which kept only `last` for both.",
    cause:
      "The fix sorts copies of the search parameters by key before comparing them. This preserves the order of repeated tags and lets unrelated keys appear in either order.",
    action: 'compare("two", false)',
    observation: "isEqual",
    actual: true,
    expected: false,
    invariant: "comparesAllTags",
    property:
      "Node runs `shallow()` on four pairs of `URLSearchParams`. The second query can change the first tag or move `page=1` to the front. `comparesAllTags` requires the result to change only when the tag changes.",
    trace: String.raw`State 1: <Initial predicate>
/\ isEqual = FALSE
/\ hasSameTags = FALSE

State 2: <compare("two",FALSE)>
/\ isEqual = TRUE
/\ hasSameTags = FALSE`,
    states: 2,
    bundle: "browser",
    record: `import { shallow } from "./module.js";

const compare = (first: string) => {
  const left = new URLSearchParams("tag=one&tag=last&page=1");
  const tags = "tag=" + first + "&tag=last";
  return {
    sameOrder: shallow(left, new URLSearchParams(tags + "&page=1")),
    pageFirst: shallow(left, new URLSearchParams("page=1&" + tags)),
  };
};

console.log(JSON.stringify({ one: compare("one"), two: compare("two") }));`,
    model: `import { outputs } from "./outputs.ts";

let isEqual = false;
let hasSameTags = false;

export const compare = (first: "one" | "two", isPageFirst: boolean) => {
  const result = outputs[first];
  isEqual = isPageFirst ? result.pageFirst : result.sameOrder;
  hasSameTags = first === "one";
};

export const comparesAllTags = () => isEqual === hasSameTags;`,
    patch: `diff --git a/src/vanilla/shallow.ts b/src/vanilla/shallow.ts
index 2621ef8..548fc6b 100644
--- a/src/vanilla/shallow.ts
+++ b/src/vanilla/shallow.ts
@@ -61,4 +61,15 @@ export function shallow<T>(valueA: T, valueB: T): boolean {
     return false
   }
+  if (
+    typeof URLSearchParams !== 'undefined' &&
+    valueA instanceof URLSearchParams &&
+    valueB instanceof URLSearchParams
+  ) {
+    const paramsA = new URLSearchParams(valueA)
+    const paramsB = new URLSearchParams(valueB)
+    paramsA.sort()
+    paramsB.sort()
+    return paramsA.toString() === paramsB.toString()
+  }
   if (isIterable(valueA) && isIterable(valueB)) {
     if (hasIterableEntries(valueA) && hasIterableEntries(valueB)) {
`,
  },
  {
    name: "validator",
    version: "13.15.35",
    file: "src/lib/isFloat.js",
    line: 12,
    project: "validator.js",
    title: "An Arabic decimal lost its fraction in validator.js",
    summary: "For `ar-JO`, `isFloat()` rejected `1٫5` when the minimum was 1.5.",
    example:
      "The decimal separator for `ar-JO` is `٫`. The format check recognized `1٫5`, but the range check replaced only commas. JavaScript's `parseFloat()` stopped at the Arabic separator, so it compared 1 with the minimum of 1.5.",
    cause:
      "The fix uses the locale's decimal separator for both checks. It replaces that separator with a period before calling `parseFloat()`.",
    action: 'read("ar-JO")',
    observation: "isAccepted",
    actual: false,
    expected: true,
    invariant: "includesOneAndAHalf",
    property:
      "`read` tries three ways to write 1.5. It uses a period for `en-US`, a comma for `de-DE` and the Arabic separator for `ar-JO`. `includesOneAndAHalf` checks that all three pass when both limits equal 1.5.",
    trace: String.raw`State 1: <Initial predicate>
/\ localeUsed = ""
/\ isAccepted = TRUE

State 2: <read("ar-JO")>
/\ localeUsed = "ar-JO"
/\ isAccepted = FALSE`,
    states: 4,
    bundle: "browser",
    model: `import isFloat from "./module.js";

let localeUsed = "";
let isAccepted = true;

export const read = (locale: "en-US" | "de-DE" | "ar-JO") => {
  localeUsed = locale;
  const sample = { "en-US": "1.5", "de-DE": "1,5", "ar-JO": "1٫5" }[locale];
  isAccepted = isFloat(sample, { locale, min: 1.5, max: 1.5 });
};

export const includesOneAndAHalf = () => isAccepted;`,
    patch: `diff --git a/src/lib/isFloat.js b/src/lib/isFloat.js
index 84bdc78..7894d6a 100644
--- a/src/lib/isFloat.js
+++ b/src/lib/isFloat.js
@@ -6,9 +6,10 @@ export default function isFloat(str, options) {
   assertString(str);
   options = options || {};
-  const float = new RegExp(\`^(?:[-+])?(?:[0-9]+)?(?:\\\\\${options.locale ? decimal[options.locale] : '.'}[0-9]*)?(?:[eE][\\\\+\\\\-]?(?:[0-9]+))?$\`);
-  if (str === '' || str === '.' || str === ',' || str === '-' || str === '+') {
+  const separator = options.locale ? decimal[options.locale] : '.';
+  const float = new RegExp(\`^(?:[-+])?(?:[0-9]+)?(?:\\\\\${separator}[0-9]*)?(?:[eE][\\\\+\\\\-]?(?:[0-9]+))?$\`);
+  if (str === '' || str === separator || str === '-' || str === '+') {
     return false;
   }
-  const value = parseFloat(str.replace(',', '.'));
+  const value = parseFloat(str.replace(separator, '.'));
   return float.test(str) &&
     (!options.hasOwnProperty('min') || isNullOrUndefined(options.min) || value >= options.min) &&
`,
  },
  {
    name: "luxon",
    version: "3.7.2",
    file: "src/impl/conversions.js",
    line: 25,
    project: "Luxon",
    title: "Two consecutive dates fell on Wednesday in Luxon",
    summary: "In year 0, `DateTime.weekday` returned 3 for both February 29 and March 1.",
    example:
      "Year 0 was a leap year. To find the weekday of February 29, Luxon called `Date.UTC(0, 1, 29)`. JavaScript interpreted 0 as 1900, a common year, and moved the date to March 1. Setting the year back to 0 left the month and day unchanged.",
    cause:
      "The fix sets the year, month and day together with `setUTCFullYear()`. February 29 in year 0 now falls on Tuesday, one day before Wednesday, March 1.",
    action: "compare(0)",
    observation: "[leapDay, tomorrow]",
    actual: [3, 3],
    expected: [2, 3],
    invariant: "advancesOneDay",
    property:
      "`compare` calls `dayOfWeek` for February 29 and March 1 in years 0, 4, 400 and 2000. `advancesOneDay` checks that the weekday increases by one, wrapping from Sunday (7) to Monday (1).",
    trace: String.raw`State 1: <Initial predicate>
/\ leapDay = 0
/\ tomorrow = 1

State 2: <compare(0)>
/\ leapDay = 3
/\ tomorrow = 3`,
    states: 3,
    bundle: "browser",
    model: `import { dayOfWeek } from "./module.js";

let leapDay = 0;
let tomorrow = 1;

export const compare = (year: 0 | 4 | 400 | 2000) => {
  leapDay = dayOfWeek(year, 2, 29);
  tomorrow = dayOfWeek(year, 3, 1);
};

export const advancesOneDay = () => tomorrow === leapDay % 7 + 1;`,
    patch: `diff --git a/src/impl/conversions.js b/src/impl/conversions.js
index 4c7d117..cb88174 100644
--- a/src/impl/conversions.js
+++ b/src/impl/conversions.js
@@ -23,9 +23,6 @@ function unitOutOfRange(unit, value) {
\x20
 export function dayOfWeek(year, month, day) {
-  const d = new Date(Date.UTC(year, month - 1, day));
-
-  if (year < 100 && year >= 0) {
-    d.setUTCFullYear(d.getUTCFullYear() - 1900);
-  }
+  const d = new Date(0);
+  d.setUTCFullYear(year, month - 1, day);
\x20
   const js = d.getUTCDay();
`,
  },
  {
    name: "zod",
    version: "4.6.7",
    file: "packages/zod/src/v4/core/util.ts",
    line: 331,
    project: "Zod",
    title: "Zod accepted an odd integer as a multiple of two",
    summary:
      "`z.number().multipleOf(2)` accepted `1125899906842625`, an odd integer that JavaScript represents exactly.",
    example:
      "The schema `z.number().multipleOf(2)` should reject odd integers. Zod accepted `2 ** 50 + 1`. Dividing this integer by two gives `562949953421312.5`, exactly halfway between two integers.",
    cause:
      "Zod allows a rounding error when it checks decimal multiples like `2.03 / 0.07`. The tolerance grows with the quotient. Here it exceeds one half, so Zod treats the quotient as an integer. The patch uses `%` when both numbers are safe integers and keeps the tolerance for decimals.",
    action: "validate(1)",
    observation: "isAccepted",
    actual: true,
    expected: false,
    invariant: "acceptsOnlyEven",
    property:
      "The model checks four consecutive integers starting at `2 ** 50`. The starting number is even, so Zod should accept exactly the even offsets.",
    trace: String.raw`State 1: <Initial predicate>
/\ isEven = TRUE
/\ isAccepted = TRUE

State 2: <validate(1)>
/\ isEven = FALSE
/\ isAccepted = TRUE`,
    states: 3,
    bundle: "browser",
    entry: "packages/zod/src/v4/classic/schemas.ts",
    model: `import { number } from "./module.js";

let isEven = true;
let isAccepted = true;

export const validate = (offset: 0 | 1 | 2 | 3) => {
  const value = 2 ** 50 + offset;
  isAccepted = number().multipleOf(2).safeParse(value).success;
  isEven = offset % 2 === 0;
};

export const acceptsOnlyEven = () => isAccepted === isEven;`,
    patch: `diff --git a/packages/zod/src/v4/core/util.ts b/packages/zod/src/v4/core/util.ts
index 8835801..7e2efff 100644
--- a/packages/zod/src/v4/core/util.ts
+++ b/packages/zod/src/v4/core/util.ts
@@ -326,4 +326,5 @@ export function cleanRegex(source: string): string {
\x20
 export function floatSafeRemainder(val: number, step: number): number {
+  if (Number.isSafeInteger(val) && Number.isSafeInteger(step)) return val % step;
   const ratio = val / step;
   const roundedRatio = Math.round(ratio);
`,
  },
  {
    name: "effect",
    version: "4.2.1",
    slug: "effect-duration",
    file: "packages/effect/src/Duration.ts",
    line: 1497,
    project: "Effect",
    title: "Dividing equal durations gave different answers in Effect",
    summary:
      "One third of two milliseconds was either 666,667 or 666,666 nanoseconds, depending on how the caller supplied the duration.",
    example:
      "A timer splits two milliseconds into three intervals. Effect agrees that `Duration.millis(2)` and `Duration.nanos(2000000n)` represent the same duration. Dividing by three gave 666,667 nanoseconds for the first value and 666,666 for the second. Both `divide` and `divideUnsafe` gave different answers for the two representations.",
    cause:
      "The millisecond path rounded to the nearest nanosecond. The nanosecond path used integer division, which dropped the fraction. The patch applies Effect's existing rounding rule to both division functions. It handles the sign before rounding so negative durations and divisors work too.",
    action: "split(2, 3)",
    observation: "share",
    actual: 666666,
    expected: 666667,
    invariant: "sameShare",
    property:
      "The model divides one or two milliseconds by two or three. It supplies each duration in milliseconds and nanoseconds. The two representations should give the same answer.",
    trace: String.raw`State 1: <Initial predicate>
/\ share = 0
/\ reference = 0

State 2: <split(2,3)>
/\ share = 666666
/\ reference = 666667`,
    states: 5,
    bundle: "browser",
    model: `import { divideUnsafe, millis, nanos, toNanosUnsafe } from "./module.js";

let share = 0;
let reference = 0;

export const split = (length: 1 | 2, parts: 2 | 3) => {
  const duration = nanos(BigInt(length) * 1000000n);
  share = Number(toNanosUnsafe(divideUnsafe(duration, parts)));
  reference = Number(toNanosUnsafe(divideUnsafe(millis(length), parts)));
};

export const sameShare = () => share === reference;`,
    patch: `diff --git a/packages/effect/src/Duration.ts b/packages/effect/src/Duration.ts
index 4b2a4f5..623d4d3 100644
--- a/packages/effect/src/Duration.ts
+++ b/packages/effect/src/Duration.ts
@@ -75,4 +75,7 @@ const divideTiesAwayFromZero = (numerator: bigint, denominator: bigint): bigint
 }
\x20
+const divideNanos = (nanos: bigint, by: number): bigint =>
+  divideTiesAwayFromZero(by < 0 ? -nanos : nanos, BigInt(Math.abs(by)))
+
 const fromMillisString = (input: string, scale: number): Duration => {
   const millis = Number(input) * scale
@@ -1436,5 +1439,5 @@ export const divide: {
       onNanos: (nanos) => {
         try {
-          return Option.some(make(nanos / BigInt(by)))
+          return Option.some(make(divideNanos(nanos, by)))
         } catch {
           return Option.none()
@@ -1495,5 +1498,5 @@ export const divideUnsafe: {
         }
         try {
-          return make(nanos / BigInt(by))
+          return make(divideNanos(nanos, by))
         } catch {
           return zero
`,
  },
  {
    name: "yup",
    version: "1.7.1",
    file: "src/util/parseIsoDate.ts",
    line: 62,
    project: "Yup",
    title: "Yup read a tenth of a second as one millisecond",
    summary: "Adding trailing zeros to a timestamp changed the time that `date().cast()` returned.",
    example:
      "The timestamps `1970-01-01T00:00:00.1Z` and `1970-01-01T00:00:00.100Z` name the same instant. Yup returned dates 99 milliseconds apart. The parser read the digits after the decimal point as a whole number of milliseconds.",
    cause:
      "The patch pads short fractions on the right. It reads `.1`, `.10` and `.100` as 100 milliseconds and still truncates digits beyond the third.",
    action: 'parse("1")',
    observation: "millis",
    actual: 1,
    expected: 100,
    invariant: "sameInstant",
    property:
      "The model calls the ISO parser that `date().cast()` uses. It writes a tenth of a second with one to four digits. Each spelling should give 100 milliseconds since the Unix epoch.",
    trace: String.raw`State 1: <Initial predicate>
millis = 100

State 2: <parse("1")>
millis = 1`,
    states: 5,
    bundle: "browser",
    model: `import { parseIsoDate } from "./module.js";

let millis = 100;

export const parse = (fraction: "1" | "10" | "100" | "1000") => {
  millis = parseIsoDate("1970-01-01T00:00:00." + fraction + "Z");
};

export const sameInstant = () => millis === 100;`,
    patch: `diff --git a/src/util/parseIsoDate.ts b/src/util/parseIsoDate.ts
index d5f7975..b669349 100644
--- a/src/util/parseIsoDate.ts
+++ b/src/util/parseIsoDate.ts
@@ -60,5 +60,5 @@ export function parseDateStruct(date: string) {
     millisecond: regexResult[7]
       ? // allow arbitrary sub-second precision beyond milliseconds
-        toNumber(regexResult[7].substring(0, 3))
+        toNumber(regexResult[7].substring(0, 3).padEnd(3, '0'))
       : 0,
     precision: regexResult[7]?.length ?? undefined,
`,
  },
  {
    name: "ajv-formats",
    version: "3.0.1",
    file: "src/formats.ts",
    line: 215,
    project: "ajv-formats",
    title: "A date before the Unix epoch passed an Ajv minimum",
    summary: "A `formatMinimum` of midnight on January 1, 1970 let a timestamp from 1969 through.",
    example:
      "A schema requires a date at or after `1970-01-01T00:00:00Z`. Ajv accepted `1969-12-31T23:59:59Z`, one second too early. The comparator returned `undefined`, so Ajv's check for a negative result failed to flag the earlier date.",
    cause:
      "The comparator treated a timestamp of zero as a missing date. The patch tests for `NaN`, the value JavaScript returns for an invalid date. Zero now participates in the subtraction.",
    action: "compare(1)",
    observation: "isEarlier",
    actual: false,
    expected: true,
    invariant: "ordersSeconds",
    property:
      "The model compares consecutive seconds on either side of midnight with the comparator behind `formatMinimum`. Each timestamp must sort before the next one.",
    trace: String.raw`State 1: <Initial predicate>
isEarlier = TRUE

State 2: <compare(1)>
isEarlier = FALSE`,
    states: 1,
    bundle: "browser",
    model: `import { fullFormats } from "./module.js";

let isEarlier = true;

export const compare = (index: 0 | 1 | 2 | 3) => {
  const times = [
    "1969-12-31T23:59:58Z",
    "1969-12-31T23:59:59Z",
    "1970-01-01T00:00:00Z",
    "1970-01-01T00:00:01Z",
    "1970-01-01T00:00:02Z",
  ];
  isEarlier = fullFormats["date-time"].compare(times[index], times[index + 1]) < 0;
};

export const ordersSeconds = () => isEarlier;`,
    patch: `diff --git a/src/formats.ts b/src/formats.ts
index d3cde9b..6483edc 100644
--- a/src/formats.ts
+++ b/src/formats.ts
@@ -213,5 +213,5 @@ function compareDateTime(dt1: string, dt2: string): number | undefined {
   const d1 = new Date(dt1).valueOf()
   const d2 = new Date(dt2).valueOf()
-  if (!(d1 && d2)) return undefined
+  if (Number.isNaN(d1) || Number.isNaN(d2)) return undefined
   return d1 - d2
 }
`,
  },
  {
    name: "joi",
    version: "18.3.2",
    file: "lib/types/number.js",
    line: 207,
    project: "Joi",
    title: "Joi changed its answer when the step came from another field",
    summary:
      "With a step of `1.5`, a form accepted `2` and rejected `3`. Passing the step directly to `multiple()` gave the right answers.",
    example:
      'A form takes a length and the size of each piece. With `step: 1.5`, a length of 3 makes two pieces and a length of 2 leaves a remainder. The rule `Joi.number().multiple(Joi.ref("step"))` got both cases backwards. JavaScript represents all three numbers exactly.',
    cause:
      "Joi counted decimal places while building the schema. It couldn't read the step yet, so it used a scale of one and rounded 1.5 to 2. The patch computes the scale once the reference resolves. It keeps the precomputed scale for literal steps.",
    action: "measure(2)",
    observation: "isAccepted",
    actual: true,
    expected: false,
    invariant: "sameStep",
    property:
      "Node tries four lengths with a literal step of 1.5 and a reference to the same step. The model requires the two schemas to agree.",
    trace: String.raw`State 1: <Initial predicate>
/\ isAccepted = FALSE
/\ isMultiple = FALSE

State 2: <measure(2)>
/\ isAccepted = TRUE
/\ isMultiple = FALSE`,
    states: 2,
    dependencies: [
      "@hapi/address@5.1.1",
      "@hapi/formula@3.0.2",
      "@hapi/hoek@11.0.7",
      "@hapi/pinpoint@2.0.1",
      "@hapi/tlds@1.1.7",
      "@hapi/topo@6.0.2",
      "@standard-schema/spec@1.1.0",
    ],
    record: `import Joi from "./package/lib/index.js";

const direct = Joi.number().multiple(1.5);
const form = Joi.object({
  step: Joi.number(),
  length: Joi.number().multiple(Joi.ref("step")),
});
const results = [1, 2, 3, 4].map((length) => ({
  literal: !direct.validate(length).error,
  reference: !form.validate({ step: 1.5, length }).error,
}));
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let isAccepted = false;
let isMultiple = false;

export const measure = (length: 1 | 2 | 3 | 4) => {
  const result = outputs[length - 1];
  isAccepted = result.reference;
  isMultiple = result.literal;
};

export const sameStep = () => isAccepted === isMultiple;`,
    patch: `diff --git a/lib/types/number.js b/lib/types/number.js
index ae07eae..e7d03b1 100755
--- a/lib/types/number.js
+++ b/lib/types/number.js
@@ -219,4 +219,9 @@ module.exports = Any.extend({
             validate(value, helpers, { base, baseDecimalPlace, pfactor }, options) {
\x20
+                if (baseDecimalPlace === null) {
+                    baseDecimalPlace = internals.decimalPlaces(base);
+                    pfactor = Math.pow(10, baseDecimalPlace);
+                }
+
                 const valueDecimalPlace = internals.decimalPlaces(value);
\x20
`,
  },
  {
    name: "superstruct",
    version: "2.0.2",
    file: "src/utils.ts",
    line: 177,
    project: "Superstruct",
    title: "Superstruct kept both a string and its numeric value in a set",
    summary: 'Converting a set that held `"1"` to numbers produced a set with two entries.',
    example:
      'A form sends the same choice twice, once as `"1"` and once as `1`. Converting both to numbers should leave a single choice. Superstruct kept the string in the result, so the set failed its own schema. Even a set with just the string grew to two elements.',
    cause:
      "The conversion loop added each new value to the set it was reading. The patch collects the converted elements in a fresh set and passes that set to the refinements. Each set entry has the same key and value. Checking that pair also works when a lazy or dynamic schema supplies the entries.",
    action: "convert(true, false)",
    observation: "size",
    actual: 2,
    expected: 1,
    invariant: "keepsOneChoice",
    property:
      "The model tries a number, its string form and both together. It checks that the result contains one numeric choice.",
    trace: String.raw`State 1: <Initial predicate>
/\ size = 1
/\ hasNumber = TRUE

State 2: <convert(TRUE,FALSE)>
/\ size = 2
/\ hasNumber = TRUE`,
    states: 1,
    bundle: "browser",
    entry: "src/index.ts",
    model: `import { coerce, create, number, set, string } from "./module.js";

let size = 1;
let hasNumber = true;

export const convert = (hasString: boolean, hasBoth: boolean) => {
  const input = new Set([hasString ? "1" : 1]);
  if (hasBoth) input.add(hasString ? 1 : "1");
  const choice = coerce(number(), string(), Number);
  const result = create(input, set(choice));
  size = result.size;
  hasNumber = result.has(1);
};

export const keepsOneChoice = () => size === 1 && hasNumber;`,
    patch: `diff --git a/src/utils.ts b/src/utils.ts
index 5c05d1e..5a298e2 100644
--- a/src/utils.ts
+++ b/src/utils.ts
@@ -154,4 +154,5 @@ export function* run<T, S>(
   }
\x20
+  let elements: Set<unknown> | undefined
   for (let [k, v, s] of struct.entries(value, ctx)) {
     const ts = run(v, s as Struct, {
@@ -168,4 +169,9 @@ export function* run<T, S>(
         yield [t[0], undefined]
       } else if (coerce) {
+        if (value instanceof Set && Object.is(k, v)) {
+          elements ??= new Set()
+          elements.add(t[1])
+          continue
+        }
         v = t[1]
\x20
@@ -183,4 +189,6 @@ export function* run<T, S>(
   }
\x20
+  if (elements) value = elements
+
   if (status !== 'not_valid') {
     for (const failure of struct.refiner(value as T, ctx)) {
`,
  },
  {
    name: "immutable",
    version: "5.2.1",
    file: "src/Repeat.js",
    line: 96,
    project: "Immutable.js",
    title: "Immutable.js treated one copy and two copies as equal",
    summary:
      '`Repeat("red", 1).equals(Repeat("red", 2))` returned `true`. An empty sequence also reported that it contained `"red"`.',
    example:
      "A list grows from one red row to two. A caller that uses `equals()` to decide when to redraw would miss the new row. Both sequences stored the same value, and the comparison skipped the repetition count. The membership check also skipped the count when it was zero.",
    cause:
      "The patch checks the sizes before comparing the repeated values. It also makes `includes()` return false for an empty sequence, just as `indexOf()` already returns −1.",
    action: "repeat(0)",
    observation: "isEqual",
    actual: true,
    expected: false,
    invariant: "respectsCount",
    property:
      "The model compares zero, one or two red rows with a single red row. Only one row should compare equal. The empty sequence should contain no red rows. The check compiles the class to a function so callers can use `Repeat()` without `new`, as they do in the published package.",
    trace: String.raw`State 1: <Initial predicate>
/\ count = 1
/\ isEqual = TRUE
/\ hasRed = TRUE

State 2: <repeat(0)>
/\ count = 0
/\ isEqual = TRUE
/\ hasRed = TRUE`,
    states: 5,
    bundle: "browser",
    model: `import { Repeat } from "./module.js";

let count = 1;
let isEqual = true;
let hasRed = true;

export const repeat = (copies: 1 | 2 | 0) => {
  count = copies;
  const rows = Repeat("red", copies);
  isEqual = rows.equals(Repeat("red", 1));
  hasRed = rows.includes("red");
};

export const respectsCount = () =>
  isEqual === (count === 1) && hasRed === (count > 0);`,
    patch: `diff --git a/src/Repeat.js b/src/Repeat.js
index 32d3fe4..135447c 100644
--- a/src/Repeat.js
+++ b/src/Repeat.js
@@ -40,5 +40,5 @@ export class Repeat extends IndexedSeq {
\x20
   includes(searchValue) {
-    return is(this._value, searchValue);
+    return this.size !== 0 && is(this._value, searchValue);
   }
\x20
@@ -94,5 +94,5 @@ export class Repeat extends IndexedSeq {
   equals(other) {
     return other instanceof Repeat
-      ? is(this._value, other._value)
+      ? this.size === other.size && is(this._value, other._value)
       : deepEqual(this, other);
   }
`,
  },
  {
    name: "yaml",
    version: "2.9.1",
    file: "src/stringify/stringifyString.ts",
    line: 291,
    project: "yaml",
    title: "A YAML round trip lost the first character of a string",
    summary:
      "When a string began with `U+FEFF`, the serializer put that character at the start of the document. The parser consumed it as a byte order mark.",
    example:
      "A program saves the text of a file as a YAML string. The text begins with a byte order mark followed by `name`. After saving and reading the document, only `name` remains. The same thing happens to the first key in a mapping.",
    cause:
      "The patch quotes a string that starts with `U+FEFF`. The opening quote separates the character from the start of the document, so the parser keeps it as part of the string.",
    action: "save(true, false)",
    observation: "length",
    actual: 4,
    expected: 5,
    invariant: "keepsText",
    property:
      "Node serializes and parses a string on its own and as a mapping key, with and without a leading byte order mark. The model checks that every character survives.",
    trace: String.raw`State 1: <Initial predicate>
/\ length = 0
/\ isSame = TRUE

State 2: <save(TRUE,FALSE)>
/\ length = 4
/\ isSame = FALSE`,
    states: 3,
    bundle: "node",
    entry: "src/public-api.ts",
    record: `import { parse, stringify } from "./module.js";

const save = (text: string) => ({
  value: parse(stringify(text)),
  key: Object.keys(parse(stringify({ [text]: 1 })))[0],
});

console.log(JSON.stringify([save("name"), save("\\uFEFFname")]));`,
    model: `import { outputs } from "./outputs.ts";

let length = 0;
let isSame = true;

export const save = (hasMark: boolean, isKey: boolean) => {
  const result = outputs[hasMark ? 1 : 0];
  const restored = isKey ? result.key : result.value;
  length = restored.length;
  isSame = restored === (hasMark ? "\\uFEFFname" : "name");
};

export const keepsText = () => isSame;`,
    patch: `diff --git a/src/stringify/stringifyString.ts b/src/stringify/stringifyString.ts
index dbbc023..0c90c42 100644
--- a/src/stringify/stringifyString.ts
+++ b/src/stringify/stringifyString.ts
@@ -289,4 +289,5 @@ function plainString(
   const { actualString, implicitKey, indent, indentStep, inFlow } = ctx
   if (
+    value.startsWith('\\uFEFF') ||
     (implicitKey && value.includes('\\n')) ||
     (inFlow && /[[\\]{},]/.test(value))
`,
  },
  {
    name: "node-cache",
    version: "5.1.2",
    file: "_src/lib/node_cache.coffee",
    line: 224,
    project: "node-cache",
    title: "A batch that filled the last slot in node-cache failed",
    summary:
      "An empty cache with room for two keys rejected a batch of two. Writing the same keys one at a time worked.",
    example:
      "A caller sets `maxKeys` to two and writes `a` and `b` in one call to `mset()`. The cache throws `ECACHEFULL` before storing either key. Two calls to `set()` succeed. Once the cache fills up, even replacing `a` fails.",
    cause:
      "The batch check counted every write as a new key and rejected a total equal to the limit. The patch counts each new key once and rejects the batch only when the total exceeds the limit. A single write can also replace an existing value at capacity.",
    action: "store(2)",
    observation: "saved",
    actual: 0,
    expected: 2,
    invariant: "fits",
    property:
      "Node tries batches of one, two and three distinct keys in a cache with two slots. It counts the keys left after each call. The first two batches should fit. The third should fail before the cache saves any keys.",
    trace: String.raw`State 1: <Initial predicate>
/\ saved = 0
/\ expected = 0

State 2: <store(2)>
/\ saved = 0
/\ expected = 2`,
    states: 3,
    dependencies: ["coffee-script@1.12.7", "clone@2.1.2"],
    record: `import "coffee-script/register.js";
import { createRequire } from "node:module";

const Cache = createRequire(import.meta.url)("./package/_src/lib/node_cache.coffee");

const results = [1, 2, 3].map((count) => {
  const cache = new Cache({ maxKeys: 2, checkperiod: 0 });
  const keys = ["a", "b", "c"].slice(0, count);
  try {
    cache.mset(keys.map((key) => ({ key, val: 1 })));
  } catch (error) {
    if (!(error instanceof Error) || error.name !== "ECACHEFULL") throw error;
  }
  return cache.keys().length;
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let saved = 0;
let expected = 0;

export const store = (count: 1 | 2 | 3) => {
  saved = outputs[count - 1];
  expected = count <= 2 ? count : 0;
};

export const fits = () => saved === expected;`,
    patch: `diff --git a/_src/lib/node_cache.coffee b/_src/lib/node_cache.coffee
index f536667..c384a97 100644
--- a/_src/lib/node_cache.coffee
+++ b/_src/lib/node_cache.coffee
@@ -160,5 +160,5 @@ module.exports = class NodeCache extends EventEmitter
 \tset: ( key, value, ttl )=>
 \t\t# check if cache is overflowing
-\t\tif (@options.maxKeys > -1 && @stats.keys >= @options.maxKeys)
+\t\tif @options.maxKeys > -1 and @stats.keys >= @options.maxKeys and not @data[key]?
 \t\t\t_err = @_error( "ECACHEFULL" )
 \t\t\tthrow _err
@@ -221,8 +221,5 @@ module.exports = class NodeCache extends EventEmitter
\x20\t
 \tmset: ( keyValueSet ) =>
-\t\t# check if cache is overflowing
-\t\tif (@options.maxKeys > -1 && @stats.keys + keyValueSet.length >= @options.maxKeys)
-\t\t\t_err = @_error( "ECACHEFULL" )
-\t\t\tthrow _err
+\t\tnewKeys = new Set() if @options.maxKeys > -1
\x20\t\t
 \t\t# loop over keyValueSet to validate key and ttl
@@ -241,4 +238,9 @@ module.exports = class NodeCache extends EventEmitter
 \t\t\t\tthrow err
\x20
+\t\t\tnewKeys.add(String(key)) if newKeys? and not @data[key]?
+
+\t\tif newKeys? and @stats.keys + newKeys.size > @options.maxKeys
+\t\t\tthrow @_error( "ECACHEFULL" )
+
 \t\tfor keyValuePair in keyValueSet
 \t\t\t{ key, val, ttl } = keyValuePair
`,
  },
  {
    name: "fast-deep-equal",
    version: "3.1.3",
    file: "src/index.jst",
    line: 45,
    project: "fast-deep-equal",
    title: "Two copies of a typed array compared unequal",
    summary:
      "The ES6 comparator handled two matching `NaN` values in arrays differently after conversion to `Float64Array`.",
    example:
      "A chart uses `NaN` for a missing reading. Comparing two copies of `[1, NaN]` returned `true`. Storing those same readings in two typed arrays made the comparison return `false`, even though neither reading changed.",
    cause:
      "The typed array loop used strict inequality for each pair of readings. In JavaScript, `NaN !== NaN` is true. The patch uses the comparator's own element check, which already handles two missing readings in ordinary arrays.",
    action: "compare(true, false)",
    observation: "isEqual",
    actual: false,
    expected: true,
    invariant: "sameReadings",
    property:
      "The model compares pairs of readings. The last reading can be a number or `NaN`, and the first can change. Moving the readings into typed arrays should preserve the result.",
    trace: String.raw`State 1: <Initial predicate>
/\ isEqual = TRUE
/\ isSameArray = TRUE

State 2: <compare(TRUE,FALSE)>
/\ isEqual = FALSE
/\ isSameArray = TRUE`,
    states: 2,
    dependencies: ["dot@1.1.3"],
    model: `import equal from "./package/es6/index.js";

let isEqual = true;
let isSameArray = true;

export const compare = (isMissing: boolean, didChange: boolean) => {
  const last = isMissing ? NaN : 2;
  const left = [1, last];
  const right = [didChange ? 3 : 1, last];
  isSameArray = equal(left, right);
  isEqual = equal(new Float64Array(left), new Float64Array(right));
};

export const sameReadings = () => isEqual === isSameArray;`,
    patch: `diff --git a/src/index.jst b/src/index.jst
index 5d4ee2f..1e8c1b8 100644
--- a/src/index.jst
+++ b/src/index.jst
@@ -43,5 +43,5 @@ module.exports = function equal(a, b) {
       if (length != b.length) return false;
       for (i = length; i-- !== 0;)
-        if (a[i] !== b[i]) return false;
+        if (!equal(a[i], b[i])) return false;
       return true;
     }
`,
  },
  {
    name: "node-fetch",
    version: "3.3.2",
    file: "src/response.js",
    line: 90,
    project: "node-fetch",
    title: "Cloning an error response in node-fetch lost its type",
    summary:
      '`Response.error().clone().type` returned `"default"`. Cloning a response that had followed a redirect also lost the redirect flag.',
    example:
      'A caller creates an error response and clones it for a second reader. Both readers see status zero, but only the original sees `type === "error"`. A copy of a response that followed a redirect also reports `redirected === false`.',
    cause:
      'The constructor always starts with type `"default"`. It derives `redirected` from a counter. Passing the two public properties as constructor options had no effect. The patch passes the original counter and copies the type onto the new response.',
    action: "copy(1)",
    observation: "kind",
    actual: "default",
    expected: "error",
    invariant: "keepsMetadata",
    property:
      "Node clones an ordinary response, an error response and a response with one redirect. The model checks that the clone keeps the original type and redirect flag.",
    trace: String.raw`State 1: <Initial predicate>
/\ kind = "default"
/\ isRedirected = FALSE
/\ isError = FALSE
/\ didRedirect = FALSE

State 2: <copy(1)>
/\ kind = "default"
/\ isRedirected = FALSE
/\ isError = TRUE
/\ didRedirect = FALSE`,
    states: 3,
    dependencies: ["data-uri-to-buffer@4.0.1", "fetch-blob@3.2.0", "formdata-polyfill@4.0.10"],
    record: `import Response from "./package/src/response.js";

const inputs = [new Response(), Response.error(), new Response(null, { counter: 1 })];
const results = inputs.map((response) => {
  const copy = response.clone();
  return { kind: copy.type, redirected: copy.redirected };
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let kind = "default";
let isRedirected = false;
let isError = false;
let didRedirect = false;

export const copy = (index: 0 | 1 | 2) => {
  kind = outputs[index].kind;
  isRedirected = outputs[index].redirected;
  isError = index === 1;
  didRedirect = index === 2;
};

export const keepsMetadata = () =>
  kind === (isError ? "error" : "default") && isRedirected === didRedirect;`,
    patch: `diff --git a/src/response.js b/src/response.js
index 9806c0c..08665df 100644
--- a/src/response.js
+++ b/src/response.js
@@ -88,15 +88,15 @@ export default class Response extends Body {
 \t */
 \tclone() {
-\t\treturn new Response(clone(this, this.highWaterMark), {
-\t\t\ttype: this.type,
+\t\tconst copy = new Response(clone(this, this.highWaterMark), {
 \t\t\turl: this.url,
 \t\t\tstatus: this.status,
 \t\t\tstatusText: this.statusText,
 \t\t\theaders: this.headers,
-\t\t\tok: this.ok,
-\t\t\tredirected: this.redirected,
+\t\t\tcounter: this[INTERNALS].counter,
 \t\t\tsize: this.size,
 \t\t\thighWaterMark: this.highWaterMark
 \t\t});
+\t\tcopy[INTERNALS].type = this.type;
+\t\treturn copy;
 \t}
\x20
`,
  },
  {
    name: "ajv",
    version: "8.20.0",
    file: "lib/vocabularies/validation/multipleOf.ts",
    line: 29,
    project: "Ajv",
    title: "Ajv rejected an integer as a multiple of one",
    summary: "An integer schema accepted `10 ** 21` until the caller added `multipleOf: 1`.",
    example:
      "Every integer is a multiple of one. Ajv accepted `10 ** 20` with both rules, but it rejected `10 ** 21`. The quotient is exact in each case. The difference is how JavaScript prints it.",
    cause:
      "Ajv passed the quotient to `parseInt()`. JavaScript writes `10 ** 21` as `1e+21`, so `parseInt()` stopped at the exponent and returned 1. The patch checks for a fractional remainder without converting the quotient to text.",
    action: "validate(21)",
    observation: "isAccepted",
    actual: false,
    expected: true,
    invariant: "acceptsIntegers",
    property:
      "Node compiles an integer schema with and without `multipleOf: 1`. The model checks that the extra rule leaves the result unchanged for four powers of ten.",
    trace: String.raw`State 1: <Initial predicate>
/\ isAccepted = TRUE
/\ isInteger = TRUE

State 2: <validate(21)>
/\ isAccepted = FALSE
/\ isInteger = TRUE`,
    states: 1,
    compile: { entry: "lib/ajv.ts", outDir: "dist" },
    dependencies: [
      "fast-deep-equal@3.1.3",
      "fast-uri@3.1.9",
      "json-schema-traverse@1.0.0",
      "require-from-string@2.0.2",
    ],
    record: `import Ajv from "./package/dist/ajv.js";

const ajv = new Ajv();
const integer = ajv.compile({ type: "integer" });
const multiple = ajv.compile({ type: "integer", multipleOf: 1 });
const results = [19, 20, 21, 22].map((power) => ({
  integer: integer(10 ** power),
  multiple: multiple(10 ** power),
}));
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let isAccepted = true;
let isInteger = true;

export const validate = (power: 19 | 20 | 21 | 22) => {
  const result = outputs[power - 19];
  isAccepted = result.multiple;
  isInteger = result.integer;
};

export const acceptsIntegers = () => isAccepted === isInteger;`,
    patch: `diff --git a/lib/vocabularies/validation/multipleOf.ts b/lib/vocabularies/validation/multipleOf.ts
index 1fd79ab..f0e0b1f 100644
--- a/lib/vocabularies/validation/multipleOf.ts
+++ b/lib/vocabularies/validation/multipleOf.ts
@@ -27,5 +27,5 @@ const def: CodeKeywordDefinition = {
     const invalid = prec
       ? _\`Math.abs(Math.round(\${res}) - \${res}) > 1e-\${prec}\`
-      : _\`\${res} !== parseInt(\${res})\`
+      : _\`\${res} % 1 !== 0\`
     cxt.fail$data(_\`(\${schemaCode} === 0 || (\${res} = \${data}/\${schemaCode}, \${invalid}))\`)
   },
`,
  },
  {
    name: "valibot",
    version: "1.6.0",
    file: "library/src/methods/cache/cache.ts",
    line: 87,
    project: "Valibot",
    title: "Valibot returned the first symbol twice",
    summary:
      "A cached symbol schema returned the previous input for a different symbol, even when the two had different descriptions.",
    example:
      'Two plugins each create a key with `Symbol("item")`. They use the same description, but each key is unique. After Valibot parsed the first key, parsing the second through the same cached schema returned the first key again.',
    cause:
      "The cache used the string `symbol` for every symbol. A description can't identify a symbol either, because two keys can share a name. The patch skips the cache for symbols in both parsers. Other inputs keep their usual cache behavior.",
    action: "parseKeys(false, false)",
    observation: "isSecondKey",
    actual: false,
    expected: true,
    invariant: "preservesKeys",
    property:
      "The model parses two keys through one cached schema. It tries reusing the first key and creating a fresh key with the same or a different description. Each parse should return the key it received.",
    trace: String.raw`State 1: <Initial predicate>
/\ didParse = FALSE
/\ isFirstKey = FALSE
/\ isSecondKey = FALSE

State 2: <parseKeys(FALSE,FALSE)>
/\ didParse = TRUE
/\ isFirstKey = TRUE
/\ isSecondKey = FALSE`,
    states: 4,
    bundle: "browser",
    entry: "library/src/index.ts",
    model: `import { cache, parse, symbol } from "./module.js";

let didParse = false;
let isFirstKey = false;
let isSecondKey = false;

export const parseKeys = (isReused: boolean, hasOtherName: boolean) => {
  if (didParse) return;
  didParse = true;
  const schema = cache(symbol());
  const first = Symbol("item");
  const second = isReused ? first : Symbol(hasOtherName ? "other" : "item");
  isFirstKey = parse(schema, first) === first;
  isSecondKey = parse(schema, second) === second;
};

export const preservesKeys = () => !didParse || (isFirstKey && isSecondKey);`,
    patch: `diff --git a/library/src/methods/cache/cache.ts b/library/src/methods/cache/cache.ts
index 5f652f5..417a245 100644
--- a/library/src/methods/cache/cache.ts
+++ b/library/src/methods/cache/cache.ts
@@ -85,4 +85,7 @@ export function cache(
     cache: new _LruCache(config),
     '~run'(dataset, runConfig) {
+      if (typeof dataset.value === 'symbol') {
+        return schema['~run'](dataset, runConfig);
+      }
       const key = this.cache.key(dataset.value, runConfig);
       let outputDataset = this.cache.get(key);
diff --git a/library/src/methods/cache/cacheAsync.ts b/library/src/methods/cache/cacheAsync.ts
index dd9b4f6..fcf6261 100644
--- a/library/src/methods/cache/cacheAsync.ts
+++ b/library/src/methods/cache/cacheAsync.ts
@@ -136,4 +136,7 @@ export function cacheAsync(
     async '~run'(dataset, runConfig) {
       // Create cache key based on input and config
+      if (typeof dataset.value === 'symbol') {
+        return schema['~run'](dataset, runConfig);
+      }
       const key = this.cache.key(dataset.value, runConfig);
\x20
`,
  },
  {
    name: "valtio",
    version: "2.3.2",
    file: "src/vanilla.ts",
    line: 154,
    project: "Valtio",
    title: "Valtio still listened to a removed item",
    summary: "After an array shrank, editing a removed item notified the array's subscribers.",
    example:
      "An editor keeps a reference to the first item in a list. Setting `list.length = 0` clears the list and notifies subscribers. Editing the old item then triggers another notification, even though the list is still empty.",
    cause:
      "JavaScript drops the extra elements when it sets an array's length. This skips the proxy's delete handler, which usually detaches each child listener. The patch detaches the listeners for the indices that disappeared.",
    action: "edit(0, 0)",
    observation: "calls",
    actual: 1,
    expected: 0,
    invariant: "onlyCurrentItems",
    property:
      "Node subscribes to a list of two items and records the notifications from editing either item after a resize. The model tries lengths zero, one and two. Only an item that remains in the list should trigger a notification.",
    trace: String.raw`State 1: <Initial predicate>
/\ calls = 0
/\ isPresent = FALSE

State 2: <edit(0,0)>
/\ calls = 1
/\ isPresent = FALSE`,
    states: 2,
    bundle: "browser",
    dependencies: ["proxy-compare@3.0.1"],
    record: `import { proxy, subscribe } from "./module.js";

const results = [0, 1, 2].map((length) =>
  [0, 1].map((index) => {
    const list = proxy([{ value: 0 }, { value: 0 }]);
    const item = list[index];
    let calls = 0;
    const unsubscribe = subscribe(list, () => { calls++; }, true);
    list.length = length;
    const initial = calls;
    item.value++;
    unsubscribe();
    return calls - initial;
  }),
);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let calls = 0;
let isPresent = false;

export const edit = (length: 0 | 1 | 2, index: 0 | 1) => {
  calls = outputs[length][index];
  isPresent = index < length;
};

export const onlyCurrentItems = () => calls === (isPresent ? 1 : 0);`,
    patch: `diff --git a/src/vanilla.ts b/src/vanilla.ts
index b6698b0..9713445 100644
--- a/src/vanilla.ts
+++ b/src/vanilla.ts
@@ -153,4 +153,9 @@ const createHandlerDefault = <T extends object>(
     addPropListener(prop, nextValue)
     Reflect.set(target, prop, nextValue, receiver)
+    if (prop === 'length' && Array.isArray(target)) {
+      for (let index = target.length; index < prevValue; index++) {
+        removePropListener(String(index))
+      }
+    }
     notifyUpdate(createOp?.('set', prop, value, prevValue))
     return true
`,
  },
  {
    name: "file-entry-cache",
    version: "11.1.5",
    file: "packages/file-entry-cache/src/index.ts",
    line: 819,
    project: "file-entry-cache",
    title: "A renamed directory lost a dollar sign in file-entry-cache",
    summary: "Renaming a cache key from `package` to `archive-$$` left the file under `archive-$`.",
    example:
      "A build tool keeps a cache of file metadata. It asks the cache to move its entries from `package` to `archive-$$`. Looking up `archive-$$/package.json` then misses, because the cache saved the entry under `archive-$/package.json`.",
    cause:
      "The directory name became a replacement pattern in `String.replace()`. In a replacement pattern, `$$` means one dollar sign and `$&` means the matched text. The patch joins the new directory name to the part of the key after the old prefix.",
    action: "rename(1)",
    observation: "key",
    actual: "archive-$/package.json",
    expected: "archive-$$/package.json",
    invariant: "keepsPrefix",
    property:
      "Node caches a file descriptor and renames its directory to each of three names. The model checks that the new key uses the requested name and keeps the file name.",
    trace: String.raw`State 1: <Initial predicate>
/\ key = ""
/\ expected = ""

State 2: <rename(1)>
/\ key = "archive-$/package.json"
/\ expected = "archive-$$/package.json"`,
    states: 4,
    bundle: "node",
    dependencies: ["flat-cache@6.1.23"],
    record: `import { FileEntryCache } from "./module.js";

const results = ["archive", "archive-$$", "archive-$&"].map((prefix) => {
  const cache = new FileEntryCache();
  cache.getFileDescriptor("package/package.json");
  cache.renameCacheKeys("package", prefix);
  return { prefix, key: cache.cache.keys()[0] };
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let key = "";
let expected = "";

export const rename = (index: 0 | 1 | 2) => {
  key = outputs[index].key;
  expected = outputs[index].prefix + "/package.json";
};

export const keepsPrefix = () => key === expected;`,
    patch: `diff --git a/packages/file-entry-cache/src/index.ts b/packages/file-entry-cache/src/index.ts
index 0715de0..b58b421 100644
--- a/packages/file-entry-cache/src/index.ts
+++ b/packages/file-entry-cache/src/index.ts
@@ -817,5 +817,5 @@ export class FileEntryCache {
 \t\t\t/* v8 ignore next -- @preserve */
 \t\t\tif (key.startsWith(oldPath)) {
-\t\t\t\tconst newKey = key.replace(oldPath, newPath);
+\t\t\t\tconst newKey = newPath + key.slice(oldPath.length);
 \t\t\t\tconst meta = this._cache.getKey(key);
 \t\t\t\tthis._cache.removeKey(key);
`,
  },
  {
    name: "reselect",
    version: "5.3.0",
    file: "src/weakMapMemoize.ts",
    line: 405,
    project: "Reselect",
    title: "Reselect reused a result after clearing its cache",
    summary:
      "With `resultEqualityCheck` set, the first call after `clearCache()` returned the old array and left `resultsCount()` at zero.",
    example:
      "A selector returns a new array of IDs and compares its contents to the previous result. Usually this lets the caller reuse the old array. After `clearCache()`, the selector computed a new array but returned the old one. Its result counter still read zero.",
    cause:
      "The cache kept a separate reference to the last result for equality checks. Clearing the cache dropped the lookup tables and reset the counter, but left that reference in place. The patch clears it too.",
    action: "reset(true, true)",
    observation: "count",
    actual: 0,
    expected: 1,
    invariant: "startsFresh",
    property:
      "The model calls a memoized function, clears its cache and calls it again. It varies the input and whether the function compares results. After a reset, the first call should return a fresh array and count one result.",
    trace: String.raw`State 1: <Initial predicate>
/\ count = 1
/\ isFresh = TRUE

State 2: <reset(TRUE,TRUE)>
/\ count = 0
/\ isFresh = FALSE`,
    states: 1,
    bundle: "node",
    model: `import { weakMapMemoize } from "./module.js";

let count = 1;
let isFresh = true;

export const reset = (shouldCompare: boolean, isSame: boolean) => {
  const compare = (left: number[], right: number[]) => left[0] === right[0];
  const select = weakMapMemoize((id: number) => [id], {
    resultEqualityCheck: shouldCompare ? compare : undefined,
  });
  const first = select(1);
  select.clearCache();
  isFresh = select(isSame ? 1 : 2) !== first;
  count = select.resultsCount();
};

export const startsFresh = () => count === 1 && isFresh;`,
    patch: `diff --git a/src/weakMapMemoize.ts b/src/weakMapMemoize.ts
index 20ca8bc..b42aba6 100644
--- a/src/weakMapMemoize.ts
+++ b/src/weakMapMemoize.ts
@@ -406,4 +406,5 @@ export function weakMapMemoize<Func extends AnyFunction>(
     fnNode = createCacheNode()
     prevNode = null
+    lastResult = undefined
     insertionCount = 0
     memoized.resetResultsCount()
`,
  },
  {
    name: "rxjs",
    version: "7.8.2",
    file: "src/internal/operators/isEmpty.ts",
    line: 72,
    project: "RxJS",
    title: "RxJS said a stream was both empty and nonempty",
    summary:
      "If a subscriber completed the source while handling `isEmpty()`, it received `false` and then `true`.",
    example:
      "A stream emits one item. The subscriber gets `false` from `isEmpty()` and closes the source. Before that callback returns, RxJS sends `true` to the same subscriber. An empty stream should be the only way to get `true`.",
    cause:
      "The operator still listened to the source while delivering its answer. Closing the source ran the handler for an empty stream. The patch detaches the source before sending a final answer. It makes the same change in `every`, `sequenceEqual`, `find`, `findIndex` and inclusive `takeWhile`. The two search operators share one implementation.",
    action: "read(0, true)",
    observation: "answers",
    actual: "false,true",
    expected: "false",
    invariant: "oneAnswer",
    property:
      "Node sends one item to three operators that should each answer `false`. The subscriber either completes the source during the callback or waits for the callback to return. The model checks that each operator answers once.",
    trace: String.raw`State 1: <Initial predicate>
answers = "false"

State 2: <read(0,TRUE)>
answers = "false,true"`,
    states: 1,
    bundle: "node",
    entry: "src/index.ts",
    record: `import { Subject, every, isEmpty, of, sequenceEqual } from "./module.js";

const operators = [isEmpty(), every(() => false), sequenceEqual(of(2))];
const results = operators.map((operator) =>
  [false, true].map((isNested) => {
    const source = new Subject<number>();
    const answers: boolean[] = [];
    source.pipe(operator).subscribe((answer) => {
      answers.push(answer);
      if (isNested) source.complete();
    });
    source.next(1);
    source.complete();
    return answers.join(",");
  }),
);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let answers = "false";

export const read = (operator: 0 | 1 | 2, isNested: boolean) => {
  answers = outputs[operator][isNested ? 1 : 0];
};

export const oneAnswer = () => answers === "false";`,
    patch: `diff --git a/src/internal/operators/every.ts b/src/internal/operators/every.ts
index a6a86bf..b35fd0d 100644
--- a/src/internal/operators/every.ts
+++ b/src/internal/operators/every.ts
@@ -48,19 +48,19 @@ export function every<T>(
   return operate((source, subscriber) => {
     let index = 0;
-    source.subscribe(
-      createOperatorSubscriber(
-        subscriber,
-        (value) => {
-          if (!predicate.call(thisArg, value, index++, source)) {
-            subscriber.next(false);
-            subscriber.complete();
-          }
-        },
-        () => {
-          subscriber.next(true);
+    const operator = createOperatorSubscriber<T>(
+      subscriber,
+      (value) => {
+        if (!predicate.call(thisArg, value, index++, source)) {
+          operator.unsubscribe();
+          subscriber.next(false);
           subscriber.complete();
         }
-      )
+      },
+      () => {
+        subscriber.next(true);
+        subscriber.complete();
+      }
     );
+    source.subscribe(operator);
   });
 }
diff --git a/src/internal/operators/find.ts b/src/internal/operators/find.ts
index 0697abf..db4844d 100644
--- a/src/internal/operators/find.ts
+++ b/src/internal/operators/find.ts
@@ -77,20 +77,20 @@ export function createFind<T>(
   return (source: Observable<T>, subscriber: Subscriber<any>) => {
     let index = 0;
-    source.subscribe(
-      createOperatorSubscriber(
-        subscriber,
-        (value) => {
-          const i = index++;
-          if (predicate.call(thisArg, value, i, source)) {
-            subscriber.next(findIndex ? i : value);
-            subscriber.complete();
-          }
-        },
-        () => {
-          subscriber.next(findIndex ? -1 : undefined);
+    const operator = createOperatorSubscriber<T>(
+      subscriber,
+      (value) => {
+        const i = index++;
+        if (predicate.call(thisArg, value, i, source)) {
+          operator.unsubscribe();
+          subscriber.next(findIndex ? i : value);
           subscriber.complete();
         }
-      )
+      },
+      () => {
+        subscriber.next(findIndex ? -1 : undefined);
+        subscriber.complete();
+      }
     );
+    source.subscribe(operator);
   };
 }
diff --git a/src/internal/operators/isEmpty.ts b/src/internal/operators/isEmpty.ts
index 5de8deb..b8bd817 100644
--- a/src/internal/operators/isEmpty.ts
+++ b/src/internal/operators/isEmpty.ts
@@ -66,17 +66,17 @@ import { createOperatorSubscriber } from './OperatorSubscriber';
 export function isEmpty<T>(): OperatorFunction<T, boolean> {
   return operate((source, subscriber) => {
-    source.subscribe(
-      createOperatorSubscriber(
-        subscriber,
-        () => {
-          subscriber.next(false);
-          subscriber.complete();
-        },
-        () => {
-          subscriber.next(true);
-          subscriber.complete();
-        }
-      )
+    const operator = createOperatorSubscriber<T>(
+      subscriber,
+      () => {
+        operator.unsubscribe();
+        subscriber.next(false);
+        subscriber.complete();
+      },
+      () => {
+        subscriber.next(true);
+        subscriber.complete();
+      }
     );
+    source.subscribe(operator);
   });
 }
diff --git a/src/internal/operators/sequenceEqual.ts b/src/internal/operators/sequenceEqual.ts
index a6f9bec..7f37b91 100644
--- a/src/internal/operators/sequenceEqual.ts
+++ b/src/internal/operators/sequenceEqual.ts
@@ -73,4 +73,6 @@ export function sequenceEqual<T>(
     /** A utility to emit and complete */
     const emit = (isEqual: boolean) => {
+      left.unsubscribe();
+      right.unsubscribe();
       subscriber.next(isEqual);
       subscriber.complete();
@@ -120,6 +122,8 @@ export function sequenceEqual<T>(
\x20
     // Subscribe to each source.
-    source.subscribe(createSubscriber(aState, bState));
-    innerFrom(compareTo).subscribe(createSubscriber(bState, aState));
+    const left = createSubscriber(aState, bState);
+    const right = createSubscriber(bState, aState);
+    source.subscribe(left);
+    innerFrom(compareTo).subscribe(right);
   });
 }
diff --git a/src/internal/operators/takeWhile.ts b/src/internal/operators/takeWhile.ts
index b48e34c..82aa582 100644
--- a/src/internal/operators/takeWhile.ts
+++ b/src/internal/operators/takeWhile.ts
@@ -56,11 +56,11 @@ export function takeWhile<T>(predicate: (value: T, index: number) => boolean, in
   return operate((source, subscriber) => {
     let index = 0;
-    source.subscribe(
-      createOperatorSubscriber(subscriber, (value) => {
-        const result = predicate(value, index++);
-        (result || inclusive) && subscriber.next(value);
-        !result && subscriber.complete();
-      })
-    );
+    const operator = createOperatorSubscriber<T>(subscriber, (value) => {
+      const result = predicate(value, index++);
+      if (!result) operator.unsubscribe();
+      (result || inclusive) && subscriber.next(value);
+      !result && subscriber.complete();
+    });
+    source.subscribe(operator);
   });
 }
`,
  },
  {
    name: "json5",
    version: "2.2.3",
    file: "lib/stringify.js",
    line: 238,
    project: "JSON5",
    title: "JSON5 visited items that a callback had just added",
    summary:
      "A replacer that appended `3` while serializing `[1, 2]` produced `[1,2,3]`. The same callback with `JSON.stringify()` produced `[1,2]`.",
    example:
      "A callback adds a total to the end of an array while processing the first item. JSON5 calls the callback again on the total. When parsing, a reviver that doubles the original values also doubles the new total. The result is `[2,4,6]` instead of `[2,4,3]`.",
    cause:
      "The two loops checked the current array length after each callback. The patch saves the original length before visiting the first item. A callback can still edit an existing item before JSON5 reaches it.",
    action: "visit(false, true)",
    observation: "values",
    actual: "[1,2,3]",
    expected: "[1,2]",
    invariant: "sameVisits",
    property:
      "JSON5 documents compatibility with the JSON API. Node runs both libraries on the same arrays with and without an append. The model compares what each replacer serializes and what each reviver returns.",
    trace: String.raw`State 1: <Initial predicate>
/\ values = ""
/\ reference = ""

State 2: <visit(FALSE,TRUE)>
/\ values = "[1,2,3]"
/\ reference = "[1,2]"`,
    states: 4,
    record: `import JSON5 from "./package/lib/index.js";

const results = [false, true].map((shouldParse) =>
  [false, true].map((shouldAppend) => {
    function visit(this: number[], key: string, value: number | number[]) {
      if (shouldAppend && key === "0") this.push(3);
      return shouldParse && typeof value === "number" ? value * 2 : value;
    }
    return [JSON, JSON5].map((library) =>
      shouldParse
        ? JSON.stringify(library.parse("[1,2]", visit))
        : library.stringify([1, 2], visit),
    );
  }),
);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let values = "";
let reference = "";

export const visit = (shouldParse: boolean, shouldAppend: boolean) => {
  const result = outputs[shouldParse ? 1 : 0][shouldAppend ? 1 : 0];
  reference = result[0];
  values = result[1];
};

export const sameVisits = () => values === reference;`,
    patch: `diff --git a/lib/parse.js b/lib/parse.js
index da2078a..522d3fe 100644
--- a/lib/parse.js
+++ b/lib/parse.js
@@ -44,5 +44,6 @@ function internalize (holder, name, reviver) {
     if (value != null && typeof value === 'object') {
         if (Array.isArray(value)) {
-            for (let i = 0; i < value.length; i++) {
+            const length = value.length
+            for (let i = 0; i < length; i++) {
                 const key = String(i)
                 const replacement = internalize(value, key, reviver)
diff --git a/lib/stringify.js b/lib/stringify.js
index 7cb3b0e..64c5a06 100644
--- a/lib/stringify.js
+++ b/lib/stringify.js
@@ -236,5 +236,6 @@ module.exports = function stringify (value, replacer, space) {
\x20
         let partial = []
-        for (let i = 0; i < value.length; i++) {
+        const length = value.length
+        for (let i = 0; i < length; i++) {
             const propertyString = serializeProperty(String(i), value)
             partial.push((propertyString !== undefined) ? propertyString : 'null')
`,
  },
  {
    name: "mobx",
    version: "7.1.8",
    file: "packages/mobx/src/types/observablearray.ts",
    line: 179,
    project: "MobX",
    title: "Splitting an array in half left an extra item in MobX",
    summary:
      "For a list of three items, `splice(list.length / 2)` removed one item from an observable array. A plain array removed two.",
    example:
      "A caller splits `[1, 2, 3]` at its midpoint, 1.5. JavaScript starts at index 1 and removes everything from there. MobX removed only `2`, so the first half still contained `3`.",
    cause:
      "MobX subtracted 1.5 from the length before JavaScript rounded the start index toward zero. That gave a removal count of 1.5, which JavaScript also rounded down to 1. The patch converts both arguments to integers before computing the bounds.",
    action: "split(3)",
    observation: "removed",
    actual: "2",
    expected: "2,3",
    invariant: "sameHalves",
    property:
      "Node splits plain and observable arrays of lengths two through five. The model checks both the items that come out of each array and the items left behind.",
    trace: String.raw`State 1: <Initial predicate>
/\ removed = ""
/\ expected = ""
/\ isSameList = TRUE

State 2: <split(3)>
/\ removed = "2"
/\ expected = "2,3"
/\ isSameList = FALSE`,
    states: 5,
    bundle: "node",
    entry: "packages/mobx/src/mobx.ts",
    record: `import { observable } from "./module.js";

const results = [2, 3, 4, 5].map((length) => {
  const items = Array.from({ length }, (_item, index) => index + 1);
  return [observable.array(items), items].map((list) => {
    const removed = list.splice(list.length / 2);
    return { removed: removed.join(","), left: list.join(",") };
  });
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let removed = "";
let expected = "";
let isSameList = true;

export const split = (length: 2 | 3 | 4 | 5) => {
  const result = outputs[length - 2];
  removed = result[0].removed;
  expected = result[1].removed;
  isSameList = result[0].left === result[1].left;
};

export const sameHalves = () => removed === expected && isSameList;`,
    patch: `diff --git a/packages/mobx/src/types/observablearray.ts b/packages/mobx/src/types/observablearray.ts
index 31b1630..0862d4b 100644
--- a/packages/mobx/src/types/observablearray.ts
+++ b/packages/mobx/src/types/observablearray.ts
@@ -177,7 +177,6 @@ export class ObservableArrayAdministration
         const length = this.values_.length
\x20
-        if (index === undefined) {
-            index = 0
-        } else if (index > length) {
+        index = Math.trunc(index) || 0
+        if (index > length) {
             index = length
         } else if (index < 0) {
@@ -190,5 +189,5 @@ export class ObservableArrayAdministration
             deleteCount = 0
         } else {
-            deleteCount = Math.max(0, Math.min(deleteCount, length - index))
+            deleteCount = Math.max(0, Math.min(Math.trunc(deleteCount) || 0, length - index))
         }
\x20
`,
  },
  {
    name: "micromatch",
    version: "4.0.8",
    file: "index.js",
    line: 267,
    project: "Micromatch",
    title: "Micromatch counted a file that the next pattern excluded",
    summary:
      'With `*.js` and `!foo.js`, `some(["foo.js"], patterns)` returned `true` even though the filter excluded the only file.',
    example:
      "A build step runs if any changed file matches `*.js` except `foo.js`. When only `foo.js` changed, `some()` said to run the build. The [example in the package documentation](https://github.com/micromatch/micromatch/blob/8bd704ec0d9894693d35da425d827819916be920/README.md#L297) expects `false` for the same call.",
    cause:
      "The loop returned as soon as one pattern matched. It never checked whether a later pattern removed the file. The patch tests each file against the full list of patterns and stops at the first file that remains. It disables options that would return a pattern or throw on an empty match.",
    action: "select(0)",
    observation: "hasMatch",
    actual: true,
    expected: false,
    invariant: "agreesWithList",
    property:
      "Node runs both `some()` and the file filter on four change lists. The model checks whether the boolean result agrees with the filtered list.",
    trace: String.raw`State 1: <Initial predicate>
/\ hasMatch = FALSE
/\ count = 0

State 2: <select(0)>
/\ hasMatch = TRUE
/\ count = 0`,
    states: 2,
    dependencies: ["picomatch@2.3.2", "braces@3.0.3"],
    record: `import match from "./package/index.js";

const rules = ["*.js", "!foo.js"];
const changes = [["foo.js"], ["bar.js"], ["foo.js", "bar.js"], ["notes.md"]];
const results = changes.map((files) => ({
  hasMatch: match.some(files, rules),
  count: match(files, rules).length,
}));
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let hasMatch = false;
let count = 0;

export const select = (index: 0 | 1 | 2 | 3) => {
  hasMatch = outputs[index].hasMatch;
  count = outputs[index].count;
};

export const agreesWithList = () => hasMatch === (count > 0);`,
    patch: `diff --git a/index.js b/index.js
index cb9d9ef..fcd9611 100644
--- a/index.js
+++ b/index.js
@@ -263,13 +263,6 @@ micromatch.matchKeys = (obj, patterns, options) => {
\x20
 micromatch.some = (list, patterns, options) => {
-  let items = [].concat(list);
-
-  for (let pattern of [].concat(patterns)) {
-    let isMatch = picomatch(String(pattern), options);
-    if (items.some(item => isMatch(item))) {
-      return true;
-    }
-  }
-  return false;
+  const opts = { ...options, failglob: false, nonull: false, nullglob: false };
+  return [].concat(list).some(item => micromatch(item, patterns, opts).length > 0);
 };
\x20
`,
  },
  {
    name: "immer",
    version: "11.2.14",
    file: "src/plugins/patches.ts",
    line: 260,
    project: "Immer",
    title: "An Immer patch wrote to a different map key",
    summary:
      'Updating a map entry under `["todos"]` changed its value to 2. Replaying the patch left it at 1 and added a new entry under `"todos"`.',
    example:
      "A caller keeps an array as the key for a list of tasks. Updating the task count changes the map from one task to two. Applying Immer's patch to the original map gives two entries instead. One still has the old count.",
    cause:
      'The patch builder called `path.concat(key)`. JavaScript spreads the elements of an array passed to `concat()`, so the path held the string `"todos"`. Wrapping the key in an array keeps the original key as a single step in the path.',
    action: "replay(true, 2)",
    observation: "value",
    actual: 1,
    expected: 2,
    invariant: "sameMap",
    property:
      "Node updates maps with a string key or an array key, then applies the generated patches. The model checks that the replay has one entry and the same count as the direct update.",
    trace: String.raw`State 1: <Initial predicate>
/\ value = 1
/\ expected = 1
/\ size = 1

State 2: <replay(TRUE,2)>
/\ value = 1
/\ expected = 2
/\ size = 2`,
    states: 2,
    bundle: "node",
    entry: "src/immer.ts",
    record: `import { applyPatches, enableMapSet, enablePatches, produceWithPatches } from "./module.js";

enableMapSet();
enablePatches();
const results = ["todos", ["todos"]].map((key) =>
  [1, 2].map((count) => {
    const original = new Map([[key, 1]]);
    const [updated, changes] = produceWithPatches(original, (draft) => {
      draft.set(key, count);
    });
    const copy = applyPatches(original, changes);
    return { value: copy.get(key), size: copy.size, expected: updated.get(key) };
  }),
);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let value = 1;
let expected = 1;
let size = 1;

export const replay = (isArray: boolean, count: 1 | 2) => {
  const result = outputs[isArray ? 1 : 0][count - 1];
  value = result.value;
  expected = result.expected;
  size = result.size;
};

export const sameMap = () => size === 1 && value === expected;`,
    patch: `diff --git a/src/plugins/patches.ts b/src/plugins/patches.ts
index c7c254b..fc4d592 100644
--- a/src/plugins/patches.ts
+++ b/src/plugins/patches.ts
@@ -258,5 +258,5 @@ export function enablePatches() {
 \t\t\tconst op = !assignedValue ? REMOVE : has(base_, key) ? REPLACE : ADD
 \t\t\tif (origValue === value && op === REPLACE) return
-\t\t\tconst path = basePath.concat(key as any)
+\t\t\tconst path = basePath.concat([key])
 \t\t\tpatches.push(
 \t\t\t\top === REMOVE
`,
  },
  {
    name: "memoizee",
    version: "0.4.17",
    file: "ext/promise.js",
    line: 58,
    project: "Memoizee",
    title: "An old rejection evicted a new promise in Memoizee",
    summary:
      "After a caller cleared the cache and started a second request, the first request failed. The next lookup started a third request while the second was still pending.",
    example:
      "A caller caches a promise that loads settings. It clears the cache and starts a fresh load. The first load fails. A second caller should share the pending load, but Memoizee has already dropped it from the cache.",
    cause:
      "The callbacks looked up the pending call by its cache key. Both loads used the same key. The patch checks which promise owns the key before recording a result or deleting an entry. A late callback from the first load leaves the new one alone.",
    action: "settle(false, true)",
    observation: "calls",
    actual: 3,
    expected: 2,
    invariant: "sharesSecondCall",
    property:
      "Node removes the first promise with `delete()` or `clear()`. After starting a replacement, it resolves or rejects the first promise. The model checks that another lookup still leaves the call count at two.",
    trace: String.raw`State 1: <Initial predicate>
calls = 0

State 2: <settle(FALSE,TRUE)>
calls = 3`,
    states: 2,
    dependencies: [
      "d@1.0.2",
      "es5-ext@0.10.64",
      "es6-weak-map@2.0.3",
      "event-emitter@0.3.7",
      "is-promise@2.2.2",
      "lru-queue@0.1.0",
      "next-tick@1.1.0",
      "timers-ext@0.1.8",
    ],
    record: `import memoize from "./package/index.js";
import { setImmediate } from "node:timers/promises";

const counts: number[][] = [];
for (const clearAll of [false, true]) {
  const row: number[] = [];
  for (const rejectFirst of [false, true]) {
    const first = Promise.withResolvers<void>();
    const second = Promise.withResolvers<void>();
    let calls = 0;
    const load = memoize(() => {
      calls++;
      return calls === 1 ? first.promise : second.promise;
    }, { promise: true });
    load();
    if (clearAll) load.clear();
    else load.delete();
    load();
    if (rejectFirst) first.reject(new Error("first load failed"));
    else first.resolve();
    await setImmediate();
    load();
    row.push(calls);
    second.resolve();
  }
  counts.push(row);
}
console.log(JSON.stringify(counts));`,
    model: `import { outputs } from "./outputs.ts";

let calls = 0;

export const settle = (clearAll: boolean, rejectFirst: boolean) => {
  calls = outputs[clearAll ? 1 : 0][rejectFirst ? 1 : 0];
};

export const sharesSecondCall = () => calls === 0 || calls === 2;`,
    patch: `diff --git a/ext/promise.js b/ext/promise.js
index 4b7163c..868bbe5 100644
--- a/ext/promise.js
+++ b/ext/promise.js
@@ -29,5 +29,5 @@ require("../lib/registered-extensions").promise = function (mode, conf) {
 \t// After not from cache call
 \tconf.on("set", function (id, ignore, promise) {
-\t\tvar isFailed = false;
+\t\tvar isFailed = false, original = promise;
\x20
 \t\tif (!isPromise(promise)) {
@@ -49,5 +49,5 @@ require("../lib/registered-extensions").promise = function (mode, conf) {
 \t\t\t\t);
 \t\t\t}
-\t\t\tif (!count) return; // Deleted from cache before resolved
+\t\t\tif (!count || promises[id] !== original) return;
 \t\t\tdelete waiting[id];
 \t\t\tcache[id] = result;
@@ -56,5 +56,5 @@ require("../lib/registered-extensions").promise = function (mode, conf) {
 \t\tvar onFailure = function () {
 \t\t\tisFailed = true;
-\t\t\tif (!waiting[id]) return; // Deleted from cache (or succeed in case of finally)
+\t\t\tif (!waiting[id] || promises[id] !== original) return;
 \t\t\tdelete waiting[id];
 \t\t\tdelete promises[id];
`,
  },
  {
    name: "braces",
    version: "3.0.3",
    file: "lib/compile.js",
    line: 32,
    project: "braces",
    title: "Compiling a pattern dropped a file in braces",
    summary:
      "Expanding `photo{1,,2}` produced `photo1`, `photo` and `photo2`. The compiled pattern matched only the numbered names.",
    example:
      "A photo collection has an original called `photo` and two copies called `photo1` and `photo2`. The empty choice between two commas stands for the original. The compiler returned `photo(1|2)`, leaving no way to match the original.",
    cause:
      "The compiler skipped every comma after the first in a row. At the end of a group, a single separator already allows an empty choice. Between two names, the compiler needs a second separator. The patch keeps it and produces `photo(1||2)`.",
    action: "compare(2)",
    observation: "matches",
    actual: false,
    expected: true,
    invariant: "keepsOriginal",
    property:
      "The model puts the empty choice at the start, middle or end of the list, or leaves it out. It checks that the compiled pattern matches `photo` exactly when the expanded list contains it.",
    trace: String.raw`State 1: <Initial predicate>
/\ matches = FALSE
/\ included = FALSE

State 2: <compare(2)>
/\ matches = FALSE
/\ included = TRUE`,
    states: 3,
    bundle: "browser",
    entry: "index.js",
    dependencies: ["fill-range@7.1.1"],
    model: `import braces from "./module.js";

let matches = false;
let included = false;

export const compare = (position: 0 | 1 | 2 | 3) => {
  const choices = ["1,2", ",1,2", "1,,2", "1,2,"];
  const pattern = "photo{" + choices[position] + "}";
  included = braces.expand(pattern).includes("photo");
  matches = new RegExp("^" + braces.compile(pattern) + "$").test("photo");
};

export const keepsOriginal = () => matches === included;`,
    patch: `diff --git a/lib/compile.js b/lib/compile.js
index dce69be..37c973c 100644
--- a/lib/compile.js
+++ b/lib/compile.js
@@ -5,5 +5,5 @@ const utils = require('./utils');
\x20
 const compile = (ast, options = {}) => {
-  const walk = (node, parent = {}) => {
+  const walk = (node, parent = {}, next) => {
     const invalidBlock = utils.isInvalidBrace(parent);
     const invalidNode = node.invalid === true && options.escapeInvalid === true;
@@ -30,5 +30,7 @@ const compile = (ast, options = {}) => {
\x20
     if (node.type === 'comma') {
-      return node.prev.type === 'comma' ? '' : invalid ? node.value : '|';
+      if (invalid) return node.value;
+      if (node.prev.type !== 'comma') return '|';
+      return next && next.type !== 'close' && next.type !== 'comma' ? '|' : '';
     }
\x20
@@ -47,6 +49,6 @@ const compile = (ast, options = {}) => {
\x20
     if (node.nodes) {
-      for (const child of node.nodes) {
-        output += walk(child, node);
+      for (let index = 0; index < node.nodes.length; index++) {
+        output += walk(node.nodes[index], node, node.nodes[index + 1]);
       }
     }
`,
  },
  {
    name: "@reduxjs/toolkit",
    version: "2.16.0",
    slug: "redux-toolkit",
    file: "packages/toolkit/src/entities/sorted_state_adapter.ts",
    line: 77,
    project: "Redux Toolkit",
    title: "A sorted list showed the same row twice in Redux Toolkit",
    summary:
      'Adding IDs `1` and `"1"` left one entry in the lookup table. The sorted adapter returned that entry twice.',
    example:
      'A list receives the same book from two sources. One writes its ID as the number `1`, the other as the string `"1"`. The first book has the title `Draft`, the second `Final`. After `addMany()`, the sorted selector returned two copies of `Final`. The unsorted adapter kept one copy of `Draft`.',
    cause:
      'The adapter stored books in an object and checked for duplicate IDs in a set. Object keys turn both IDs into `"1"`, while a set treats them as distinct. The patch compares the string form of each ID before adding a book or deciding whether to update it. The books keep their original ID types.',
    action: "add(true, false)",
    observation: "rows",
    actual: 2,
    expected: 1,
    invariant: "oneRowPerBook",
    property:
      "Node adds two books to a sorted list. The first ID is a number. The second can be the same number or its string form. `addMany()` should keep the first title and `upsertMany()` should take the second. Both should return one row.",
    trace: String.raw`State 1: <Initial predicate>
/\ rows = 1
/\ title = ""
/\ expected = ""

State 2: <add(TRUE,FALSE)>
/\ rows = 2
/\ title = "Final"
/\ expected = "Draft"`,
    states: 3,
    bundle: "node",
    entry: "packages/toolkit/src/entities/create_adapter.ts",
    dependencies: ["immer@11.2.14", "redux@5.0.1", "reselect@5.3.0"],
    record: `import { createEntityAdapter } from "./module.js";

const lists = [false, true].map((isText) =>
  [false, true].map((shouldUpsert) => {
    const adapter = createEntityAdapter({ sortComparer: () => 0 });
    const books = [
      { id: 1, title: "Draft" },
      { id: isText ? "1" : 1, title: "Final" },
    ];
    const initial = adapter.getInitialState();
    const state = shouldUpsert
      ? adapter.upsertMany(initial, books)
      : adapter.addMany(initial, books);
    return adapter.getSelectors().selectAll(state).map((book) => book.title);
  }),
);
console.log(JSON.stringify(lists));`,
    model: `import { outputs } from "./outputs.ts";

let rows = 1;
let title = "";
let expected = "";

export const add = (isText: boolean, shouldUpsert: boolean) => {
  const titles = outputs[isText ? 1 : 0][shouldUpsert ? 1 : 0];
  rows = titles.length;
  title = titles[0];
  expected = shouldUpsert ? "Final" : "Draft";
};

export const oneRowPerBook = () => rows === 1 && title === expected;`,
    patch: `diff --git a/packages/toolkit/src/entities/sorted_state_adapter.ts b/packages/toolkit/src/entities/sorted_state_adapter.ts
index fa4ccad..a3654cd 100644
--- a/packages/toolkit/src/entities/sorted_state_adapter.ts
+++ b/packages/toolkit/src/entities/sorted_state_adapter.ts
@@ -70,13 +70,10 @@ export function createSortedStateAdapter<T, Id extends EntityId>(
     newEntities = ensureEntitiesArray(newEntities)
\x20
-    const existingKeys = new Set<Id>(
-      existingIds ?? getCurrent(state.ids as Id[]),
-    )
-    const addedKeys = new Set<Id>()
+    const keys = new Set((existingIds ?? getCurrent(state.ids as Id[])).map(String))
     const models = newEntities.filter((model) => {
-      const modelId = selectIdValue(model, selectId)
-      const notAdded = !addedKeys.has(modelId)
-      if (notAdded) addedKeys.add(modelId)
-      return !existingKeys.has(modelId) && notAdded
+      const key = String(selectIdValue(model, selectId))
+      if (keys.has(key)) return false
+      keys.add(key)
+      return true
     })
\x20
diff --git a/packages/toolkit/src/entities/utils.ts b/packages/toolkit/src/entities/utils.ts
index 0ee8d3e..2360285 100644
--- a/packages/toolkit/src/entities/utils.ts
+++ b/packages/toolkit/src/entities/utils.ts
@@ -57,16 +57,16 @@ export function splitAddedUpdatedEntities<T, Id extends EntityId>(
\x20
   const existingIdsArray = getCurrent(state.ids as Id[])
-  const existingIds = new Set<Id>(existingIdsArray)
+  const keys = new Set(existingIdsArray.map(String))
\x20
   const added: T[] = []
-  const addedIds = new Set<Id>([])
   const updated: Update<T, Id>[] = []
\x20
   for (const entity of newEntities) {
     const id = selectIdValue(entity, selectId)
-    if (existingIds.has(id) || addedIds.has(id)) {
+    const key = String(id)
+    if (keys.has(key)) {
       updated.push({ id, changes: entity })
     } else {
-      addedIds.add(id)
+      keys.add(key)
       added.push(entity)
     }
`,
  },
  {
    name: "minipass",
    version: "7.1.3",
    file: "src/index.ts",
    line: 1231,
    project: "Minipass",
    title: "An async loop lost the last chunk in Minipass",
    summary:
      "A reader was waiting when the writer called `end(1)`. With `async: true`, the loop ended without reading the item.",
    example:
      "A caller starts a `for await` loop and then writes the only item with `end(1)`. In the default mode the loop sees `1`. In async mode it sees nothing. Asking for two items before writing also let both reads receive the first item.",
    cause:
      "The writer set its end flag before the queued data callback ran. The callback marked the item as done, so the loop skipped it. The patch reports each item with `done: false` and keeps any other chunks already waiting for delivery. It also serves pending reads in order so two readers on one iterator can't take the same chunk.",
    action: "read(true, false)",
    observation: "values",
    actual: "",
    expected: "1",
    invariant: "readsEachItem",
    property:
      "Node opens an object stream with immediate or deferred delivery. It either waits for one item or requests two items at once. The model checks that the reader gets each item exactly once, in order.",
    trace: String.raw`State 1: <Initial predicate>
/\ values = ""
/\ expected = ""

State 2: <read(TRUE,FALSE)>
/\ values = ""
/\ expected = "1"`,
    states: 3,
    bundle: "node",
    record: `import { Minipass } from "./module.js";

const results: string[][] = [];
for (const isAsync of [false, true]) {
  const row: string[] = [];
  for (const twoReads of [false, true]) {
    const stream = new Minipass({ objectMode: true, async: isAsync });
    const reader = stream[Symbol.asyncIterator]();
    const reads = [reader.next()];
    if (twoReads) {
      reads.push(reader.next());
      stream.write(1);
    }
    stream.end(twoReads ? 2 : 1);
    const chunks = await Promise.all(reads);
    row.push(chunks.filter((chunk) => !chunk.done).map((chunk) => chunk.value).join(","));
  }
  results.push(row);
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let values = "";
let expected = "";

export const read = (isAsync: boolean, twoReads: boolean) => {
  values = outputs[isAsync ? 1 : 0][twoReads ? 1 : 0];
  expected = twoReads ? "1,2" : "1";
};

export const readsEachItem = () => values === expected;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index d33cb16..d823a44 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -1208,6 +1208,11 @@ export class Minipass<
       return { value: undefined, done: true }
     }
-    const next = (): Promise<IteratorResult<RType, void>> => {
+    const queued: RType[] = []
+    let pending: Promise<IteratorResult<RType, void>> | undefined
+    const read = (): Promise<IteratorResult<RType, void>> => {
       if (stopped) return stop()
+      if (queued.length) {
+        return Promise.resolve({ done: false, value: queued.shift() as RType })
+      }
       const res = this.read()
       if (res !== null) return Promise.resolve({ done: false, value: res })
@@ -1225,9 +1230,16 @@ export class Minipass<
       }
       const ondata = (value: RType) => {
+        queued.push(value)
+        if (queued.length > 1) return
         this.off('error', onerr)
         this.off('end', onend)
         this.off(DESTROYED, ondestroy)
         this.pause()
-        resolve({ value, done: !!this[EOF] })
+        const deliver = () => {
+          this.off('data', ondata)
+          resolve({ value: queued.shift() as RType, done: false })
+        }
+        if (this[ASYNC]) defer(deliver)
+        else deliver()
       }
       const onend = () => {
@@ -1245,10 +1257,13 @@ export class Minipass<
         this.once('error', onerr)
         this.once('end', onend)
-        this.once('data', ondata)
+        this.on('data', ondata)
       })
     }
\x20
     return {
-      next,
+      next: () => {
+        pending = pending ? pending.then(read, stop) : read()
+        return pending
+      },
       throw: stop,
       return: stop,
`,
  },
  {
    name: "through2",
    version: "5.0.14",
    file: "through2.js",
    line: 182,
    project: "through2",
    title: "A through2 stream stayed open after its generator returned",
    summary:
      "A generator read one item, sent it downstream and returned. When the writer called `end()` later, the stream never emitted `finish`.",
    example:
      "A transform only needs the first row of a file. Its generator yields that row and returns. If the writer calls `end()` immediately, the transform finishes. If the generator returns first, the reader gets the same row but keeps waiting for the end of the stream.",
    cause:
      "The generator tried to call the flush callback as it exited. When the writer was still open, there was no callback yet. The patch releases waiting writes, discards unused input and waits for the writer to finish before flushing.",
    action: "send(true, true)",
    observation: "finishes",
    actual: 0,
    expected: 1,
    invariant: "finishesOnce",
    property:
      "Node writes one row. The generator either returns after that row or reads until the source ends. The writer calls `end()` immediately or on the next turn of the event loop. The model checks that each stream finishes exactly once.",
    trace: String.raw`State 1: <Initial predicate>
/\ finishes = 0
/\ didSend = FALSE

State 2: <send(TRUE,TRUE)>
/\ finishes = 0
/\ didSend = TRUE`,
    states: 2,
    dependencies: ["readable-stream@4.8.0"],
    record: `import { objectTransform } from "./package/through2.js";
import { setImmediate } from "node:timers/promises";

const counts: number[][] = [];
for (const stopEarly of [false, true]) {
  const row: number[] = [];
  for (const endLater of [false, true]) {
    let finishes = 0;
    const stream = objectTransform(async function* (source) {
      for await (const value of source) {
        yield value;
        if (stopEarly) return;
      }
    });
    stream.on("finish", () => { finishes++; });
    stream.resume();
    stream.write(1);
    if (endLater) await setImmediate();
    stream.end();
    await setImmediate();
    row.push(finishes);
    stream.destroy();
  }
  counts.push(row);
}
console.log(JSON.stringify(counts));`,
    model: `import { outputs } from "./outputs.ts";

let finishes = 0;
let didSend = false;

export const send = (stopEarly: boolean, endLater: boolean) => {
  finishes = outputs[stopEarly ? 1 : 0][endLater ? 1 : 0];
  didSend = true;
};

export const finishesOnce = () => !didSend || finishes === 1;`,
    patch: `diff --git a/through2.js b/through2.js
index 22ae464..06c5b34 100644
--- a/through2.js
+++ b/through2.js
@@ -111,4 +111,5 @@ function setupAsyncGen (t, gen, flushFn) {
   const readWaiters = []
   let writableEnded = false
+  let generatorDone = false
   /** @type {{ cb: Function | null }} */
   const flushState = { cb: null }
@@ -136,4 +137,5 @@ function setupAsyncGen (t, gen, flushFn) {
\x20
   t._transform = function (chunk, _enc, cb) {
+    if (generatorDone) return cb()
     queue.push(chunk)
     wakeOne(sourceWakeups)
@@ -145,5 +147,5 @@ function setupAsyncGen (t, gen, flushFn) {
     flushState.cb = cb
     writableEnded = true
-    wakeOne(sourceWakeups)
+    wakeAll(sourceWakeups)
   }
\x20
@@ -167,4 +169,10 @@ function setupAsyncGen (t, gen, flushFn) {
         }
       }
+      generatorDone = true
+      queue.length = 0
+      wakeAll(writeWaiters)
+      if (!writableEnded) {
+        await new Promise((resolve) => { sourceWakeups.push(resolve) })
+      }
       if (t.destroyed) return
       if (flushFn) {
`,
  },
  {
    name: "picomatch",
    version: "4.0.7",
    file: "lib/parse.js",
    line: 1272,
    project: "Picomatch",
    title: "Picomatch included a hidden file when two patterns were combined",
    summary:
      "Neither `*.txt` nor `*.md` matched `.notes.txt`. Putting the two patterns in braces made the same file match.",
    example:
      "An editor lists notes with `*.txt`. Adding Markdown support changes the pattern to `{*.txt,*.md}`. The editor now lists `.notes.txt` too, even though [Picomatch skips dotfiles by default](https://github.com/micromatch/picomatch/blob/6bb40679c218cefba5d4e9662408c5fdf699a8bb/README.md#L332).",
    cause:
      "Picomatch checked for a leading dot when a wildcard started a pattern or followed a slash. In the list, the wildcard followed a brace or a comma. The patch remembers whether the list starts a filename and applies the same check to each choice. If the braces turn out to be literal characters, it removes that check.",
    action: "list(0, false)",
    observation: "matches",
    actual: true,
    expected: false,
    invariant: "agreesWithChoices",
    property:
      "The model tries a hidden text file, a hidden Markdown file and a visible text file with both settings of `dot`. The combined pattern should match if either individual pattern matches.",
    trace: String.raw`State 1: <Initial predicate>
/\ matches = FALSE
/\ separate = FALSE

State 2: <list(0,FALSE)>
/\ matches = TRUE
/\ separate = FALSE`,
    states: 5,
    bundle: "browser",
    entry: "index.js",
    model: `import picomatch from "./module.js";

let matches = false;
let separate = false;

export const list = (index: 0 | 1 | 2, dot: boolean) => {
  const name = [".notes.txt", ".draft.md", "notes.txt"][index];
  matches = picomatch.isMatch(name, "{*.txt,*.md}", { dot });
  separate = picomatch.isMatch(name, "*.txt", { dot }) ||
    picomatch.isMatch(name, "*.md", { dot });
};

export const agreesWithChoices = () => matches === separate;`,
    patch: `diff --git a/lib/parse.js b/lib/parse.js
index 2920751..3eb66ee 100644
--- a/lib/parse.js
+++ b/lib/parse.js
@@ -509,4 +509,9 @@ const parse = (input, options) => {
     }
\x20
+    if (prev.segmentStart && tok.output && (tok.type === 'star' || tok.type === 'qmark')) {
+      prev.output += nodot;
+      state.output += nodot;
+    }
+
     if (tok.value || tok.output) append(tok);
     if (prev && prev.type === 'text' && tok.type === 'text') {
@@ -884,4 +889,5 @@ const parse = (input, options) => {
       const open = {
         type: 'brace',
+        segmentStart: prev.type === 'bos' || prev.type === 'slash' ? tokens.length : prev.segmentStart,
         value,
         output: '(',
@@ -930,4 +936,7 @@ const parse = (input, options) => {
         state.output = out;
         for (const t of toks) {
+          if (nodot && t.segmentStart && t.segmentStart <= brace.tokensIndex && t.output.endsWith(nodot)) {
+            t.output = t.output.slice(0, -nodot.length);
+          }
           state.output += (t.output || t.value);
         }
@@ -965,5 +974,5 @@ const parse = (input, options) => {
       }
\x20
-      push({ type: 'comma', value, output });
+      push({ type: 'comma', value, output, segmentStart: output === '|' && brace.segmentStart });
       continue;
     }
`,
  },
  {
    name: "lru-cache",
    version: "11.6.0",
    file: "src/index.ts",
    line: 1722,
    project: "lru-cache",
    title: "An entry in lru-cache never expired when its clock started at zero",
    summary:
      "The cache gave two entries a lifetime of 10 ms. After 11 ms, the one that started at zero was still available.",
    example:
      "A test clock starts at zero. The cache stores a value for 10 ms. After the clock advances to 11 ms, `has()` still returns `true` and `getRemainingTTL()` returns `Infinity`. The [upstream test](https://github.com/isaacs/node-lru-cache/blob/2056b03da35a12d3a234ce1984202de6e3cadbf3/test/ttl.test.ts#L27-L32) describes this known bug and starts the clock at one.",
    cause:
      "The cache used a truthiness check to decide whether an entry had a start time. Zero failed that check, so the cache skipped expiration. The patch accepts zero as a timestamp and lets the lifetime determine whether the entry expires.",
    action: "read(0, 11)",
    observation: "present",
    actual: true,
    expected: false,
    invariant: "expiresOnTime",
    property:
      "Node starts a clock at zero or one and checks the cache after 9, 10 and 11 ms. The model expects an entry to remain available through the tenth millisecond and expire on the eleventh.",
    trace: String.raw`State 1: <Initial predicate>
/\ present = FALSE
/\ expected = FALSE

State 2: <read(0,11)>
/\ present = TRUE
/\ expected = FALSE`,
    states: 2,
    bundle: "node",
    record: `import { LRUCache } from "./module.js";

const readings: boolean[][] = [];
for (const start of [0, 1]) {
  const row: boolean[] = [];
  for (const elapsed of [9, 10, 11]) {
    let now = start;
    const cache = new LRUCache({
      max: 1,
      ttl: 10,
      ttlResolution: 0,
      perf: { now: () => now },
    });
    cache.set("note", "draft");
    now += elapsed;
    row.push(cache.has("note"));
  }
  readings.push(row);
}
console.log(JSON.stringify(readings));`,
    model: `import { outputs } from "./outputs.ts";

let present = false;
let expected = false;

export const read = (start: 0 | 1, elapsed: 9 | 10 | 11) => {
  present = outputs[start][elapsed - 9];
  expected = elapsed <= 10;
};

export const expiresOnTime = () => present === expected;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index ecf2cf6..8748267 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -1673,5 +1673,5 @@ export class LRUCache<K extends {}, V extends {}, FC = unknown> {
         const start = starts[index]
         // ubq: not measured: an entry with a ttl always has a start
-        if (!ttl || !start) {
+        if (!ttl || start === undefined) {
           return
         }
@@ -1710,5 +1710,5 @@ export class LRUCache<K extends {}, V extends {}, FC = unknown> {
       const ttl = ttls[index]
       const start = starts[index]
-      if (!ttl || !start) {
+      if (!ttl || start === undefined) {
         return Infinity
       }
@@ -1720,5 +1720,5 @@ export class LRUCache<K extends {}, V extends {}, FC = unknown> {
       const s = starts[index]
       const t = ttls[index]
-      return !!t && !!s && (cachedNow || getNow()) - s > t
+      return !!t && s !== undefined && (cachedNow || getNow()) - s > t
     }
   }
@@ -2100,5 +2100,5 @@ export class LRUCache<K extends {}, V extends {}, FC = unknown> {
       const ttl = this.#ttls[i]
       const start = this.#starts[i]
-      if (ttl && start) {
+      if (ttl && start !== undefined) {
         const remain = ttl - (this.#perf.now() - start)
         entry.ttl = remain
@@ -2162,5 +2162,5 @@ export class LRUCache<K extends {}, V extends {}, FC = unknown> {
     for (const [key, entry] of arr) {
       const options = { ...entry }
-      if (options.start) {
+      if (options.start !== undefined) {
         // entry.start is a portable timestamp, but we may be using
         // node's performance.now(), so calculate the offset, so that
`,
  },
  {
    name: "async",
    version: "3.2.6",
    file: "lib/internal/filter.js",
    line: 34,
    project: "Async",
    title: "Async returned filtered values in the order their callbacks finished",
    summary:
      "Two checks ran on an object with values `red` and `blue`. Both passed. When the second check finished first, `filter()` returned `blue` before `red`.",
    example:
      "A paint picker checks which colors are in stock. It checks red first, then blue. Blue comes back first. [Async promises to preserve the original order](https://github.com/caolan/async/blob/85fb18f3d319d14d893ec24648929ff0eb908768/lib/filter.js#L6-L8), but the picker swapped the two colors. The same checks on an array kept their order.",
    cause:
      "Async sorted the results by subtracting their keys. Subtracting `warm` from `cool` gives `NaN`, so the sort left the results in completion order. The patch numbers the checks as they start and sorts by those numbers.",
    action: "select(false, true)",
    observation: "selected",
    actual: "blue,red",
    expected: "red,blue",
    invariant: "keepsOrder",
    property:
      "The model checks the same two values in an object and an array. Both checks pass. It finishes the callbacks in each possible order and compares the result with the order in which the checks began.",
    trace: String.raw`State 1: <Initial predicate>
/\ selected = ""
/\ visited = ""

State 2: <select(FALSE,TRUE)>
/\ selected = "blue,red"
/\ visited = "red,blue"`,
    states: 2,
    bundle: "browser",
    entry: "lib/filter.js",
    model: `import filter from "./module.js";

let selected = "";
let visited = "";

export const select = (asList: boolean, reverse: boolean) => {
  const values = asList ? ["red", "blue"] : { warm: "red", cool: "blue" };
  const colors: string[] = [];
  const checks: ((error: null, keep: boolean) => void)[] = [];
  filter(values, (color, done) => {
    colors.push(color);
    checks.push(done);
  }, (_error, result) => {
    selected = result.join(",");
  });
  visited = colors.join(",");
  checks[reverse ? 1 : 0](null, true);
  checks[reverse ? 0 : 1](null, true);
};

export const keepsOrder = () => selected === visited;`,
    patch: `diff --git a/lib/internal/filter.js b/lib/internal/filter.js
index a047805..3efce9a 100644
--- a/lib/internal/filter.js
+++ b/lib/internal/filter.js
@@ -21,5 +21,7 @@ function filterArray(eachfn, arr, iteratee, callback) {
 function filterGeneric(eachfn, coll, iteratee, callback) {
     var results = [];
-    eachfn(coll, (x, index, iterCb) => {
+    var counter = 0;
+    eachfn(coll, (x, _, iterCb) => {
+        var index = counter++;
         iteratee(x, (err, v) => {
             if (err) return iterCb(err);
`,
  },
  {
    name: "big.js",
    version: "7.0.1",
    file: "big.mjs",
    line: 831,
    project: "big.js",
    title: "big.js rounded a square root up to the wrong integer",
    summary:
      "With zero decimal places, `sqrt(2.2499999999999999)` returned `2`. The root lies just below `1.5`, so the nearest integer is `1`.",
    example:
      "The square of `1.5` is exactly `2.25`. Pass the smaller number `2.2499999999999999` to big.js as a string to preserve every digit. Its square root should round to `1`, but big.js returned the same result as it did for `2.25`.",
    cause:
      "The initial estimate used a JavaScript number, which rounded the input to `2.25`. The next calculation kept four extra decimal places and still gave `1.5`. The patch squares the candidate at a rounding boundary and compares it with the exact input. Only an exact tie uses the tie rule. Roots below a tenth of the rounding unit can round directly.",
    action: "roundRoot(0)",
    observation: "nearest",
    actual: 2,
    expected: 1,
    invariant: "roundsToNearest",
    property:
      "The model checks three decimal strings just below, at and just above `2.25`. It rounds square roots to the nearest integer, with ties rounding up. A root should round to two exactly when the input reaches `2.25`.",
    trace: String.raw`State 1: <Initial predicate>
/\ nearest = 0
/\ expected = 0

State 2: <roundRoot(0)>
/\ nearest = 2
/\ expected = 1`,
    states: 3,
    model: `import Big from "./package/big.mjs";

let nearest = 0;
let expected = 0;

export const roundRoot = (index: 0 | 1 | 2) => {
  const Decimal = Big();
  Decimal.DP = 0;
  Decimal.RM = 1;
  const inputs = ["2.2499999999999999", "2.25", "2.2500000000000001"];
  const value = new Decimal(inputs[index]);
  nearest = value.sqrt().toNumber();
  expected = value.lt("2.25") ? 1 : 2;
};

export const roundsToNearest = () => nearest === expected;`,
    patch: `diff --git a/big.js b/big.js
index ebe4cce..af44788 100644
--- a/big.js
+++ b/big.js
@@ -823,4 +823,7 @@
     }
\x20
+    var dp = Big.DP, rm = Big.RM;
+    if (r.e + dp < -1) return round(r, dp + r.e + 1, rm);
+
     e = r.e + (Big.DP += 4);
\x20
@@ -831,5 +834,18 @@
     } while (t.c.slice(0, e).join('') !== r.c.slice(0, e).join(''));
\x20
-    return round(r, (Big.DP -= 4) + r.e + 1, Big.RM);
+    Big.DP = dp;
+    round(r, dp + r.e + 2, 1);
+    var sd = dp + r.e + 1;
+
+    if ((rm === 1 || rm === 2) && r.c[sd] === 5) {
+      var side = r.times(r).cmp(x);
+      if (side) rm = side < 0 ? 3 : 0;
+    } else if ((rm === 0 || rm === 3) && r.c.length <= sd) {
+      var direction = r.times(r).cmp(x);
+      if (rm === 0 && direction > 0) return r.minus('1e-' + dp);
+      if (rm === 3 && direction < 0) return r.plus('1e-' + dp);
+    }
+
+    return round(r, sd, rm);
   };
\x20
diff --git a/big.mjs b/big.mjs
index 3cb74cf..554b6cf 100644
--- a/big.mjs
+++ b/big.mjs
@@ -821,4 +821,7 @@ P.sqrt = function () {
   }
\x20
+  var dp = Big.DP, rm = Big.RM;
+  if (r.e + dp < -1) return round(r, dp + r.e + 1, rm);
+
   e = r.e + (Big.DP += 4);
\x20
@@ -829,5 +832,18 @@ P.sqrt = function () {
   } while (t.c.slice(0, e).join('') !== r.c.slice(0, e).join(''));
\x20
-  return round(r, (Big.DP -= 4) + r.e + 1, Big.RM);
+  Big.DP = dp;
+  round(r, dp + r.e + 2, 1);
+  var sd = dp + r.e + 1;
+
+  if ((rm === 1 || rm === 2) && r.c[sd] === 5) {
+    var side = r.times(r).cmp(x);
+    if (side) rm = side < 0 ? 3 : 0;
+  } else if ((rm === 0 || rm === 3) && r.c.length <= sd) {
+    var direction = r.times(r).cmp(x);
+    if (rm === 0 && direction > 0) return r.minus('1e-' + dp);
+    if (rm === 3 && direction < 0) return r.plus('1e-' + dp);
+  }
+
+  return round(r, sd, rm);
 };
\x20
`,
  },
  {
    name: "decimal.js",
    version: "10.6.0",
    file: "decimal.mjs",
    line: 4861,
    project: "decimal.js",
    title: "A failed sum changed how decimal.js rounded the next product",
    summary:
      "At three significant digits, `11.11 × 2` gave `22.2`. After `sum()` threw on an empty string, the same multiplication gave `22.22`.",
    example:
      "A spreadsheet adds two cells. One contains an empty string, so the formula reports an error. The next cell multiplies two valid numbers. It now shows four significant digits even though the sheet still requests three.",
    cause:
      "Both `sum()` and `hypot()` turn off rounding while they compute intermediate values. An exception skipped the line that turned rounding back on. The patch restores the previous setting in a `finally` block, including when a cell fails to parse.",
    action: "calculate(false, true)",
    observation: "product",
    actual: "22.22",
    expected: "22.2",
    invariant: "stillRounds",
    property:
      "The model calls either `sum()` or `hypot()` with a number or an empty cell. It checks that multiplying `11.11` by two still rounds to three significant digits after each call.",
    trace: String.raw`State 1: <Initial predicate>
/\ product = ""
/\ expected = ""

State 2: <calculate(FALSE,TRUE)>
/\ product = "22.22"
/\ expected = "22.2"`,
    states: 2,
    model: `import Decimal from "./package/decimal.mjs";

let product = "";
let expected = "";

export const calculate = (useHypot: boolean, empty: boolean) => {
  const Cells = Decimal.clone({ precision: 3 });
  expected = Cells.sum("11.11", "11.11").toString();
  const cell = empty ? "" : "4";
  try {
    if (useHypot) Cells.hypot(3, cell);
    else Cells.sum(3, cell);
  } catch (error) {
    if (!empty) throw error;
  }
  product = new Cells("11.11").times(2).toString();
};

export const stillRounds = () => product === expected;`,
    patch: `diff --git a/decimal.js b/decimal.js
index f7ecafb..8ae13b0 100644
--- a/decimal.js
+++ b/decimal.js
@@ -4523,21 +4523,20 @@
       t = new this(0);
\x20
+    var wasExternal = external;
     external = false;
-
-    for (i = 0; i < arguments.length;) {
-      n = new this(arguments[i++]);
-      if (!n.d) {
-        if (n.s) {
-          external = true;
-          return new this(1 / 0);
+    try {
+      for (i = 0; i < arguments.length;) {
+        n = new this(arguments[i++]);
+        if (!n.d) {
+          if (n.s) return new this(1 / 0);
+          t = n;
+        } else if (t.d) {
+          t = t.plus(n.times(n));
         }
-        t = n;
-      } else if (t.d) {
-        t = t.plus(n.times(n));
       }
+    } finally {
+      external = wasExternal;
     }
\x20
-    external = true;
-
     return t.sqrt();
   }
@@ -4864,7 +4863,11 @@
       x = new this(args[i]);
\x20
+    var wasExternal = external;
     external = false;
-    for (; x.s && ++i < args.length;) x = x.plus(args[i]);
-    external = true;
+    try {
+      for (; x.s && ++i < args.length;) x = x.plus(args[i]);
+    } finally {
+      external = wasExternal;
+    }
\x20
     return finalise(x, this.precision, this.rounding);
diff --git a/decimal.mjs b/decimal.mjs
index 18dc640..f345ce2 100644
--- a/decimal.mjs
+++ b/decimal.mjs
@@ -4518,21 +4518,20 @@ function hypot() {
     t = new this(0);
\x20
+  var wasExternal = external;
   external = false;
-
-  for (i = 0; i < arguments.length;) {
-    n = new this(arguments[i++]);
-    if (!n.d) {
-      if (n.s) {
-        external = true;
-        return new this(1 / 0);
+  try {
+    for (i = 0; i < arguments.length;) {
+      n = new this(arguments[i++]);
+      if (!n.d) {
+        if (n.s) return new this(1 / 0);
+        t = n;
+      } else if (t.d) {
+        t = t.plus(n.times(n));
       }
-      t = n;
-    } else if (t.d) {
-      t = t.plus(n.times(n));
     }
+  } finally {
+    external = wasExternal;
   }
\x20
-  external = true;
-
   return t.sqrt();
 }
@@ -4859,7 +4858,11 @@ function sum() {
     x = new this(args[i]);
\x20
+  var wasExternal = external;
   external = false;
-  for (; x.s && ++i < args.length;) x = x.plus(args[i]);
-  external = true;
+  try {
+    for (; x.s && ++i < args.length;) x = x.plus(args[i]);
+  } finally {
+    external = wasExternal;
+  }
\x20
   return finalise(x, this.precision, this.rounding);
`,
  },
  {
    name: "bottleneck",
    version: "2.19.5",
    file: "lib/Batcher.js",
    line: 32,
    project: "Bottleneck",
    title: "Bottleneck lost the next batch when a listener added an item",
    summary:
      "A listener received items 1 and 2 and queued item 3. Adding item 4 should have produced another pair. The second batch never arrived.",
    example:
      "A batcher sends two items at a time. The listener queues the first item of the next pair as soon as it receives the first pair. This changed the first array from `[1, 2]` to `[1, 2, 3]`, even though [the maximum batch size was two](https://github.com/SGrondin/bottleneck/blob/8a8bde9cde151c278397703c48f2bba4ded2bae7/README.md#L754-L759). The fourth item waited alone.",
    cause:
      "Bottleneck called the listener while it still held the full array and its resolved promise. An `add()` inside that listener wrote to the old array. The patch starts a fresh batch and creates its promise before it hands the completed array to the listener.",
    action: "submit(1)",
    observation: "delivered",
    actual: "1,2",
    expected: "1,2 / 3,4",
    invariant: "sendsBothPairs",
    property:
      "Node submits four items. The listener adds zero, one or two of the last pair. The model checks that the listener receives two pairs in order, regardless of where the calls to `add()` happen.",
    trace: String.raw`State 1: <Initial predicate>
/\ delivered = ""
/\ submitted = FALSE

State 2: <submit(1)>
/\ delivered = "1,2"
/\ submitted = TRUE`,
    states: 2,
    record: `import Bottleneck from "./package/lib/index.js";

const results = [0, 1, 2].map((inside) => {
  const batcher = new Bottleneck.Batcher({ maxSize: 2 });
  const batches: string[] = [];
  batcher.on("batch", (items) => {
    batches.push(items.join(","));
    if (batches.length === 1) {
      if (inside > 0) batcher.add(3);
      if (inside > 1) batcher.add(4);
    }
  });
  batcher.add(1);
  batcher.add(2);
  if (inside === 0) batcher.add(3);
  if (inside < 2) batcher.add(4);
  return batches.join(" / ");
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let delivered = "";
let submitted = false;

export const submit = (inside: 0 | 1 | 2) => {
  delivered = outputs[inside];
  submitted = true;
};

export const sendsBothPairs = () => !submitted || delivered === "1,2 / 3,4";`,
    patch: `diff --git a/lib/Batcher.js b/lib/Batcher.js
index f52892a..fffb9f2 100644
--- a/lib/Batcher.js
+++ b/lib/Batcher.js
@@ -28,9 +28,10 @@ Batcher = function () {
       this._lastFlush = Date.now();
\x20
-      this._resolve();
-
-      this.Events.trigger("batch", this._arr);
+      const batch = this._arr;
+      const resolve = this._resolve;
       this._arr = [];
-      return this._resetPromise();
+      this._resetPromise();
+      resolve();
+      return this.Events.trigger("batch", batch);
     }
\x20
diff --git a/src/Batcher.coffee b/src/Batcher.coffee
index 5ddd66d..f169b88 100644
--- a/src/Batcher.coffee
+++ b/src/Batcher.coffee
@@ -21,8 +21,10 @@ class Batcher
     clearTimeout @_timeout
     @_lastFlush = Date.now()
-    @_resolve()
-    @Events.trigger "batch", @_arr
+    batch = @_arr
+    resolve = @_resolve
     @_arr = []
     @_resetPromise()
+    resolve()
+    @Events.trigger "batch", batch
\x20
   add: (data) ->
`,
  },
  {
    name: "flat-cache",
    version: "6.1.23",
    file: "packages/flat-cache/src/index.ts",
    line: 239,
    project: "flat-cache",
    title: "A progress bar stopped short of 100% in flat-cache",
    summary:
      "Loading a cache with the word `café` finished successfully. The last progress update still reported one byte left to read.",
    example:
      "A program saves a name and loads it again with `loadFileStream()`. With `tea`, the last update reports 44 of 44 bytes. With `café`, it reports 45 of 46 bytes. In both cases, the program can read the full name.",
    cause:
      "The file size counts bytes. The progress callback counted UTF-16 code units in each decoded chunk. An `é` takes two bytes in UTF-8 and one UTF-16 code unit. The patch reads the byte count from the stream so both numbers use the same unit.",
    action: "load(1)",
    observation: "total - loaded",
    actual: 1,
    expected: 0,
    invariant: "reportsCompletion",
    property:
      "Node saves and loads four names and checks that each value survives. When the stream ends, the model checks that the final byte count equals the file size.",
    trace: String.raw`State 1: <Initial predicate>
/\ loaded = 0
/\ total = 0

State 2: <load(1)>
/\ loaded = 45
/\ total = 46`,
    states: 4,
    bundle: "node",
    dependencies: ["cacheable@2.5.0", "flatted@3.6.1", "hookified@3.3.0"],
    record: `import { FlatCache } from "./module.js";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

const cacheDir = await mkdtemp(join(tmpdir(), "cache-progress-"));
const progress: number[][] = [];
try {
  for (const name of ["tea", "café", "雪", "🎨"]) {
    const source = new FlatCache({ cacheDir });
    source.setKey("name", name);
    source.save();
    const target = new FlatCache();
    let last: number[] = [];
    await new Promise<void>((resolve, reject) => {
      target.loadFileStream(source.cacheFilePath, (loaded, total) => {
        last = [loaded, total];
      }, resolve, reject);
    });
    if (target.getKey("name") !== name) throw new Error("Value changed");
    progress.push(last);
  }
} finally {
  await rm(cacheDir, { recursive: true });
}
console.log(JSON.stringify(progress));`,
    model: `import { outputs } from "./outputs.ts";

let loaded = 0;
let total = 0;

export const load = (index: 0 | 1 | 2 | 3) => {
  loaded = outputs[index][0];
  total = outputs[index][1];
};

export const reportsCompletion = () => loaded === total;`,
    patch: `diff --git a/packages/flat-cache/src/index.ts b/packages/flat-cache/src/index.ts
index ec2e3cb..80c0243 100644
--- a/packages/flat-cache/src/index.ts
+++ b/packages/flat-cache/src/index.ts
@@ -233,11 +233,9 @@ export class FlatCache extends Hookified {
 \t\t\tconst stats = fs.statSync(pathToFile);
 \t\t\tconst total = stats.size;
-\t\t\tlet loaded = 0;
 \t\t\tlet streamData = "";
 \t\t\tconst readStream = fs.createReadStream(pathToFile, { encoding: "utf8" });
 \t\t\treadStream.on("data", (chunk) => {
-\t\t\t\tloaded += chunk.length;
 \t\t\t\tstreamData += chunk as string;
-\t\t\t\tonProgress(loaded, total);
+\t\t\t\tonProgress(readStream.bytesRead, total);
 \t\t\t});
\x20
`,
  },
  {
    name: "readable-stream",
    version: "4.8.0",
    file: "lib/internal/streams/operators.js",
    line: 419,
    project: "readable-stream",
    title: "Taking zero items still started the generator in readable-stream",
    summary:
      "`take(0)` returned an empty array, but it asked the source for a row first. A caller had to wait for a row it would never use.",
    example:
      "A report previews the first few rows of a stream. Setting the preview size to zero should skip the work of reading the first row. The generator still started. When the first row was unavailable, the empty preview had to wait for it.",
    cause:
      "The loop requested an item before it tested the limit. The patch checks for zero after handling cancellation and closes the source without reading it. Positive limits still follow the original loop.",
    action: "preview(0)",
    observation: "started",
    actual: true,
    expected: false,
    invariant: "onlyReadsWhenNeeded",
    property:
      "Node records whether a generator starts and how many rows reach the caller. The model checks limits of zero, one and two. The generator should start exactly when at least one row is requested.",
    trace: String.raw`State 1: <Initial predicate>
/\ started = FALSE
/\ count = 0
/\ limit = 0

State 2: <preview(0)>
/\ started = TRUE
/\ count = 0
/\ limit = 0`,
    states: 3,
    dependencies: [
      "abort-controller@3.0.0",
      "buffer@6.0.3",
      "events@3.3.0",
      "process@0.11.10",
      "string_decoder@1.4.0",
    ],
    record: `import { Readable } from "./package/lib/ours/index.js";

const results = [];
for (const limit of [0, 1, 2]) {
  let started = false;
  const rows = async function* () {
    started = true;
    yield 1;
    yield 2;
  };
  const items = await Readable.from(rows()).take(limit).toArray();
  results.push({ started, count: items.length });
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let started = false;
let count = 0;
let limit = 0;

export const preview = (size: 0 | 1 | 2) => {
  started = outputs[size].started;
  count = outputs[size].count;
  limit = size;
};

export const onlyReadsWhenNeeded = () =>
  started === (limit > 0) && count === limit;`,
    patch: `diff --git a/lib/internal/streams/operators.js b/lib/internal/streams/operators.js
index 7eff110..af95a4c 100644
--- a/lib/internal/streams/operators.js
+++ b/lib/internal/streams/operators.js
@@ -417,4 +417,8 @@ function take(number, options = undefined) {
       throw new AbortError()
     }
+    if (number === 0) {
+      this.destroy()
+      return
+    }
     for await (const val of this) {
       var _options$signal8
`,
  },
  {
    name: "jotai",
    version: "3.1.0",
    file: "src/vanilla/utils/splitAtom.ts",
    line: 92,
    project: "Jotai",
    title: "Jotai threw when a removed row held zero",
    summary:
      "After removing a row, `splitAtom()` still let a view read the value `1`. Reading a removed row with the value `0` threw an error.",
    example:
      "A view keeps a counter on screen until its exit animation ends. Jotai [keeps the old value for this case](https://github.com/pmndrs/jotai/blob/cee57633e01e301cf5a60226f073f9de37544d39/src/vanilla/utils/splitAtom.ts#L89-L95). If the counter was zero, the next render failed with `splitAtom: index out of bounds for read`.",
    cause:
      "The fallback found the previous value and tested whether it was truthy. Zero, `false` and the empty string failed that test. The patch returns the item that the row captured when Jotai created it. Writes to removed rows still throw.",
    action: "read(0, true)",
    observation: "readable",
    actual: false,
    expected: true,
    invariant: "canStillRead",
    property:
      "The model starts with a counter of zero or one. It reads the row with and without removing it first. Each read should return the original value.",
    trace: String.raw`State 1: <Initial predicate>
/\ readable = TRUE
/\ didRead = FALSE

State 2: <read(0,TRUE)>
/\ readable = FALSE
/\ didRead = TRUE`,
    states: 2,
    bundle: "node",
    dependencies: ["jotai@3.1.0"],
    model: `import { splitAtom } from "./module.js";
import { atom, createStore } from "jotai/vanilla";

let readable = true;
let didRead = false;

export const read = (value: 0 | 1, remove: boolean) => {
  if (didRead) return;
  didRead = true;
  const store = createStore();
  const list = splitAtom(atom([value]));
  const row = store.get(list)[0];
  if (remove) store.set(list, { type: "remove", atom: row });
  try {
    readable = store.get(row) === value;
  } catch (error) {
    if (!(error instanceof Error) || error.message !== "splitAtom: index out of bounds for read") throw error;
    readable = false;
  }
};

export const canStillRead = () => readable;`,
    patch: `diff --git a/src/vanilla/utils/splitAtom.ts b/src/vanilla/utils/splitAtom.ts
index 2d93f76..b3f5f0e 100644
--- a/src/vanilla/utils/splitAtom.ts
+++ b/src/vanilla/utils/splitAtom.ts
@@ -89,9 +89,5 @@ export function splitAtom<Item, Key>(
             if (index < 0 || index >= currArr.length) {
               // returning a stale value to avoid errors for use cases such as react-spring
-              const prevItem = arr[getMapping(arr).keyList.indexOf(key)]
-              if (prevItem) {
-                return prevItem
-              }
-              throw new Error('splitAtom: index out of bounds for read')
+              return item
             }
             return currArr[index]!
`,
  },
  {
    name: "deepmerge",
    version: "4.3.1",
    file: "index.js",
    line: 77,
    project: "deepmerge",
    title: "deepmerge couldn't use frozen options",
    summary:
      "Merging two lists with `{}` worked. Passing `Object.freeze({})` instead threw a `TypeError`.",
    example:
      "An app freezes its shared settings to keep each view from changing them. Passing the settings to `merge([1], [2], settings)` should return `[1, 2]`. The call failed before it read either list. An [earlier fix](https://github.com/TehShrike/deepmerge/blob/5b87756a5671635679001cbac72aa42f23472c81/changelog.md#L23-L29) used `Object.assign()`. The project rolled it back to keep ES5 support.",
    cause:
      "deepmerge wrote its defaults onto the caller's options. A frozen object can't accept those properties. The patch copies the options once with the existing key helper. Nested merges share the copy. It uses only ES5 methods.",
    action: "combine(true, false)",
    observation: "result",
    actual: "TypeError",
    expected: "1,2",
    invariant: "keepsBoth",
    property:
      "The model combines two lists with ordinary or frozen settings. It also tries the same lists inside a record. Both forms should return one followed by two.",
    trace: String.raw`State 1: <Initial predicate>
result = "1,2"

State 2: <combine(TRUE,FALSE)>
result = "TypeError"`,
    states: 1,
    dependencies: ["is-mergeable-object@1.1.0"],
    model: `import merge from "./package/index.js";

let result = "1,2";

export const combine = (frozen: boolean, nested: boolean) => {
  const settings = frozen ? Object.freeze({}) : {};
  try {
    const items = nested
      ? merge({ rows: [1] }, { rows: [2] }, settings).rows
      : merge([1], [2], settings);
    result = items.join(",");
  } catch (error) {
    if (!(error instanceof TypeError)) throw error;
    result = "TypeError";
  }
};

export const keepsBoth = () => result === "1,2";`,
    patch: `diff --git a/index.js b/index.js
index 77968ae..00dbbd9 100644
--- a/index.js
+++ b/index.js
@@ -7,5 +7,5 @@ function emptyTarget(val) {
 function cloneUnlessOtherwiseSpecified(value, options) {
 \treturn (options.clone !== false && options.isMergeableObject(value))
-\t\t? deepmerge(emptyTarget(value), value, options)
+\t\t? mergeValues(emptyTarget(value), value, options)
 \t\t: value
 }
@@ -19,8 +19,8 @@ function defaultArrayMerge(target, source, options) {
 function getMergeFunction(key, options) {
 \tif (!options.customMerge) {
-\t\treturn deepmerge
+\t\treturn mergeValues
 \t}
 \tvar customMerge = options.customMerge(key)
-\treturn typeof customMerge === 'function' ? customMerge : deepmerge
+\treturn typeof customMerge === 'function' ? customMerge : mergeValues
 }
\x20
@@ -73,6 +73,9 @@ function mergeObject(target, source, options) {
 }
\x20
-function deepmerge(target, source, options) {
-\toptions = options || {}
+function deepmerge(target, source, settings) {
+\tvar options = {}
+\tgetKeys(settings || {}).forEach(function(key) {
+\t\toptions[key] = settings[key]
+\t})
 \toptions.arrayMerge = options.arrayMerge || defaultArrayMerge
 \toptions.isMergeableObject = options.isMergeableObject || defaultIsMergeableObject
@@ -81,4 +84,8 @@ function deepmerge(target, source, options) {
 \toptions.cloneUnlessOtherwiseSpecified = cloneUnlessOtherwiseSpecified
\x20
+\treturn mergeValues(target, source, options)
+}
+
+function mergeValues(target, source, options) {
 \tvar sourceIsArray = Array.isArray(source)
 \tvar targetIsArray = Array.isArray(target)
`,
  },
  {
    name: "fast-glob",
    version: "3.3.3",
    file: "src/managers/tasks.ts",
    line: 52,
    project: "fast-glob",
    title: "fast-glob ignored a negative pattern when matching file names",
    summary:
      'With `baseNameMatch` on, `["*.txt", "!notes.txt"]` included `notes.txt` in every album. The equivalent `ignore` option left it out.',
    example:
      'A songbook has two files in each album, `intro.txt` and `notes.txt`. The editor asks for the lyrics with `["*.txt", "!notes.txt"]`. Turning on `baseNameMatch` finds songs in subfolders. It also brings back the notes. The [two ways to skip a file](https://github.com/mrmlnc/fast-glob/blob/48687898dd26d4e935a0e5ecf6720e7c5aeac15d/README.md#L410-L426) gave different lists.',
    cause:
      "fast-glob added `**/` to each name. That turned `!notes.txt` into `**/!notes.txt`. The exclamation mark only means exclusion at the start of a pattern. The patch keeps it there and adds the prefix to the rest of the name.",
    action: "list(true, false)",
    observation: "songs",
    actual: 4,
    expected: 2,
    invariant: "listsOnlySongs",
    property:
      "Node creates a folder and a subfolder. Both hold one song and one note. The model tries a negative pattern and the `ignore` option with basename matching on and off. It expects two songs with the option on and one with it off.",
    trace: String.raw`State 1: <Initial predicate>
/\ songs = 1
/\ expected = 1

State 2: <list(TRUE,FALSE)>
/\ songs = 4
/\ expected = 2`,
    states: 2,
    compile: { entry: "src/index.ts", outDir: "out" },
    dependencies: [
      "@nodelib/fs.stat@2.0.5",
      "@nodelib/fs.walk@1.2.8",
      "glob-parent@5.1.2",
      "merge2@1.4.1",
      "micromatch@4.0.8",
    ],
    record: `import glob from "./package/out/index.js";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const results = [];
const cwd = mkdtempSync(join(tmpdir(), "album-"));
try {
  mkdirSync(join(cwd, "live"));
  for (const folder of ["", "live"]) {
    for (const name of ["intro.txt", "notes.txt"]) {
      writeFileSync(join(cwd, folder, name), "");
    }
  }
  for (const baseNameMatch of [false, true]) {
    const options = { cwd, baseNameMatch };
    results.push([
      glob.sync(["*.txt", "!notes.txt"], options).length,
      glob.sync("*.txt", { ...options, ignore: ["notes.txt"] }).length,
    ]);
  }
} finally {
  rmSync(cwd, { recursive: true });
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let songs = 1;
let expected = 1;

export const list = (matchBase: boolean, useIgnore: boolean) => {
  songs = outputs[matchBase ? 1 : 0][useIgnore ? 1 : 0];
  expected = matchBase ? 2 : 1;
};

export const listsOnlySongs = () => songs === expected;`,
    patch: `diff --git a/src/managers/tasks.ts b/src/managers/tasks.ts
index 1d27082..945038e 100644
--- a/src/managers/tasks.ts
+++ b/src/managers/tasks.ts
@@ -50,5 +50,13 @@ function processPatterns(input: Pattern[], settings: Settings): Pattern[] {
 \t */
 \tif (settings.baseNameMatch) {
-\t\tpatterns = patterns.map((pattern) => pattern.includes('/') ? pattern : \`**/\${pattern}\`);
+\t\tpatterns = patterns.map((pattern) => {
+\t\t\tif (pattern.includes('/')) {
+\t\t\t\treturn pattern;
+\t\t\t}
+
+\t\t\tconst name = utils.pattern.convertToPositivePattern(pattern);
+\t\t\tconst expanded = \`**/\${name}\`;
+\t\t\treturn utils.pattern.isNegativePattern(pattern) ? utils.pattern.convertToNegativePattern(expanded) : expanded;
+\t\t});
 \t}
\x20
`,
  },
  {
    name: "write-file-atomic",
    version: "8.0.0",
    file: "lib/index.js",
    line: 116,
    project: "write-file-atomic",
    title: "write-file-atomic saved half the samples in an Int16Array",
    summary:
      "Two 16-bit samples take four bytes. Both the sync and async calls wrote two bytes and reported success.",
    example:
      "An audio editor saves two samples, `new Int16Array([10, 20])`. The package [supports typed arrays](https://github.com/npm/write-file-atomic/blob/b5546a225c9065b4418ad806f48d6a564efd9035/docs/changelog-pre-4.0.0.md#L5) like Node's `fs.writeFile()`. Node wrote both samples. Reading back the file from `write-file-atomic` gave only the first one.",
    cause:
      "Both calls passed `data.length` to Node as the number of bytes to write. That counts elements. For an `Int16Array`, each element takes two bytes. The patch passes `data.byteLength` to both calls.",
    action: "save(2, false)",
    observation: "bytes",
    actual: 2,
    expected: 4,
    invariant: "writesBothSamples",
    property:
      "Node saves two samples with the sync and async calls. Each sample takes one or two bytes. The model checks that the file holds both samples in all four cases.",
    trace: String.raw`State 1: <Initial predicate>
/\ bytes = 2
/\ expected = 2

State 2: <save(2,FALSE)>
/\ bytes = 2
/\ expected = 4`,
    states: 2,
    dependencies: ["signal-exit@4.1.0"],
    record: `import write from "./package/lib/index.js";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const directory = mkdtempSync(join(tmpdir(), "samples-"));
const file = join(directory, "clip.raw");
const sizes = [];
try {
  for (const samples of [new Uint8Array([10, 20]), new Int16Array([10, 20])]) {
    await write(file, samples);
    const asyncSize = statSync(file).size;
    write.sync(file, samples);
    sizes.push([asyncSize, statSync(file).size]);
  }
} finally {
  rmSync(directory, { recursive: true });
}
console.log(JSON.stringify(sizes));`,
    model: `import { outputs } from "./outputs.ts";

let bytes = 2;
let expected = 2;

export const save = (width: 1 | 2, sync: boolean) => {
  bytes = outputs[width - 1][sync ? 1 : 0];
  expected = 2 * width;
};

export const writesBothSamples = () => bytes === expected;`,
    patch: `diff --git a/lib/index.js b/lib/index.js
index d470cdd..46453b9 100644
--- a/lib/index.js
+++ b/lib/index.js
@@ -114,5 +114,5 @@ async function writeFileAsync (filename, data, options = {}) {
     }
     if (ArrayBuffer.isView(data)) {
-      await promisify(fs.write)(fd, data, 0, data.length, 0)
+      await promisify(fs.write)(fd, data, 0, data.byteLength, 0)
     } else if (data != null) {
       await promisify(fs.write)(fd, String(data), 0, String(options.encoding || 'utf8'))
@@ -221,5 +221,5 @@ function writeFileSync (filename, data, options) {
     }
     if (ArrayBuffer.isView(data)) {
-      fs.writeSync(fd, data, 0, data.length, 0)
+      fs.writeSync(fd, data, 0, data.byteLength, 0)
     } else if (data != null) {
       fs.writeSync(fd, String(data), 0, String(options.encoding || 'utf8'))
`,
  },
  {
    name: "currency.js",
    version: "2.0.4",
    file: "src/currency.js",
    line: 179,
    project: "currency.js",
    title: "currency.js turned a positive amount negative",
    summary:
      "`currency(2147483648).dollars()` returned `-2147483648`. The amount in cents was still correct.",
    example:
      "The [documented range](https://github.com/scurker/currency.js/blob/da80200de4680474316d6765c879fdd5e5ececd8/readme.md#L26) goes up to 9,007,199,254,740,991 cents. This amount is 214,748,364,800 cents. Reading the whole dollars changed the sign. Subtracting one dollar before reading gave the correct answer.",
    cause:
      "The double bitwise NOT operator `~~` converts a number to a signed 32-bit integer. The first value above 2,147,483,647 wraps to a negative number. The patch takes the remainder in cents and subtracts it before dividing by the scale. Neither method needs a 32-bit conversion.",
    action: "read(1)",
    observation: "dollars",
    actual: -2147483648,
    expected: 2147483648,
    invariant: "keepsWholeAmount",
    property:
      "The model calls `dollars()` on four whole numbers around the signed 32-bit limits. Each result should equal the amount passed to the constructor.",
    trace: String.raw`State 1: <Initial predicate>
/\ dollars = 0
/\ amount = 0

State 2: <read(1)>
/\ dollars = -2147483648
/\ amount = "2147483648"`,
    states: 5,
    bundle: "browser",
    model: `import currency from "./module.js";

let dollars = 0;
let amount = 0;

export const read = (index: 0 | 1 | 2 | 3) => {
  amount = [2147483647, 2147483648, -2147483648, -2147483649][index];
  dollars = currency(amount).dollars();
};

export const keepsWholeAmount = () => dollars === amount;`,
    patch: `diff --git a/src/currency.js b/src/currency.js
index 1edc89f..fced681 100644
--- a/src/currency.js
+++ b/src/currency.js
@@ -177,5 +177,5 @@ currency.prototype = {
    */
   dollars() {
-    return ~~this.value;
+    return (this.intValue - this.cents()) / this._precision || 0;
   },
\x20
@@ -186,5 +186,5 @@ currency.prototype = {
   cents() {
     let { intValue, _precision } = this;
-    return ~~(intValue % _precision);
+    return intValue % _precision || 0;
   },
\x20
`,
  },
  {
    name: "number-precision",
    version: "1.6.0",
    file: "src/index.ts",
    line: 40,
    project: "number-precision",
    title: "An uppercase E changed a product in number-precision",
    summary: 'Multiplying `"1e-2"` by 100 gave 1. Changing the exponent marker to `E` gave 0.01.',
    example:
      "A spreadsheet writes one hundredth as `1E-2`. A chart multiplies the number by 100 to display a percentage. The chart displayed 0.01% instead of 1%. The package's [decimal place tests](https://github.com/nefe/number-precision/blob/6e721680ca116b5b2c3c03db2b36ac57358cd595/test/index.test.ts#L24-L25) accept both spellings.",
    cause:
      "`digitLength()` recognized both letters, but `float2Fixed()` only looked for a lowercase `e`. It left `1E-2` at 0.01 instead of scaling it to 1. The multiplication then divided by 100 a second time. The patch uses the same check in both functions.",
    action: "scale(true, false)",
    observation: "product",
    actual: 0.01,
    expected: 1,
    invariant: "cancelsExponent",
    property:
      "The model writes one tenth and one hundredth with each exponent marker. Multiplying by ten or 100, respectively, should give one.",
    trace: String.raw`State 1: <Initial predicate>
product = 1

State 2: <scale(TRUE,FALSE)>
product = "0.01"`,
    states: 5,
    bundle: "browser",
    model: `import { times } from "./module.js";

let product = 1;

export const scale = (uppercase: boolean, tenths: boolean) => {
  const text = (uppercase ? "1E-" : "1e-") + (tenths ? 1 : 2);
  product = times(text, tenths ? 10 : 100);
};

export const cancelsExponent = () => product === 1;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index 9393b02..296cec4 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -38,5 +38,5 @@ function digitLength(num: NumberType): number {
  */
 function float2Fixed(num: NumberType): number {
-  if (num.toString().indexOf('e') === -1) {
+  if (!/[eE]/.test(num.toString())) {
     return Number(num.toString().replace('.', ''));
   }
`,
  },
  {
    name: "round-to",
    version: "8.0.0",
    file: "index.js",
    line: 8,
    project: "round-to",
    title: "round-to threw when rounding 1 to 100 decimal places",
    summary:
      "`roundTo(1, 100)` threw a `RangeError` even though the number has no fractional digits.",
    example:
      "`roundTo(1, 97)` returned 1. At 100 places, the same call threw an error. The [precision argument](https://github.com/sindresorhus/round-to/blob/be72d413ba5057552f9ac052e97c2739331638da/readme.md#L88-L92) accepts integer values. Rounding `1e100` to zero places failed for the same reason.",
    cause:
      "The library multiplied 1 by 10 to the power of 100. To remove floating point noise, it asked `toPrecision()` for 103 significant digits. The method accepts at most 100. The patch reads the decimal places from the number's scientific notation. If the number already fits, it returns the input before scaling.",
    action: "round(100)",
    observation: "result",
    actual: "RangeError",
    expected: "1",
    invariant: "keepsOne",
    property: "The model rounds 1 to 0, 97 and 100 places. Each call should return 1.",
    trace: String.raw`State 1: <Initial predicate>
result = "1"

State 2: <round(100)>
result = "RangeError"`,
    states: 1,
    model: `import { roundTo } from "./package/index.js";

let result = "1";

export const round = (places: 0 | 97 | 100) => {
  try {
    result = String(roundTo(1, places));
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
    result = "RangeError";
  }
};

export const keepsOne = () => result === "1";`,
    patch: `diff --git a/index.js b/index.js
index 9381c8d..ad8298e 100644
--- a/index.js
+++ b/index.js
@@ -78,4 +78,10 @@ function round(method, number, precision, {roundingRule = 'toNearestOrAwayFromZe
 \t}
\x20
+\tconst [coefficient, exponent] = number.toExponential().split('e');
+\tconst places = (coefficient.split('.')[1]?.length ?? 0) - Number(exponent);
+\tif (precision >= places) {
+\t\treturn number;
+\t}
+
 \tconst power = 10 ** precision;
\x20
`,
  },
  {
    name: "compare-versions",
    version: "6.1.1",
    file: "src/utils.ts",
    line: 46,
    project: "compare-versions",
    title: "compare-versions ranked alpha and alpha.0 as the same release",
    summary:
      '`compareVersions("1.0.0-alpha", "1.0.0-alpha.0")` returned 0. The extra zero should put the second version later.',
    example:
      "A release list already contains `1.0.0-alpha`. The next release is `1.0.0-alpha.0`. Under [Semantic Versioning](https://semver.org/spec/v2.0.0.html#spec-item-11), adding an identifier after a shared prerelease prefix increases precedence. The comparator treated both versions as equal.",
    cause:
      "The comparator filled in missing numbers with zero so `1` could equal `1.0`. It did the same for prerelease identifiers. The patch compares prerelease identifiers separately in both version comparisons and range checks. It compares the shared prefix before using the length of the list.",
    action: "compare(0, false)",
    observation: "order",
    actual: 0,
    expected: -1,
    invariant: "shorterFirst",
    property:
      "The model adds `.0` or `.1` to `alpha`. The shorter prerelease must sort first in either argument order.",
    trace: String.raw`State 1: <Initial predicate>
/\ order = -1
/\ expected = -1

State 2: <compare(0,FALSE)>
/\ order = 0
/\ expected = -1`,
    states: 4,
    bundle: "browser",
    entry: "src/index.ts",
    model: `import { compareVersions } from "./module.js";

let order = -1;
let expected = -1;

export const compare = (suffix: 0 | 1, reverse: boolean) => {
  const first = "1.0.0-alpha";
  const second = first + "." + suffix;
  order = reverse ? compareVersions(second, first) : compareVersions(first, second);
  expected = reverse ? 1 : -1;
};

export const shorterFirst = () => order === expected;`,
    patch: `diff --git a/src/compareVersions.ts b/src/compareVersions.ts
index 589cbfd..5ce444b 100644
--- a/src/compareVersions.ts
+++ b/src/compareVersions.ts
@@ -1,3 +1,3 @@
-import { compareSegments, validateAndParse } from './utils.js';
+import { comparePrerelease, compareSegments, validateAndParse } from './utils.js';
\x20
 /**
@@ -23,5 +23,5 @@ export const compareVersions = (v1: string, v2: string) => {
   // validate pre-release
   if (p1 && p2) {
-    return compareSegments(p1.split('.'), p2.split('.'));
+    return comparePrerelease(p1, p2);
   } else if (p1 || p2) {
     return p1 ? -1 : 1;
diff --git a/src/satisfies.ts b/src/satisfies.ts
index 66cb171..c95708c 100644
--- a/src/satisfies.ts
+++ b/src/satisfies.ts
@@ -1,4 +1,4 @@
 import { compare } from './compare.js';
-import { CompareOperator, compareSegments, validateAndParse } from './utils.js';
+import { CompareOperator, comparePrerelease, compareSegments, validateAndParse } from './utils.js';
\x20
 /**
@@ -51,5 +51,5 @@ export const satisfies = (version: string, range: string): boolean => {
     if (!vp) return false;
     if (compareSegments(v, r) !== 0) return false;
-    if (compareSegments(vp.split('.'), rp.split('.')) === -1) return false;
+    if (comparePrerelease(vp, rp) === -1) return false;
   }
\x20
diff --git a/src/utils.ts b/src/utils.ts
index c7ae849..f10726b 100644
--- a/src/utils.ts
+++ b/src/utils.ts
@@ -39,4 +39,19 @@ const compareStrings = (a: string, b: string) => {
 };
\x20
+export const comparePrerelease = (left: string, right: string) => {
+  const a = left.split('.');
+  const b = right.split('.');
+  for (let i = 0; i < Math.min(a.length, b.length); i++) {
+    if (a[i] === b[i]) continue;
+    const numericA = /^\\d+$/.test(a[i]);
+    const numericB = /^\\d+$/.test(b[i]);
+    if (numericA !== numericB) return numericA ? -1 : 1;
+    if (numericA && a[i].length !== b[i].length)
+      return a[i].length < b[i].length ? -1 : 1;
+    return a[i] < b[i] ? -1 : 1;
+  }
+  return Math.sign(a.length - b.length);
+};
+
 export const compareSegments = (
   a: string | string[] | RegExpMatchArray,
`,
  },
  {
    name: "cli-truncate",
    version: "6.2.0",
    file: "index.js",
    line: 90,
    project: "cli-truncate",
    title: "cli-truncate put three dots in one column",
    summary:
      'With `truncationCharacter: "..."`, shortening a label to one column returned all three dots.',
    example:
      'A terminal table narrows the song title column to one character. The caller asks `cliTruncate("Overture", 1, { truncationCharacter: "..." })` for the label. The result, `...`, ran two columns into the next cell. A two-column limit still returned all three dots.',
    cause:
      "The one-column shortcut returned the entire marker. The other paths also assumed the marker would fit. The patch measures it first. When it fills the available space, `sliceAnsi()` keeps only the part that fits without splitting a wide character.",
    action: "fit(1, true)",
    observation: "width",
    actual: 3,
    expected: 1,
    invariant: "withinColumn",
    property:
      "Node shortens the label with a dot or three dots in one, two and four columns. All the characters are ASCII, so the string length counts the occupied columns. The model checks that the label fits.",
    trace: String.raw`State 1: <Initial predicate>
/\ width = 1
/\ limit = 1

State 2: <fit(1,TRUE)>
/\ width = 3
/\ limit = 1`,
    states: 3,
    dependencies: ["slice-ansi@10.0.1", "string-width@8.3.0"],
    record: `import truncate from "./package/index.js";

const lengths = [1, 2, 4].map((columns) =>
  [".", "..."].map((truncationCharacter) =>
    truncate("Overture", columns, { truncationCharacter }).length
  )
);
console.log(JSON.stringify(lengths));`,
    model: `import { outputs } from "./outputs.ts";

let width = 1;
let limit = 1;

export const fit = (columns: 1 | 2 | 4, threeDots: boolean) => {
  const index = columns === 4 ? 2 : columns - 1;
  width = outputs[index][threeDots ? 1 : 0];
  limit = columns;
};

export const withinColumn = () => width <= limit;`,
    patch: `diff --git a/index.js b/index.js
index 5f79387..4006ba4 100644
--- a/index.js
+++ b/index.js
@@ -88,6 +88,6 @@ export default function cliTruncate(text, columns, options = {}) {
 \t}
\x20
-\tif (columns === 1) {
-\t\treturn truncationCharacter;
+\tif (stringWidth(truncationCharacter) >= columns) {
+\t\treturn sliceAnsi(truncationCharacter, 0, columns);
 \t}
\x20
`,
  },
  {
    name: "fraction.js",
    version: "5.3.4",
    file: "src/fraction.js",
    line: 713,
    project: "Fraction.js",
    title: "Fraction.js returned a negative absolute value",
    summary:
      "The base-four logarithm of one half is −0.5. Calling `abs()` on the result still gave −0.5.",
    example:
      "A chart uses a logarithm to measure distance from a baseline of 1. Both 2 and 1/2 should sit half a step from the baseline on a base-four scale. For 1/2, `new Fraction(1, 2).log(4).abs().valueOf()` returned a negative distance.",
    cause:
      "The logarithm reduced the ratio to `1/-2`. Fraction.js stores the sign separately and expects a positive denominator. Clearing the sign left the negative denominator in place. The patch moves the minus sign to the numerator before construction. The same change applies to the source and both module formats. The browser build needs regeneration before release.",
    action: "measure(2, true)",
    observation: "distance",
    actual: -0.5,
    expected: 0.5,
    invariant: "halfStep",
    property:
      "The model takes the absolute value of the base-four logarithm of 2 and 1/2. It repeats the check with 3 and 1/3 in base nine. The distance should always be one half.",
    trace: String.raw`State 1: <Initial predicate>
distance = "0.5"

State 2: <measure(2,TRUE)>
distance = "-0.5"`,
    states: 3,
    model: `import Fraction from "./package/dist/fraction.mjs";

let distance = 0.5;

export const measure = (factor: 2 | 3, reciprocal: boolean) => {
  const value = reciprocal ? new Fraction(1, factor) : new Fraction(factor);
  distance = value.log(factor * factor).abs().valueOf();
};

export const halfStep = () => distance === 0.5;`,
    patch: `diff --git a/dist/fraction.js b/dist/fraction.js
index 816d5db..6add3d5 100644
--- a/dist/fraction.js
+++ b/dist/fraction.js
@@ -704,7 +704,6 @@ Fraction.prototype = {
     }
\x20
-    return retN !== null && retD !== null
-      ? newFraction(retN, retD)
-      : null;
+    if (retN === null || retD === null) return null;
+    return retD < C_ZERO ? newFraction(-retN, -retD) : newFraction(retN, retD);
   },
\x20
diff --git a/dist/fraction.mjs b/dist/fraction.mjs
index f6267c4..77c82c2 100644
--- a/dist/fraction.mjs
+++ b/dist/fraction.mjs
@@ -704,7 +704,6 @@ Fraction.prototype = {
     }
\x20
-    return retN !== null && retD !== null
-      ? newFraction(retN, retD)
-      : null;
+    if (retN === null || retD === null) return null;
+    return retD < C_ZERO ? newFraction(-retN, -retD) : newFraction(retN, retD);
   },
\x20
diff --git a/src/fraction.js b/src/fraction.js
index 4292c48..883dfc8 100644
--- a/src/fraction.js
+++ b/src/fraction.js
@@ -710,7 +710,6 @@ Fraction.prototype = {
     }
\x20
-    return retN !== null && retD !== null
-      ? newFraction(retN, retD)
-      : null;
+    if (retN === null || retD === null) return null;
+    return retD < C_ZERO ? newFraction(-retN, -retD) : newFraction(retN, retD);
   },
\x20
`,
  },
  {
    name: "filesize",
    version: "11.0.36",
    file: "src/filesize.js",
    line: 180,
    project: "filesize",
    title: "filesize lost digits before applying the requested precision",
    summary:
      "The same 1,536 bytes became `2.000 kB` or `1.536 kB` with four significant digits. The result depended on a second setting.",
    example:
      "A table formats 1,536 bytes with `{ precision: 4, round: 0 }`. The [precision setting](https://github.com/avoidwork/filesize.js/blob/0a36248c9465d019bb0e03b60fff946ec27bec63/README.md#L68-L82) takes priority over `round`. The table should show `1.536 kB`. It showed `2.000 kB`.",
    cause:
      "The formatter first rounded 1.536 to 2. Applying four significant digits could only add zeros. The patch applies the requested precision directly to the scaled number. It keeps the existing rule for whole bytes and bits. When the result reaches the next unit, the formatter repeats that step in the new unit.",
    action: "format(0)",
    observation: "label",
    actual: "2.000 kB",
    expected: "1.536 kB",
    invariant: "keepsFourDigits",
    property:
      "The model requests four significant digits and varies `round` from zero through three. The label should stay the same in all four cases.",
    trace: String.raw`State 1: <Initial predicate>
label = "1.536 kB"

State 2: <format(0)>
label = "2.000 kB"`,
    states: 1,
    model: `import { filesize } from "./package/src/filesize.js";

let label = "1.536 kB";

export const format = (round: 0 | 1 | 2 | 3) => {
  label = filesize(1536, { precision: 4, round });
};

export const keepsFourDigits = () => label === "1.536 kB";`,
    patch: `diff --git a/src/filesize.js b/src/filesize.js
index ecf4f14..c6ec28c 100644
--- a/src/filesize.js
+++ b/src/filesize.js
@@ -177,13 +177,7 @@ export function filesize(
 \te = valueResult.e;
\x20
-\t// Rounding + auto-increment ceiling
-\tconst rounded = applyRounding(val, ceil, e, round, roundingFunc, autoExponent);
-\tresult[0] = rounded.value;
-\te = rounded.e;
-
-\t// Precision handling
-\tif (precisionAdjusted > 0) {
-\t\tconst precisionResult = applyPrecisionHandling(
-\t\t\tresult[0],
+\tconst rounded = precisionAdjusted > 0
+\t\t? applyPrecisionHandling(
+\t\t\te === 0 ? roundingFunc(val) : val,
 \t\t\tprecisionAdjusted,
 \t\t\te,
@@ -195,8 +189,8 @@ export function filesize(
 \t\t\tround,
 \t\t\texponent,
-\t\t);
-\t\tresult[0] = precisionResult.value;
-\t\te = precisionResult.e;
-\t}
+\t\t)
+\t\t: applyRounding(val, ceil, e, round, roundingFunc, autoExponent);
+\tresult[0] = rounded.value;
+\te = rounded.e;
\x20
 \t// Return the exponent only after every adjustment that other output
diff --git a/src/helpers.js b/src/helpers.js
index d34bbe9..de53866 100644
--- a/src/helpers.js
+++ b/src/helpers.js
@@ -362,5 +362,5 @@ export function applyPrecisionHandling(
\x20
 \t// Handle scientific notation by recalculating with incremented exponent
-\tif (result.includes(E) && e < 8 && autoExponent) {
+\tif ((result.includes(E) || Number(result) === ceil) && e < 8 && autoExponent) {
 \t\te++;
 \t\t// Apply precision to the unrounded value; rounding to \`round\` decimals
`,
  },
  {
    name: "numeral",
    version: "2.0.6",
    file: "src/formats/time.js",
    line: 22,
    project: "Numeral.js",
    title: "Numeral.js showed 60 seconds on a clock",
    summary:
      "A track lasting 59.5 seconds displayed as `0:00:60`. At the hour mark the display read `0:59:60`.",
    example:
      'A music player rounds each track\'s duration to the nearest second. For a track lasting 59.5 seconds, `numeral(59.5).format("00:00:00")` should display `0:01:00`. The player showed a zero in the minutes field and 60 in the seconds field.',
    cause:
      "The formatter computed hours and minutes before rounding the seconds left over. If that field reached 60, the minutes stayed put. The patch rounds the total first, then splits it into hours, minutes and seconds.",
    action: "display(595)",
    observation: "label",
    actual: "0:00:60",
    expected: "0:01:00",
    invariant: "sameClock",
    property:
      "The model tries 59.4, 59.5 and 3,599.5 seconds. Formatting each duration should give the same clock reading as formatting its nearest whole second.",
    trace: String.raw`State 1: <Initial predicate>
/\ label = ""
/\ expected = ""

State 2: <display(595)>
/\ label = "0:00:60"
/\ expected = "0:01:00"`,
    states: 4,
    model: `import numeral from "./package/numeral.js";

let label = "";
let expected = "";

export const display = (tenths: 594 | 595 | 35995) => {
  const seconds = tenths / 10;
  label = numeral(seconds).format("00:00:00");
  expected = numeral(Math.round(seconds)).format("00:00:00");
};

export const sameClock = () => label === expected;`,
    patch: `diff --git a/numeral.js b/numeral.js
index 22726c9..704af4d 100644
--- a/numeral.js
+++ b/numeral.js
@@ -981,7 +981,8 @@
         },
         format: function(value, format, roundingFunction) {
-            var hours = Math.floor(value / 60 / 60),
-                minutes = Math.floor((value - (hours * 60 * 60)) / 60),
-                seconds = Math.round(value - (hours * 60 * 60) - (minutes * 60));
+            var total = Math.round(value),
+                hours = Math.floor(total / 3600),
+                minutes = Math.floor((total - hours * 3600) / 60),
+                seconds = total - hours * 3600 - minutes * 60;
\x20
             return hours + ':' + (minutes < 10 ? '0' + minutes : minutes) + ':' + (seconds < 10 ? '0' + seconds : seconds);
diff --git a/src/formats/time.js b/src/formats/time.js
index b2d6737..6c4b37e 100644
--- a/src/formats/time.js
+++ b/src/formats/time.js
@@ -18,7 +18,8 @@
         },
         format: function(value, format, roundingFunction) {
-            var hours = Math.floor(value / 60 / 60),
-                minutes = Math.floor((value - (hours * 60 * 60)) / 60),
-                seconds = Math.round(value - (hours * 60 * 60) - (minutes * 60));
+            var total = Math.round(value),
+                hours = Math.floor(total / 3600),
+                minutes = Math.floor((total - hours * 3600) / 60),
+                seconds = total - hours * 3600 - minutes * 60;
\x20
             return hours + ':' + (minutes < 10 ? '0' + minutes : minutes) + ':' + (seconds < 10 ? '0' + seconds : seconds);
`,
  },
  {
    name: "camelcase",
    version: "10.0.0",
    file: "index.js",
    line: 26,
    project: "camelcase",
    title: "An accent changed the next word in camelcase",
    summary:
      "`caféMenu` kept its capital M when the accent was part of the letter. Writing the same accent separately produced `cafémenu`.",
    example:
      "Two files use the name `caféMenu`. One stores the letter é as a single character. The other stores an e followed by a combining acute accent. The [word boundary tests](https://github.com/sindresorhus/camelcase/blob/328428291b2f5c0e41dd4a2d0e5a942eb9de3b70/test.js#L950-L962) keep marks with their letters. When the M followed the accent directly, camelcase lost the break between words.",
    cause:
      "The scan remembered whether the previous character was lowercase. Reading a combining accent reset that flag. The patch groups each letter with the marks that follow it so the scan sees the lowercase e before the M. It also skips those marks when checking whether a name starts with two capitals.",
    action: "convert(true, false)",
    observation: "keepsCapital",
    actual: false,
    expected: true,
    invariant: "keepsSecondWord",
    property:
      "The model tries both spellings of é, with and without a hyphen before `Menu`. Every result should end in `Menu`.",
    trace: String.raw`State 1: <Initial predicate>
keepsCapital = TRUE

State 2: <convert(TRUE,FALSE)>
keepsCapital = FALSE`,
    states: 3,
    model: `import camelCase from "./package/index.js";

let keepsCapital = true;

export const convert = (separate: boolean, hyphen: boolean) => {
  const name = separate ? "cafe\\u0301" : "café";
  const result = camelCase(name + (hyphen ? "-" : "") + "Menu");
  keepsCapital = result.endsWith("Menu");
};

export const keepsSecondWord = () => keepsCapital;`,
    patch: `diff --git a/index.js b/index.js
index 18bd32b..b966269 100644
--- a/index.js
+++ b/index.js
@@ -4,5 +4,5 @@ const ALPHABETIC = /\\p{Alphabetic}/v;
 // A decimal digit in any script, not only ASCII like \`\\d\`. Other \\p{Number} characters, such as superscripts and Roman numerals, are not digit runs.
 const DIGIT = /\\p{Decimal_Number}/v;
-const LEADING_CAPITAL = /^\\p{Uppercase_Letter}(?!\\p{Uppercase_Letter})/v;
+const LEADING_CAPITAL = /^\\p{Uppercase_Letter}(?!\\p{Mark}*\\p{Uppercase_Letter})/v;
 const SEPARATORS = /[ \\-._]+/v;
 const LEADING_PREFIX = /^[$_]*/v;
@@ -22,7 +22,9 @@ const SEPARATORS_AND_IDENTIFIER = new RegExp(SEPARATORS.source + IDENTIFIER.sour
 const NUMBERS_AND_IDENTIFIER = new RegExp(String.raw\`\\p{Decimal_Number}+\` + IDENTIFIER.source, 'gv');
\x20
+const splitLetters = string => string.match(/.\\p{Mark}*/gsv) ?? [];
+
 const preserveCamelCase = (string, toLowerCase, toUpperCase, preserveConsecutiveUppercase) => {
 \t// Iterate code points, not code units. Letters outside the basic multilingual plane need a surrogate pair, so indexing the string directly would see two meaningless halves per letter.
-\tconst characters = [...string];
+\tconst characters = splitLetters(string);
 \tlet isLastCharLower = false;
 \tlet isLastCharUpper = false;
@@ -79,5 +81,5 @@ const processWithCasePreservation = (input, toLowerCase, shouldPreserveConsecuti
\x20
 \t// Iterate code points, not code units (see preserveCamelCase)
-\tconst characters = [...input];
+\tconst characters = splitLetters(input);
\x20
 \tfor (let index = 0; index < characters.length; index++) {
`,
  },
  {
    name: "micro-memoize",
    version: "5.2.4",
    file: "src/Cache.ts",
    line: 318,
    project: "micro-memoize",
    title: "micro-memoize kept an entry in a cache of size zero",
    summary:
      "With `maxSize: 0`, the first call left one entry in the cache. Calling the function with the same input reused that entry.",
    example:
      "A chart lets readers choose how many layouts to keep. Setting the limit to zero still kept the last layout. The [option](https://github.com/planttheidea/micro-memoize/blob/d9572878b3db4041d3b68a9121e636f7a3eba953/src/internalTypes.ts#L257-L261) sets the maximum number of entries. The cache accepted zero and reported a size of one.",
    cause:
      "The cache added the new entry before checking the limit. It could only remove a previous entry. An empty cache had no previous entry to remove. The patch returns the computed value without linking it into a zero-capacity cache. Explicit writes use the same path.",
    action: "store(0, false)",
    observation: "size",
    actual: 1,
    expected: 0,
    invariant: "respectsLimit",
    property:
      "The model gives the cache space for zero, one or two layouts. After a function call or a direct write, the number of entries must match the space available for one layout.",
    trace: String.raw`State 1: <Initial predicate>
/\ size = 0
/\ expected = 0

State 2: <store(0,FALSE)>
/\ size = 1
/\ expected = 0`,
    states: 2,
    bundle: "browser",
    entry: "src/index.ts",
    dependencies: ["fast-equals@5.4.8", "fast-stringify@4.0.3"],
    model: `import { memoize } from "./module.js";

let size = 0;
let expected = 0;

export const store = (limit: 0 | 1 | 2, direct: boolean) => {
  const layout = memoize((width: number) => width / 2, { maxSize: limit });
  if (direct) layout.cache.set([800], 400);
  else layout(800);
  size = layout.cache.size;
  expected = Math.min(limit, 1);
};

export const respectsLimit = () => size === expected;`,
    patch: `diff --git a/src/Cache.ts b/src/Cache.ts
index 2358828..1451763 100644
--- a/src/Cache.ts
+++ b/src/Cache.ts
@@ -304,4 +304,8 @@ export class Cache<Fn extends (...args: any[]) => any> {
     const node = { k: key, n: prevHead, p: undefined, v: value };
\x20
+    if (this.s === 0) {
+      return node;
+    }
+
     if (this.p) {
       node.v = this.w(node);
`,
  },
  {
    name: "keyv",
    version: "6.2.0",
    file: "core/keyv/src/keyv.ts",
    line: 524,
    project: "Keyv",
    title: "Keyv counted the same lookup as a hit and a miss",
    summary:
      "After storing `undefined`, `get` counted a hit and `getMany` counted a miss for the same key.",
    example:
      "An album has no cover. The app stores that result as `undefined` so it knows it already checked. Keyv confirmed that the key existed. Reading one album counted as a hit. Reading the same album in a list lowered the reported hit rate.",
    cause:
      "A stored entry contains a value and an optional expiry time. The batch reader checked for a miss after it extracted the value. At that point, a stored `undefined` looked like a missing key. The patch checks whether the entry exists, as the single reader does.",
    action: "read(0)",
    observation: "hits",
    actual: 0,
    expected: 1,
    invariant: "sameHitCount",
    property:
      "Node reads a stored `undefined`, a stored title and a missing key. The model compares the hit count from each batch with the count from the same read on its own.",
    trace: String.raw`State 1: <Initial predicate>
/\ hits = 0
/\ expected = 0

State 2: <read(0)>
/\ hits = 0
/\ expected = 1`,
    states: 2,
    bundle: "node",
    entry: "core/keyv/src/index.ts",
    dependencies: ["hookified@3.3.0"],
    record: `import { Keyv } from "./module.js";

const results = [];
for (const key of ["cover", "title", "artist"]) {
  const cache = new Keyv({ stats: true });
  await cache.set("cover", undefined);
  await cache.set("title", "Overture");
  await cache.get(key);
  const single = cache.stats.hits;
  cache.stats.reset();
  await cache.getMany([key]);
  results.push({ single, batch: cache.stats.hits });
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let hits = 0;
let expected = 0;

export const read = (sample: 0 | 1 | 2) => {
  hits = outputs[sample].batch;
  expected = outputs[sample].single;
};

export const sameHitCount = () => hits === expected;`,
    patch: `diff --git a/core/keyv/src/keyv.ts b/core/keyv/src/keyv.ts
index b771495..f70c326 100644
--- a/core/keyv/src/keyv.ts
+++ b/core/keyv/src/keyv.ts
@@ -521,6 +521,6 @@ export class Keyv<GenericValue = KeyvAny> extends Hookified {
\x20
 \t\t\tawait this.hookWithDeprecated(KeyvHooks.AFTER_GET_MANY, result);
-\t\t\tfor (let i = 0; i < result.length; i++) {
-\t\t\t\tif (result[i] === undefined) {
+\t\t\tfor (let i = 0; i < deserialized.length; i++) {
+\t\t\t\tif (deserialized[i] === undefined) {
 \t\t\t\t\tthis.emitTelemetry(KeyvEvents.STAT_MISS, keys[i]);
 \t\t\t\t} else {
`,
  },
  {
    name: "deep-eql",
    version: "5.0.2",
    file: "index.js",
    line: 245,
    project: "deep-eql",
    title: "deep-eql treated different pixels as equal",
    summary:
      "Two one-byte views of a grayscale image read 40 and 90. The equality test returned `true`.",
    example:
      "A drawing app compares two pixels in a row. It stores the row in one array and uses a `DataView` for each pixel. The first view reads 40 and the second reads 90. When both pixels belonged to the same row, deep-eql said they matched.",
    cause:
      "The comparison read the entire row twice. It dropped the offset and length of each view when it built the byte arrays. The patch passes both values to `Uint8Array` so the comparison reads only the selected pixels.",
    action: "compare(1, 90)",
    observation: "isEqual",
    actual: true,
    expected: false,
    invariant: "sameBrightness",
    property:
      "The model compares the first pixel with itself and with its neighbor. The pixels must compare equal exactly when their brightness values match.",
    trace: String.raw`State 1: <Initial predicate>
/\ isEqual = TRUE
/\ expected = TRUE

State 2: <compare(1,90)>
/\ isEqual = TRUE
/\ expected = FALSE`,
    states: 2,
    model: `import equal from "./package/index.js";

let isEqual = true;
let expected = true;

export const compare = (offset: 0 | 1, brightness: 40 | 90) => {
  const row = new Uint8Array([40, brightness]);
  const first = new DataView(row.buffer, 0, 1);
  const other = new DataView(row.buffer, offset, 1);
  isEqual = equal(first, other);
  expected = first.getUint8(0) === other.getUint8(0);
};

export const sameBrightness = () => isEqual === expected;`,
    patch: `diff --git a/index.js b/index.js
index 8e5e333..562c4e7 100644
--- a/index.js
+++ b/index.js
@@ -243,5 +243,9 @@ function extensiveDeepEqualByType(leftHandOperand, rightHandOperand, leftHandTyp
       return generatorEqual(leftHandOperand, rightHandOperand, options);
     case 'DataView':
-      return iterableEqual(new Uint8Array(leftHandOperand.buffer), new Uint8Array(rightHandOperand.buffer), options);
+      return iterableEqual(
+        new Uint8Array(leftHandOperand.buffer, leftHandOperand.byteOffset, leftHandOperand.byteLength),
+        new Uint8Array(rightHandOperand.buffer, rightHandOperand.byteOffset, rightHandOperand.byteLength),
+        options
+      );
     case 'ArrayBuffer':
       return iterableEqual(new Uint8Array(leftHandOperand), new Uint8Array(rightHandOperand), options);
`,
  },
  {
    name: "klona",
    version: "2.0.6",
    file: "src/index.js",
    line: 67,
    project: "klona",
    title: "klona copied three notes from a one-note selection",
    summary:
      "A copy of a one-note `DataView` started at the first note and included all three notes.",
    example:
      "A sequencer stores the MIDI notes 60, 64 and 67 in a row. A musician selected the middle note with `new DataView(notes.buffer, 1, 1)` and copied it. Reading the first note from the copy gave 60. The selection started at 64.",
    cause:
      "klona copied the buffer and passed it as the only argument to `DataView`. The constructor started at byte zero and used the entire buffer. The patch keeps the offset and length in both the default and full versions of klona.",
    action: "copy(false, 1)",
    observation: "notes",
    actual: "60,64,67",
    expected: "64",
    invariant: "keepsSelection",
    property:
      "The model selects one or two notes at either of two starting positions. The copy must keep the selected notes in order.",
    trace: String.raw`State 1: <Initial predicate>
/\ notes = ""
/\ expected = ""

State 2: <copy(FALSE,1)>
/\ notes = "60,64,67"
/\ expected = "64"`,
    states: 5,
    model: `import { klona } from "./package/src/index.js";

let notes = "";
let expected = "";

export const copy = (fromFirst: boolean, length: 1 | 2) => {
  const start = fromFirst ? 0 : 1;
  const row = new Uint8Array([60, 64, 67]);
  const selected = new DataView(row.buffer, start, length);
  const clone = klona(selected);
  notes = new Uint8Array(clone.buffer, clone.byteOffset, clone.byteLength).join(",");
  expected = row.slice(start, start + length).join(",");
};

export const keepsSelection = () => notes === expected;`,
    patch: `diff --git a/src/full.js b/src/full.js
index b5f86c3..9a7df37 100644
--- a/src/full.js
+++ b/src/full.js
@@ -30,5 +30,5 @@ export function klona(x) {
 \t\ttmp = new RegExp(x.source, x.flags);
 \t} else if (str === '[object DataView]') {
-\t\ttmp = new x.constructor( klona(x.buffer) );
+\t\ttmp = new x.constructor( klona(x.buffer), x.byteOffset, x.byteLength );
 \t} else if (str === '[object ArrayBuffer]') {
 \t\ttmp = x.slice(0);
diff --git a/src/index.js b/src/index.js
index 4b866ba..9712987 100755
--- a/src/index.js
+++ b/src/index.js
@@ -65,5 +65,5 @@ export function klona(x) {
\x20
 \tif (str === '[object DataView]') {
-\t\treturn new x.constructor( klona(x.buffer) );
+\t\treturn new x.constructor( klona(x.buffer), x.byteOffset, x.byteLength );
 \t}
\x20
`,
  },
  {
    name: "denque",
    version: "2.1.0",
    file: "index.js",
    line: 187,
    project: "Denque",
    title: "Denque lost the first song when it removed the last",
    summary:
      "`removeOne(-1)` returned the right song. It also lost the first song and left an empty slot at the end of the queue.",
    example:
      "A playlist contains A, B and C. Removing the last song returned C. The next song should have been A. Instead the queue held B and an empty slot. A test that checked only the return value passed.",
    cause:
      "Denque counted from the end to find the song. It then used the original negative index to decide which songs to move. The loop skipped every song and advanced the front of the queue. The patch uses the position counted from the front for both single and group removals. It moves the shorter side and closes the gap even when the queue wraps around.",
    action: "remove(1, false)",
    observation: "playlist",
    actual: "C:B,",
    expected: "C:A,B",
    invariant: "keepsOtherSongs",
    property:
      "The model removes the last or next-to-last song, alone or with the following song. The removed songs and the rest of the queue must match `Array.splice`.",
    trace: String.raw`State 1: <Initial predicate>
/\ playlist = ""
/\ expected = ""

State 2: <remove(1,FALSE)>
/\ playlist = "C:B,"
/\ expected = "C:A,B"`,
    states: 4,
    model: `import Denque from "./package/index.js";

let playlist = "";
let expected = "";

export const remove = (fromEnd: 1 | 2, pair: boolean) => {
  const songs = ["A", "B", "C"];
  const queue = new Denque(songs.slice());
  const removed = pair ? queue.remove(-fromEnd, 2) : [queue.removeOne(-fromEnd)];
  const selected = songs.splice(-fromEnd, pair ? 2 : 1);
  playlist = removed.join(",") + ":" + queue.toArray().join(",");
  expected = selected.join(",") + ":" + songs.join(",");
};

export const keepsOtherSongs = () => playlist === expected;`,
    patch: `diff --git a/index.js b/index.js
index 6b2e9d8..f1c1266 100644
--- a/index.js
+++ b/index.js
@@ -181,6 +181,6 @@ Denque.prototype.removeOne = function removeOne(index) {
   var len = this._list.length;
   if (i >= size || i < -size) return void 0;
-  if (i < 0) i += size;
-  i = (this._head + i) & this._capacityMask;
+  if (index < 0) index += size;
+  i = (this._head + index) & this._capacityMask;
   var item = this._list[i];
   var k;
@@ -212,5 +212,4 @@ Denque.prototype.remove = function remove(index, count) {
   var i = index;
   var removed;
-  var del_count = count;
   // expect a number or return undefined
   if ((i !== (i | 0))) {
@@ -219,5 +218,4 @@ Denque.prototype.remove = function remove(index, count) {
   if (this._head === this._tail) return void 0;
   var size = this.size();
-  var len = this._list.length;
   if (i >= size || i < -size || count < 1) return void 0;
   if (i < 0) i += size;
@@ -238,43 +236,17 @@ Denque.prototype.remove = function remove(index, count) {
     removed[k] = this._list[(this._head + i + k) & this._capacityMask];
   }
-  i = (this._head + i) & this._capacityMask;
-  if (index + count === size) {
-    this._tail = (this._tail - count + len) & this._capacityMask;
-    for (k = count; k > 0; k--) {
-      this._list[i = (i + 1 + len) & this._capacityMask] = void 0;
-    }
-    return removed;
-  }
-  if (index === 0) {
-    this._head = (this._head + count + len) & this._capacityMask;
-    for (k = count - 1; k > 0; k--) {
-      this._list[i = (i + 1 + len) & this._capacityMask] = void 0;
-    }
-    return removed;
-  }
-  if (i < size / 2) {
-    this._head = (this._head + index + count + len) & this._capacityMask;
-    for (k = index; k > 0; k--) {
-      this.unshift(this._list[i = (i - 1 + len) & this._capacityMask]);
-    }
-    i = (this._head - 1 + len) & this._capacityMask;
-    while (del_count > 0) {
-      this._list[i = (i - 1 + len) & this._capacityMask] = void 0;
-      del_count--;
+  var head = this._head;
+  var mask = this._capacityMask;
+  if (i < size - i - count) {
+    for (k = i - 1; k >= 0; k--) {
+      this._list[(head + k + count) & mask] = this._list[(head + k) & mask];
     }
-    if (index < 0) this._tail = i;
+    for (k = 0; k < count; k++) this.shift();
   } else {
-    this._tail = i;
-    i = (i + count + len) & this._capacityMask;
-    for (k = size - (count + index); k > 0; k--) {
-      this.push(this._list[i++]);
-    }
-    i = this._tail;
-    while (del_count > 0) {
-      this._list[i = (i + 1 + len) & this._capacityMask] = void 0;
-      del_count--;
+    for (k = i; k < size - count; k++) {
+      this._list[(head + k) & mask] = this._list[(head + k + count) & mask];
     }
+    for (k = 0; k < count; k++) this.pop();
   }
-  if (this._head < 2 && this._tail > 10000 && this._tail <= len >>> 2) this._shrinkArray();
   return removed;
 };
`,
  },
  {
    name: "radash",
    version: "12.1.1",
    file: "src/number.ts",
    line: 42,
    project: "Radash",
    title: "Radash reversed the endpoints of a countdown",
    summary: "`inRange(3, 3, 0)` excluded 3. The same countdown included 0, its stopping point.",
    example:
      "A countdown shows 3, 2 and 1. The [Radash documentation](https://github.com/rayepps/radash/blob/4cab1900d08e0997abc4f17aec3cbfe18958d766/docs/number/in-range.mdx#L3) says the range includes the starting number and excludes the end in either direction. Filtering with `inRange(value, 3, 0)` showed 2, 1 and 0.",
    cause:
      "Radash sorted the bounds before it compared the value. That always included the smaller number. The patch keeps the original order and reverses the comparisons for a descending range.",
    action: "tick(false, 0)",
    observation: "isVisible",
    actual: false,
    expected: true,
    invariant: "startsOnFirstTick",
    property:
      "The model counts up from 0 to 3 and down from 3 to 0. In either direction, it must include the first three ticks and skip the last.",
    trace: String.raw`State 1: <Initial predicate>
/\ isVisible = TRUE
/\ expected = TRUE

State 2: <tick(FALSE,0)>
/\ isVisible = FALSE
/\ expected = TRUE`,
    states: 2,
    bundle: "browser",
    model: `import { inRange } from "./module.js";

let isVisible = true;
let expected = true;

export const tick = (ascending: boolean, elapsed: 0 | 1 | 2 | 3) => {
  isVisible = ascending ? inRange(elapsed, 0, 3) : inRange(3 - elapsed, 3, 0);
  expected = elapsed < 3;
};

export const startsOnFirstTick = () => isVisible === expected;`,
    patch: `diff --git a/src/number.ts b/src/number.ts
index 8d7478c..3a4f80d 100644
--- a/src/number.ts
+++ b/src/number.ts
@@ -40,5 +40,7 @@ export function inRange(number: number, start: number, end?: number): boolean {
   }
\x20
-  return number >= Math.min(start, end) && number < Math.max(start, end)
+  return start > end
+    ? number <= start && number > end
+    : number >= start && number < end
 }
\x20
`,
  },
  {
    name: "es-toolkit",
    version: "1.54.0",
    file: "src/math/percentile.ts",
    line: 54,
    project: "es-toolkit",
    title: "es-toolkit picked the eighth score for the seventh percentile",
    summary:
      "For scores from 1 through 100, the nearest rank for 7% is 7. `percentile` returned 8.",
    example:
      "A teacher ranks 100 scores from 1 to 100. Under the nearest rank rule, the seventh percentile is the seventh score in the sorted list. The function chose the eighth score.",
    cause:
      "Multiplying 100 by `7 / 100` produced `7.000000000000001`. Rounding up moved the result to the next score. The patch multiplies by the percentage first and checks the lower rank's percentage before moving up. This also handles fractional percentages that land on a rank.",
    action: "rank(7)",
    observation: "score",
    actual: 8,
    expected: 7,
    invariant: "sameRank",
    property:
      "The model checks four percentiles of the scores 1 through 100. For this list, each percentile must equal the score at that rank.",
    trace: String.raw`State 1: <Initial predicate>
/\ score = 0
/\ expected = 0

State 2: <rank(7)>
/\ score = 8
/\ expected = 7`,
    states: 5,
    bundle: "browser",
    model: `import { percentile } from "./module.js";

let score = 0;
let expected = 0;

export const rank = (percent: 7 | 25 | 56 | 100) => {
  const scores = Array.from({ length: 100 }, (_value, index) => index + 1);
  score = percentile(scores, percent);
  expected = percent;
};

export const sameRank = () => score === expected;`,
    patch: `diff --git a/src/math/percentile.ts b/src/math/percentile.ts
index eba109f..23a8eef 100644
--- a/src/math/percentile.ts
+++ b/src/math/percentile.ts
@@ -52,5 +52,6 @@ export function percentile(arr: readonly number[], percentile: number): number {
   }
\x20
-  const index = Math.ceil(sorted.length * (percentile / 100)) - 1;
+  const lowerRank = Math.floor((sorted.length * percentile) / 100);
+  const index = percentile <= (lowerRank * 100) / sorted.length ? lowerRank - 1 : lowerRank;
   return sorted[index];
 }
`,
  },
  {
    name: "d3-array",
    version: "3.2.5",
    file: "src/quantile.js",
    line: 42,
    project: "d3-array",
    title: "d3-array marked the highest reading as the median",
    summary: "For three readings and two gaps, `median` returned 20. `medianIndex` pointed to 30.",
    example:
      "A chart records 30, a gap, 10, another gap and 20. Sorting the three readings puts 20 in the middle. The chart used `medianIndex` to highlight that point. It marked the first point, 30, even though `median` gave the correct value.",
    cause:
      "The value calculation skipped missing readings. The index calculation counted all five positions, then moved the gaps to the end and picked the third reading. The patch keeps the original positions of the numeric readings and finds the middle of that shorter list.",
    action: "mark(false, false)",
    observation: "highlight",
    actual: 30,
    expected: 20,
    invariant: "marksMedian",
    property:
      "The model places two gaps in a series of three readings. With or without the gaps, the index must point to 20.",
    trace: String.raw`State 1: <Initial predicate>
highlight = 20

State 2: <mark(FALSE,FALSE)>
highlight = 30`,
    states: 1,
    bundle: "browser",
    entry: "src/median.js",
    model: `import { medianIndex } from "./module.js";

let highlight = 20;

export const mark = (complete: boolean, reverse: boolean) => {
  const readings = complete ? [30, 10, 20] : [30, null, 10, null, 20];
  if (reverse) readings.reverse();
  highlight = readings[medianIndex(readings)] ?? 0;
};

export const marksMedian = () => highlight === 20;`,
    patch: `diff --git a/src/quantile.js b/src/quantile.js
index 75d9726..71040bb 100644
--- a/src/quantile.js
+++ b/src/quantile.js
@@ -35,10 +35,10 @@ export function quantileSorted(values, p, valueof = number) {
 export function quantileIndex(values, p, valueof = number) {
   if (isNaN(p = +p)) return;
-  numbers = Float64Array.from(values, (_, i) => number(valueof(values[i], i, values)));
+  numbers = Float64Array.from(values, (value, i) => number(valueof(value, i, values)));
   if (p <= 0) return minIndex(numbers);
   if (p >= 1) return maxIndex(numbers);
   var numbers,
-      index = Uint32Array.from(values, (_, i) => i),
-      j = numbers.length - 1,
+      index = Uint32Array.from(numbers, (_, i) => i).filter(i => !isNaN(numbers[i])),
+      j = index.length - 1,
       i = Math.floor(j * p);
   quickselect(index, i, 0, j, (i, j) => ascendingDefined(numbers[i], numbers[j]));
`,
  },
  {
    name: "d3-format",
    version: "3.1.3",
    file: "src/locale.js",
    line: 80,
    project: "d3-format",
    title: "d3-format copied a unit prefix into a blank label",
    summary:
      "The label for a missing value depended on the previous number. After 1,000 it read `k`. After 1,000,000 it read `M`.",
    example:
      'A chart uses `formatLocale({ nan: "" })` to leave gaps blank. Its SI formatter writes 1,000 as `1.0k`. When the next reading was missing, the label kept the k. Formatting that missing reading first gave an empty label.',
    cause:
      "The formatter remembered the scale of the last number. It checked whether the finished label was numeric before it added a prefix. JavaScript converts an empty string to zero in that check. The patch tests the original value once and uses that result when it adds the prefix.",
    action: "label(1000)",
    observation: "text",
    actual: "k",
    expected: "",
    invariant: "leavesGap",
    property:
      "The model formats a number, then a missing reading. The second label must stay empty for each scale.",
    trace: String.raw`State 1: <Initial predicate>
text = ""

State 2: <label(1000)>
text = "k"`,
    states: 4,
    bundle: "browser",
    entry: "src/index.js",
    model: `import { formatLocale } from "./module.js";

let text = "";

export const label = (value: 1000 | 1000000 | 1000000000) => {
  const format = formatLocale({ nan: "" }).format(".2s");
  format(value);
  text = format(NaN);
};

export const leavesGap = () => text === "";`,
    patch: `diff --git a/src/locale.js b/src/locale.js
index 7a40df5..6c195dd 100644
--- a/src/locale.js
+++ b/src/locale.js
@@ -78,5 +78,6 @@ export default function(locale) {
\x20
         // Perform the initial formatting.
-        value = isNaN(value) ? nan : formatType(Math.abs(value), precision);
+        var missing = isNaN(value);
+        value = missing ? nan : formatType(Math.abs(value), precision);
\x20
         // Trim insignificant zeros.
@@ -88,5 +89,5 @@ export default function(locale) {
         // Compute the prefix and suffix.
         valuePrefix = (valueNegative ? (sign === "(" ? sign : minus) : sign === "-" || sign === "(" ? "" : sign) + valuePrefix;
-        valueSuffix = (type === "s" && !isNaN(value) && prefixExponent !== undefined ? prefixes[8 + prefixExponent / 3] : "") + valueSuffix + (valueNegative && sign === "(" ? ")" : "");
+        valueSuffix = (type === "s" && !missing && prefixExponent !== undefined ? prefixes[8 + prefixExponent / 3] : "") + valueSuffix + (valueNegative && sign === "(" ? ")" : "");
\x20
         // Break the formatted value into the integer “value” part that can be
`,
  },
  {
    name: "d3-time-format",
    version: "4.1.1",
    file: "src/locale.js",
    line: 221,
    project: "d3-time-format",
    title: "d3-time-format moved a Thursday to Monday",
    summary:
      "Parsing the ISO week date `2024-W09-4` gave February 26. The fourth day of that week was February 29.",
    example:
      'A calendar exports Thursday, February 29 as `2024-W09-4`. Reading it back with `utcParse("%G-W%V-%u")` put the entry on Monday, three days early. Sunday moved back six days.',
    cause:
      "The parser stored the weekday from `%u` in one field. The ISO week calculation looked only for the field from `%w` and chose Monday whenever it was absent. The patch uses `%u` when available and converts Sunday from 7 to 0, as the other week formats do.",
    action: "read(4)",
    observation: "date",
    actual: "2024-02-26",
    expected: "2024-02-29",
    invariant: "keepsWeekday",
    property:
      "The model reads Monday, Thursday and Sunday of the same ISO week. Each date must fall the right number of days after February 26.",
    trace: String.raw`State 1: <Initial predicate>
/\ date = ""
/\ expected = ""

State 2: <read(4)>
/\ date = "2024-02-26"
/\ expected = "2024-02-29"`,
    states: 4,
    bundle: "browser",
    entry: "src/index.js",
    dependencies: ["d3-time@3.1.1"],
    model: `import { utcParse } from "./module.js";

let date = "";
let expected = "";

export const read = (weekday: 1 | 4 | 7) => {
  const parse = utcParse("%G-W%V-%u");
  const day = parse("2024-W09-" + weekday);
  date = day.toISOString().slice(0, 10);
  expected = new Date(Date.UTC(2024, 1, 25 + weekday)).toISOString().slice(0, 10);
};

export const keepsWeekday = () => date === expected;`,
    patch: `diff --git a/src/locale.js b/src/locale.js
index cc0dac2..a15e7d2 100644
--- a/src/locale.js
+++ b/src/locale.js
@@ -219,5 +219,5 @@ export default function formatLocale(locale) {
       if ("V" in d) {
         if (d.V < 1 || d.V > 53) return null;
-        if (!("w" in d)) d.w = 1;
+        if (!("w" in d)) d.w = "u" in d ? d.u % 7 : 1;
         if ("Z" in d) {
           week = utcDate(newDate(d.y, 0, 1)), day = week.getUTCDay();
`,
  },
  {
    name: "d3-scale",
    version: "4.0.3",
    file: "src/quantize.js",
    line: 41,
    project: "d3-scale",
    title: "d3-scale gave the legend a function in place of a color",
    summary:
      "A quantize scale used gray for missing values. Asking `scale.unknown()` for that color returned the scale itself.",
    example:
      'A map uses `scaleQuantize().unknown("gray")` to fill regions with no data. The map drew them in gray. The legend called `scale.unknown()` to read the same color and got a function.',
    cause:
      "The setter returns the scale so callers can chain methods. The getter returned the same thing. The patch makes the getter return the stored value, as it does on threshold and quantile scales.",
    action: "read(false, false)",
    observation: "color",
    actual: "function",
    expected: "gray",
    invariant: "matchesMap",
    property:
      "The model sets a missing color, then reads it back on the original scale or a copy. The getter must return the same color the scale uses for a missing value.",
    trace: String.raw`State 1: <Initial predicate>
/\ color = ""
/\ expected = ""

State 2: <read(FALSE,FALSE)>
/\ color = "function"
/\ expected = "gray"`,
    states: 3,
    bundle: "browser",
    entry: "src/index.js",
    dependencies: [
      "d3-array@3.2.5",
      "d3-format@3.1.3",
      "d3-interpolate@3.0.2",
      "d3-time@3.1.1",
      "d3-time-format@4.1.1",
    ],
    model: `import { scaleQuantize } from "./module.js";

let color = "";
let expected = "";

export const read = (copy: boolean, dark: boolean) => {
  const scale = scaleQuantize().unknown(dark ? "black" : "gray");
  const legend = copy ? scale.copy() : scale;
  const value = legend.unknown();
  color = typeof value === "string" ? value : typeof value;
  expected = scale(null);
};

export const matchesMap = () => color === expected;`,
    patch: `diff --git a/src/quantize.js b/src/quantize.js
index 0f54003..cf4a9c4 100644
--- a/src/quantize.js
+++ b/src/quantize.js
@@ -39,5 +39,5 @@ export default function quantize() {
\x20
   scale.unknown = function(_) {
-    return arguments.length ? (unknown = _, scale) : scale;
+    return arguments.length ? (unknown = _, scale) : unknown;
   };
\x20
`,
  },
  {
    name: "color",
    version: "5.0.3",
    file: "index.js",
    line: 358,
    project: "Color",
    title: "Color made a transparent layer opaque in grayscale",
    summary: "`Color.rgb(20, 80, 140, 0.5).grayscale()` changed the opacity from 50% to 100%.",
    example:
      "A designer places a translucent blue layer over a photo. Switching that layer to grayscale hid the photo underneath. Even a fully transparent layer became visible.",
    cause:
      "The method calculated one brightness value and used it for all three color channels. It left out the fourth channel, so the new color took the default opacity of 1. The patch passes the original alpha to `Color.rgb`.",
    action: "convert(50)",
    observation: "opacity",
    actual: 100,
    expected: 50,
    invariant: "keepsOpacity",
    property:
      "The model converts a blue layer to gray at three opacity levels. The opacity must stay the same.",
    trace: String.raw`State 1: <Initial predicate>
/\ opacity = 100
/\ expected = 100

State 2: <convert(50)>
/\ opacity = 100
/\ expected = 50`,
    states: 3,
    bundle: "browser",
    dependencies: ["color-convert@3.1.3", "color-string@2.1.4"],
    model: `import Color from "./module.js";

let opacity = 100;
let expected = 100;

export const convert = (percent: 50 | 75 | 100) => {
  const blue = Color.rgb(20, 80, 140, percent / 100);
  opacity = blue.grayscale().alpha() * 100;
  expected = percent;
};

export const keepsOpacity = () => opacity === expected;`,
    patch: `diff --git a/index.js b/index.js
index 5a3e268..4564036 100644
--- a/index.js
+++ b/index.js
@@ -356,5 +356,5 @@ Color.prototype = {
 \t\tconst rgb = this.rgb().color;
 \t\tconst value = rgb[0] * 0.3 + rgb[1] * 0.59 + rgb[2] * 0.11;
-\t\treturn Color.rgb(value, value, value);
+\t\treturn Color.rgb(value, value, value, this.valpha);
 \t},
\x20
`,
  },
  {
    name: "color-convert",
    version: "3.1.3",
    file: "conversions.js",
    line: 960,
    project: "color-convert",
    title: "color-convert swapped black and white in CMYK",
    summary:
      "Converting black from grayscale to CMYK requested no ink. Converting white requested 100% black ink.",
    example:
      "A print preview starts with a grayscale ramp. The direct conversion of black, `convert.gray.cmyk(0)`, returned four zeros. Going through RGB gave `[0, 0, 0, 100]`. The two routes agreed at 50% gray, the shade in the existing [CMYK test](https://github.com/Qix-/color-convert/blob/5c106a633b5cd2de554d9c287ad31f9eeca7a271/test/basic.js#L240).",
    cause:
      "The grayscale percentage measures light. The last CMYK channel measures black ink. The converter copied one number into the other. The patch subtracts the light percentage from 100 to get the ink percentage.",
    action: "print(0)",
    observation: "ink",
    actual: 0,
    expected: 100,
    invariant: "matchesGray",
    property:
      "The model converts five grays from black to white. The percent of black ink and the gray level must add up to 100.",
    trace: String.raw`State 1: <Initial predicate>
/\ ink = 100
/\ gray = 0

State 2: <print(0)>
/\ ink = 0
/\ gray = 0`,
    states: 5,
    bundle: "browser",
    entry: "index.js",
    dependencies: ["color-name@2.1.1"],
    model: `import convert from "./module.js";

let ink = 100;
let gray = 0;

export const print = (level: 0 | 25 | 50 | 75 | 100) => {
  ink = convert.gray.cmyk(level)[3];
  gray = level;
};

export const matchesGray = () => ink + gray === 100;`,
    patch: `diff --git a/conversions.js b/conversions.js
index c6aac2c..66b47a2 100644
--- a/conversions.js
+++ b/conversions.js
@@ -958,5 +958,5 @@ convert.gray.hwb = function (gray) {
\x20
 convert.gray.cmyk = function (gray) {
-\treturn [0, 0, 0, gray[0]];
+\treturn [0, 0, 0, 100 - gray[0]];
 };
\x20
`,
  },
  {
    name: "tinycolor2",
    version: "1.6.0",
    file: "mod.js",
    line: 264,
    project: "TinyColor",
    title: "TinyColor changed a swatch when it copied it",
    summary: "Cloning `#33669971` gave `#33669970`. The copy lost one step of opacity.",
    example:
      "A palette editor uses `clone()` so a designer can edit a copy. The [method promises the same color](https://github.com/bgrins/TinyColor/blob/a93228a6782bfe9a6154da14f5a7ece3ad9fb6c4/README.md#L481-L484). Before the designer changed anything, saving the copy already gave a different hex code.",
    cause:
      "TinyColor printed the color as RGBA and parsed that text again. Printing rounded 113/255 to 0.44. Converting that fraction back to a byte gave 112. The patch copies the stored channels directly into a new instance. It updates the source and the unminified builds. The minified browser build needs regeneration before release.",
    action: "copy(71)",
    observation: "hex",
    actual: "#33669970",
    expected: "#33669971",
    invariant: "sameSwatch",
    property:
      "The model copies three swatches with different alpha bytes. Each eight-digit hex code must survive the copy.",
    trace: String.raw`State 1: <Initial predicate>
/\ hex = ""
/\ expected = ""

State 2: <copy(71)>
/\ hex = "#33669970"
/\ expected = "#33669971"`,
    states: 4,
    model: `import tinycolor from "./package/mod.js";

let hex = "";
let expected = "";

export const copy = (suffix: 71 | 80 | 99) => {
  const original = tinycolor("#336699" + suffix);
  expected = original.toHex8String();
  hex = original.clone().toHex8String();
};

export const sameSwatch = () => hex === expected;`,
    patch: `diff --git a/mod.js b/mod.js
index be6b382..1be5b99 100644
--- a/mod.js
+++ b/mod.js
@@ -262,5 +262,5 @@ tinycolor.prototype = {
   },
   clone: function () {
-    return tinycolor(this.toString());
+    return Object.assign(Object.create(tinycolor.prototype), this);
   },
\x20
diff --git a/npm/cjs/tinycolor.js b/npm/cjs/tinycolor.js
index 4f584ca..fb6d541 100644
--- a/npm/cjs/tinycolor.js
+++ b/npm/cjs/tinycolor.js
@@ -216,5 +216,5 @@
     },
     clone: function clone() {
-      return tinycolor(this.toString());
+      return Object.assign(Object.create(tinycolor.prototype), this);
     },
     _applyModification: function _applyModification(fn, args) {
diff --git a/npm/esm/tinycolor.js b/npm/esm/tinycolor.js
index 374f5ea..e110acf 100644
--- a/npm/esm/tinycolor.js
+++ b/npm/esm/tinycolor.js
@@ -210,5 +210,5 @@ tinycolor.prototype = {
   },
   clone: function clone() {
-    return tinycolor(this.toString());
+    return Object.assign(Object.create(tinycolor.prototype), this);
   },
   _applyModification: function _applyModification(fn, args) {
diff --git a/npm/tinycolor.js b/npm/tinycolor.js
index 52601df..25a3b81 100644
--- a/npm/tinycolor.js
+++ b/npm/tinycolor.js
@@ -219,5 +219,5 @@
     },
     clone: function clone() {
-      return tinycolor(this.toString());
+      return Object.assign(Object.create(tinycolor.prototype), this);
     },
     _applyModification: function _applyModification(fn, args) {
diff --git a/tinycolor.js b/tinycolor.js
index e52a3d5..09f7401 100644
--- a/tinycolor.js
+++ b/tinycolor.js
@@ -215,5 +215,5 @@
     },
     clone: function clone() {
-      return tinycolor(this.toString());
+      return Object.assign(Object.create(tinycolor.prototype), this);
     },
     _applyModification: function _applyModification(fn, args) {
`,
  },
  {
    name: "fecha",
    version: "4.2.3",
    file: "src/fecha.ts",
    line: 172,
    project: "Fecha",
    title: "Fecha printed 100 hundredths of a second",
    summary:
      "At 995 milliseconds, `ss.SS` printed `00.100`. Reading that as a decimal makes the time look almost nine tenths of a second early.",
    example:
      "A stopwatch displays hundredths of a second. At 995 milliseconds the field grew from two digits to three. The [format table](https://github.com/taylorhakes/fecha/blob/2aa169dea2746dca03187abbfcceecf9002f9dd4/README.md#L290-L305) gives `SS` a range of 00 to 99. A single `S` also produced 10.",
    cause:
      "The formatter rounded the fraction on its own, leaving the seconds field unchanged. The patch takes the first one or two digits of the milliseconds. It updates the source and both module builds. The minified build and source maps need regeneration before release.",
    action: "show(995, false)",
    observation: "display",
    actual: "00.100",
    expected: "00.99",
    invariant: "keepsDigits",
    property:
      "The model formats three times near the end of a second. Each fraction must match the first one or two digits of the three-digit field.",
    trace: String.raw`State 1: <Initial predicate>
/\ display = ""
/\ expected = ""

State 2: <show(995,FALSE)>
/\ display = "00.100"
/\ expected = "00.99"`,
    states: 3,
    bundle: "browser",
    model: `import { format } from "./module.js";

let display = "";
let expected = "";

export const show = (milliseconds: 995 | 998 | 999, tenths: boolean) => {
  const time = new Date(milliseconds);
  display = format(time, tenths ? "ss.S" : "ss.SS");
  expected = format(time, "ss.SSS").slice(0, tenths ? 4 : 5);
};

export const keepsDigits = () => display === expected;`,
    patch: `diff --git a/lib/fecha.js b/lib/fecha.js
index db93109..ee57995 100644
--- a/lib/fecha.js
+++ b/lib/fecha.js
@@ -123,8 +123,8 @@ var formatFlags = {
     ss: function (dateObj) { return pad(dateObj.getSeconds()); },
     S: function (dateObj) {
-        return String(Math.round(dateObj.getMilliseconds() / 100));
+        return String(Math.floor(dateObj.getMilliseconds() / 100));
     },
     SS: function (dateObj) {
-        return pad(Math.round(dateObj.getMilliseconds() / 10), 2);
+        return pad(Math.floor(dateObj.getMilliseconds() / 10), 2);
     },
     SSS: function (dateObj) { return pad(dateObj.getMilliseconds(), 3); },
diff --git a/lib/fecha.umd.js b/lib/fecha.umd.js
index b61a0f6..1d1aac9 100644
--- a/lib/fecha.umd.js
+++ b/lib/fecha.umd.js
@@ -129,8 +129,8 @@
       ss: function (dateObj) { return pad(dateObj.getSeconds()); },
       S: function (dateObj) {
-          return String(Math.round(dateObj.getMilliseconds() / 100));
+          return String(Math.floor(dateObj.getMilliseconds() / 100));
       },
       SS: function (dateObj) {
-          return pad(Math.round(dateObj.getMilliseconds() / 10), 2);
+          return pad(Math.floor(dateObj.getMilliseconds() / 10), 2);
       },
       SSS: function (dateObj) { return pad(dateObj.getMilliseconds(), 3); },
diff --git a/src/fecha.ts b/src/fecha.ts
index 6f6bcff..5cb7d87 100644
--- a/src/fecha.ts
+++ b/src/fecha.ts
@@ -170,7 +170,7 @@ const formatFlags: Record<
   ss: (dateObj: Date): string => pad(dateObj.getSeconds()),
   S: (dateObj: Date): string =>
-    String(Math.round(dateObj.getMilliseconds() / 100)),
+    String(Math.floor(dateObj.getMilliseconds() / 100)),
   SS: (dateObj: Date): string =>
-    pad(Math.round(dateObj.getMilliseconds() / 10), 2),
+    pad(Math.floor(dateObj.getMilliseconds() / 10), 2),
   SSS: (dateObj: Date): string => pad(dateObj.getMilliseconds(), 3),
   a: (dateObj: Date, i18n: I18nSettings): string =>
`,
  },
  {
    name: "timeago.js",
    version: "4.3.1",
    file: "src/utils/date.ts",
    line: 108,
    project: "timeago.js",
    title: "timeago.js treated timestamp zero as today",
    summary:
      "One minute after the Unix epoch appeared in the past when the reference time was `0`. The same call with `new Date(0)` put it one minute ahead.",
    example:
      "A timeline starts at midnight UTC on January 1, 1970. Its first event is at 00:01. Setting `relativeDate` to 0 made the formatter use the current time. At 01:00 UTC that day, the label read `59 minutes ago`. The numeric timestamp and the Date object refer to the same instant.",
    cause:
      "The formatter treated zero as a missing reference, so the formatter read the system clock. The patch uses the current time only when the reference is absent.",
    action: "compare(false, 1)",
    observation: "label",
    actual: "59 minutes ago",
    expected: "in 1 minute",
    invariant: "afterStart",
    property:
      "Node fixes the clock at 01:00 UTC. The model checks events one and two minutes after midnight. The labels must count forward from midnight whether the reference is a number or a Date.",
    trace: String.raw`State 1: <Initial predicate>
/\ label = ""
/\ expected = ""

State 2: <compare(FALSE,1)>
/\ label = "59 minutes ago"
/\ expected = "in 1 minute"`,
    states: 3,
    bundle: "browser",
    entry: "src/index.ts",
    record: `import { format } from "./module.js";
import { mock } from "node:test";

const labels = [];
mock.timers.enable({ apis: ["Date"], now: 3600000 });
try {
  for (const relativeDate of [0, new Date(0)]) {
    labels.push([60000, 120000].map(time => format(time, "en_US", { relativeDate })));
  }
} finally {
  mock.timers.reset();
}
console.log(JSON.stringify(labels));`,
    model: `import { outputs } from "./outputs.ts";

let label = "";
let expected = "";

export const compare = (asDate: boolean, minutes: 1 | 2) => {
  label = outputs[asDate ? 1 : 0][minutes - 1];
  expected = minutes === 1 ? "in 1 minute" : "in 2 minutes";
};

export const afterStart = () => label === expected;`,
    patch: `diff --git a/src/utils/date.ts b/src/utils/date.ts
index 3edbd41..9701784 100644
--- a/src/utils/date.ts
+++ b/src/utils/date.ts
@@ -106,5 +106,5 @@ export function formatDiff(diff: number, localeFunc: LocaleFunc): string {
  */
 export function diffSec(date: TDate, relativeDate?: TDate): number {
-  const relDate = relativeDate ? toDate(relativeDate) : new Date();
+  const relDate = relativeDate === undefined ? new Date() : toDate(relativeDate);
   return (+relDate - +toDate(date)) / 1000;
 }
`,
  },
  {
    name: "duration-fns",
    version: "3.0.2",
    file: "src/toString.ts",
    line: 46,
    project: "duration-fns",
    title: "duration-fns turned a week early into a week late",
    summary: "Formatting `{ weeks: -1 }` produced `P1W`. Parsing it back gave positive one week.",
    example:
      "A planner schedules a reminder one week before an event. Saving the offset and reading it back moved the reminder to a week after the event. Expressing the same offset as seven negative days kept it before the event.",
    cause:
      "The formatter took the absolute value of every negative duration and saved the sign for later. It returned early for a whole number of weeks, before it restored the sign. The patch includes the saved sign in that return value.",
    action: "schedule(false, 1)",
    observation: "offset",
    actual: 1,
    expected: -1,
    invariant: "sameOffset",
    property:
      "The model saves offsets of one and two weeks before and after an event. Reading them back must preserve their sign and size.",
    trace: String.raw`State 1: <Initial predicate>
/\ offset = 0
/\ expected = 0

State 2: <schedule(FALSE,1)>
/\ offset = 1
/\ expected = -1`,
    states: 5,
    bundle: "browser",
    entry: "src/index.ts",
    model: `import { parse, toString } from "./module.js";

let offset = 0;
let expected = 0;

export const schedule = (after: boolean, weeks: 1 | 2) => {
  expected = after ? weeks : -weeks;
  offset = parse(toString({ weeks: expected })).weeks;
};

export const sameOffset = () => offset === expected;`,
    patch: `diff --git a/src/toString.ts b/src/toString.ts
index d733189..4216986 100644
--- a/src/toString.ts
+++ b/src/toString.ts
@@ -44,5 +44,5 @@ export const toString = (
 \t// Weeks should not be included in the output, unless it is the only unit.
 \tif (getUnitCount(parsed) === 1 && parsed.weeks !== 0) {
-\t\treturn \`P\${parsed.weeks}W\`;
+\t\treturn \`\${isAllNegative ? '-' : ''}P\${parsed.weeks}W\`;
 \t}
\x20
`,
  },
  {
    name: "duration-js",
    version: "4.0.0",
    file: "duration.js",
    line: 156,
    project: "duration-js",
    title: "duration-js dropped a millisecond from 1.001 seconds",
    summary:
      '`new Duration("1.001s")` gave 1,000 milliseconds. Writing the duration as `1s1ms` gave 1,001.',
    example:
      "A subtitle starts one millisecond after the first second. The editor writes that offset as `1.001s`. Reading it back placed the subtitle at exactly one second. The two spellings of the same time should agree.",
    cause:
      "Multiplying the JavaScript number 1.001 by 1,000 gives `1000.9999999999999`. The parser discarded the fraction. The patch shifts the decimal point in the input text before converting it to a number. For minutes and larger units it then multiplies by the number of seconds in that unit.",
    action: "start(1)",
    observation: "milliseconds",
    actual: 1000,
    expected: 1001,
    invariant: "sameStart",
    property:
      "The model reads three offsets in seconds and compares the result with the requested number of milliseconds.",
    trace: String.raw`State 1: <Initial predicate>
/\ milliseconds = 0
/\ expected = 0

State 2: <start(1)>
/\ milliseconds = 1000
/\ expected = 1001`,
    states: 4,
    model: `import Duration from "./package/duration.js";

let milliseconds = 0;
let expected = 0;

export const start = (extra: 1 | 4 | 5) => {
  milliseconds = new Duration("1.00" + extra + "s").milliseconds();
  expected = 1000 + extra;
};

export const sameStart = () => milliseconds === expected;`,
    patch: `diff --git a/duration.js b/duration.js
index 1ac3b99..f0e3b78 100644
--- a/duration.js
+++ b/duration.js
@@ -143,5 +143,7 @@ var Duration = (function () {
\x20
             unit  = match[2];
-            value = Math.abs(parseFloat(match[1]));
+            var scale = unitMap[unit];
+            var shift = scale >= second;
+            value = Math.abs(parseFloat(shift ? match[1] + "e3" : match[1]));
             count++;
\x20
@@ -150,9 +152,9 @@ var Duration = (function () {
             }
\x20
-            if (typeof unitMap[unit] === "undefined") {
+            if (typeof scale === "undefined") {
               throw new Error("invalid unit: " + unit);
             }
\x20
-            total += value * unitMap[unit];
+            total += value * (shift ? scale / second : scale);
         }
\x20
`,
  },
  {
    name: "calendar-link",
    version: "2.12.0",
    file: "src/index.ts",
    line: 54,
    project: "calendar-link",
    title: "calendar-link shortened a one-hour event to zero minutes",
    summary:
      "A New Year's Eve event ran from 23:00 to midnight UTC. Its duration disappeared when the end time was the timestamp `0`.",
    example:
      "A calendar imports a concert from December 31, 1969. It starts at 23:00 UTC and ends an hour later, at the Unix epoch. The [event format](https://github.com/AnandChowdhary/calendar-link/blob/07d42e33babf7d744fc3adae9c7cd7dfd0d1ef46/README.md#L47-L49) accepts a timestamp or a Date. Passing `new Date(0)` gave an hour. Passing `0` set the end to 23:00.",
    cause:
      "The condition treated zero as false. Zero took the path for events with no end time or duration. That path reused the start. The patch tests for a missing end time explicitly.",
    action: "schedule(60, false)",
    observation: "lengthMinutes",
    actual: 0,
    expected: 60,
    invariant: "keepsLength",
    property:
      "The model creates events of 60 and 90 minutes. Each must keep its length when the end is a timestamp or a Date.",
    trace: String.raw`State 1: <Initial predicate>
/\ lengthMinutes = 0
/\ expected = 0

State 2: <schedule(60,FALSE)>
/\ lengthMinutes = 0
/\ expected = 60`,
    states: 3,
    bundle: "browser",
    dependencies: ["dayjs@1.11.23"],
    model: `import { eventify } from "./module.js";

let lengthMinutes = 0;
let expected = 0;

export const schedule = (minutes: 60 | 90, asDate: boolean) => {
  const event = eventify({
    title: "New Year's Eve",
    start: -minutes * 60000,
    end: asDate ? new Date(0) : 0,
  });
  lengthMinutes = event.endTime.diff(event.startTime, "minute");
  expected = minutes;
};

export const keepsLength = () => lengthMinutes === expected;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index 053480b..dbbfb27 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -52,5 +52,5 @@ export const eventify = (event: CalendarEvent, toUtc: boolean = true): Normalize
   const { start, end, duration, ...rest } = event;
   const startTime = parseDate(start, event.allDay, toUtc);
-  const endTime = end
+  const endTime = end != null
     ? parseDate(end, event.allDay, toUtc)
     : (() => {
`,
  },
  {
    name: "mnemonist",
    version: "0.40.8",
    file: "circular-buffer.js",
    line: 119,
    project: "Mnemonist",
    title: "A two-slot buffer in Mnemonist returned three readings",
    summary:
      "Loading `[1, 2, 3]` into a circular buffer of length two gave `[1, 2, 1]`. Adding each reading with `push` gave `[2, 3]`.",
    example:
      "A chart shows the two most recent readings. Initializing the chart with three readings repeated the oldest one and dropped the newest. The buffer reported three entries even though it had only two slots.",
    cause:
      "The array shortcut copied every input and set the size to the input length. Reading a third item wrapped around to the first slot. The patch keeps the shortcut when the input fits. It sends longer inputs through `push`, which already replaces the oldest entry. That path called a missing helper, so the patch also exposes the iterator that the module already imports.",
    action: "load(2)",
    observation: "readings",
    actual: "1,2,1",
    expected: "2,3",
    invariant: "keepsLatest",
    property:
      "The model gives a buffer two, three or four slots and loads three readings. It must return the readings that fit, starting with the oldest one it kept.",
    trace: String.raw`State 1: <Initial predicate>
/\ readings = ""
/\ expected = ""

State 2: <load(2)>
/\ readings = "1,2,1"
/\ expected = "2,3"`,
    states: 3,
    bundle: "browser",
    dependencies: ["obliterator@2.0.5"],
    model: `import CircularBuffer from "./module.js";

let readings = "";
let expected = "";

export const load = (capacity: 2 | 3 | 4) => {
  const values = [1, 2, 3];
  const buffer = CircularBuffer.from(values, Array, capacity);
  readings = buffer.toArray().join(",");
  expected = values.slice(-capacity).join(",");
};

export const keepsLatest = () => readings === expected;`,
    patch: `diff --git a/circular-buffer.js b/circular-buffer.js
index 01f7694..67de2b8 100644
--- a/circular-buffer.js
+++ b/circular-buffer.js
@@ -117,5 +117,5 @@ CircularBuffer.from = function(iterable, ArrayClass, capacity) {
   var buffer = new CircularBuffer(ArrayClass, capacity);
\x20
-  if (iterables.isArrayLike(iterable)) {
+  if (iterables.isArrayLike(iterable) && iterable.length <= capacity) {
     var i, l;
\x20
diff --git a/utils/iterables.js b/utils/iterables.js
index d95f701..aa71a11 100644
--- a/utils/iterables.js
+++ b/utils/iterables.js
@@ -88,4 +88,5 @@ function toArrayWithIndices(target) {
  * Exporting.
  */
+exports.forEach = forEach;
 exports.isArrayLike = isArrayLike;
 exports.guessLength = guessLength;
`,
  },
  {
    name: "remeda",
    version: "2.62.4",
    file: "packages/remeda/src/median.ts",
    line: 76,
    project: "Remeda",
    title: "A second copy of the same number made the median infinite",
    summary: "Remeda returned `1e308` for one reading and `Infinity` for two identical readings.",
    example:
      "The median of two equal values is the value itself. `median([1e308, 1e308])` returned a number larger than either input. Two copies of the negative value gave `-Infinity`.",
    cause:
      "Remeda added the two middle values before dividing by two. The sum exceeded the largest finite number in JavaScript. The patch halves the inputs first when their sum overflows. It keeps the original calculation for finite sums so tiny values survive the division.",
    action: "repeat(false, false)",
    observation: "isSame",
    actual: false,
    expected: true,
    invariant: "keepsValue",
    property:
      "The model repeats a positive or negative value twice or three times. The median must equal the repeated value.",
    trace: String.raw`State 1: <Initial predicate>
isSame = TRUE

State 2: <repeat(FALSE,FALSE)>
isSame = FALSE`,
    states: 1,
    bundle: "browser",
    model: `import { median } from "./module.js";

let isSame = true;

export const repeat = (negative: boolean, odd: boolean) => {
  const value = negative ? -1e308 : 1e308;
  const readings = odd ? [value, value, value] : [value, value];
  isSame = median(readings) === value;
};

export const keepsValue = () => isSame;`,
    patch: `diff --git a/packages/remeda/src/median.ts b/packages/remeda/src/median.ts
index 9bb8955..1bff509 100644
--- a/packages/remeda/src/median.ts
+++ b/packages/remeda/src/median.ts
@@ -74,4 +74,7 @@ function medianImplementation<T extends IterableContainer<number>>(
   const middleIndex = sortedData.length / 2;
\x20
-  return (sortedData[middleIndex]! + sortedData[middleIndex - 1]!) / 2;
+  const lower = sortedData[middleIndex - 1]!;
+  const upper = sortedData[middleIndex]!;
+  const sum = lower + upper;
+  return Number.isFinite(sum) ? sum / 2 : lower / 2 + upper / 2;
 }
`,
  },
  {
    name: "chroma-js",
    version: "3.3.0",
    file: "src/generator/scale.js",
    line: 212,
    project: "Chroma.js",
    title: "A color scale kept the old midpoint",
    summary:
      "After a chart moved its midpoint from 25 to 50, Chroma.js still painted 25 in the middle shade.",
    example:
      "A chart maps 0 to black, 25 to gray and 100 to white. Call `scale.domain([0, 100])` to space the shades evenly. The scale still gives 25 the color `#808080`. A new scale gives it `#404040`.",
    cause:
      "Chroma.js kept the previous mapping for uneven intervals. When the chart supplied a color for each stop, the scale could also reuse a color it had already computed. The patch clears both the mapping and the saved colors when the domain changes.",
    action: "redraw(false, false)",
    observation: "shade",
    actual: "#808080",
    expected: "#404040",
    invariant: "matchesNewScale",
    property:
      "The model changes the domain of a gradient with two or three colors. Whether the chart read a color before the change or not, the result must match a new scale.",
    trace: String.raw`State 1: <Initial predicate>
/\ shade = ""
/\ expected = ""

State 2: <redraw(FALSE,FALSE)>
/\ shade = "#808080"
/\ expected = "#404040"`,
    states: 2,
    bundle: "browser",
    entry: "index.js",
    model: `import chroma from "./module.js";

let shade = "";
let expected = "";

export const redraw = (middle: boolean, read: boolean) => {
  const colors = middle ? ["black", "gray", "white"] : ["black", "white"];
  const scale = chroma.scale(colors).domain([0, 25, 100]);
  if (read) scale(25);
  shade = scale.domain([0, 100])(25).hex();
  expected = chroma.scale(colors).domain([0, 100])(25).hex();
};

export const matchesNewScale = () => shade === expected;`,
    patch: `diff --git a/src/generator/scale.js b/src/generator/scale.js
index bd00d42..79eaeb1 100644
--- a/src/generator/scale.js
+++ b/src/generator/scale.js
@@ -210,4 +210,6 @@ export default function (colors) {
         _min = domain[0];
         _max = domain[domain.length - 1];
+        resetCache();
+        tMapDomain = (t) => t;
         _pos = [];
         const k = _colors.length;
`,
  },
  {
    name: "lodash",
    version: "4.18.1",
    slug: "lodash-map",
    file: "_equalByTag.js",
    line: 96,
    project: "Lodash",
    title: "Lodash treated a map key and its value as interchangeable",
    summary: "`isEqual` said a map from `red` to `blue` matched a map from `blue` to `red`.",
    example:
      "Two maps describe different color substitutions. One replaces red with blue. The other replaces blue with red. A lookup for red succeeds only in the first map, yet Lodash said the maps were equal.",
    cause:
      "Lodash compares maps as lists of key and value pairs. It ignored the order of the pairs and then ignored the order inside each pair. The patch limits the unordered comparison to the list of entries. It also preserves the order of arrays inside sets.",
    action: "compare(true, false)",
    observation: "isEqualMap",
    actual: true,
    expected: false,
    invariant: "respectsKeys",
    property:
      "Node swaps a key with its value and changes the insertion order of two entries. The model checks that only the swap changes the result.",
    trace: String.raw`State 1: <Initial predicate>
/\ isEqualMap = TRUE
/\ swapped = FALSE

State 2: <compare(TRUE,FALSE)>
/\ isEqualMap = TRUE
/\ swapped = TRUE`,
    states: 2,
    record: `import isEqual from "./package/isEqual.js";

const original = new Map([["red", "blue"], ["gold", "green"]]);
const results = [false, true].map((swap) => {
  const pair = swap ? ["blue", "red"] : ["red", "blue"];
  const entries = [pair, ["gold", "green"]];
  return [isEqual(original, new Map(entries)), isEqual(original, new Map(entries.reverse()))];
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let isEqualMap = true;
let swapped = false;

export const compare = (swap: boolean, reverse: boolean) => {
  swapped = swap;
  isEqualMap = outputs[swap ? 1 : 0][reverse ? 1 : 0];
};

export const respectsKeys = () => isEqualMap === !swapped;`,
    patch: `diff --git a/_equalByTag.js b/_equalByTag.js
index 71919e8..d440e26 100644
--- a/_equalByTag.js
+++ b/_equalByTag.js
@@ -94,9 +94,10 @@ function equalByTag(object, other, tag, bitmask, customizer, equalFunc, stack) {
         return stacked == other;
       }
-      bitmask |= COMPARE_UNORDERED_FLAG;
-
       // Recursively compare objects (susceptible to call stack limits).
       stack.set(object, other);
-      var result = equalArrays(convert(object), convert(other), bitmask, customizer, equalFunc, stack);
+      var result = equalArrays(convert(object), convert(other),
+        bitmask | COMPARE_UNORDERED_FLAG, customizer, function(value, otherValue) {
+          return equalFunc(value, otherValue, bitmask, customizer, stack);
+        }, stack);
       stack['delete'](object);
       return result;
diff --git a/lodash.js b/lodash.js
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
  {
    name: "date-fns",
    version: "4.4.0",
    slug: "date-fns-week",
    file: "pkgs/core/src/parseISO/index.ts",
    line: 296,
    project: "date-fns",
    title: "date-fns put a nonexistent week in the next year",
    summary:
      "`parseISO` turned the Monday of week 53 in 2021 into January 3, 2022. The 2021 ISO calendar had only 52 weeks.",
    example:
      "A timesheet lists 2021-W53-1. The date-fns function `getISOWeeksInYear` counts 52 weeks for 2021. Yet `parseISO` accepted the entry and returned the first Monday of the next ISO year.",
    cause:
      "The parser allowed 53 weeks in every year. An ISO week belongs to the year that contains its Thursday. The patch checks that Thursday before accepting week 53.",
    action: "parse(2021, 1)",
    observation: "isValid",
    actual: true,
    expected: false,
    invariant: "hasWeek",
    property:
      "The model tries the first and last days of week 53 in 2020 and 2021. Both dates exist in the 2020 ISO calendar. Neither exists in 2021.",
    trace: String.raw`State 1: <Initial predicate>
/\ isValid = FALSE
/\ hasExtraWeek = FALSE

State 2: <parse(2021,1)>
/\ isValid = TRUE
/\ hasExtraWeek = FALSE`,
    states: 5,
    bundle: "browser",
    model: `import { parseISO } from "./module.js";

let isValid = false;
let hasExtraWeek = false;

export const parse = (year: 2020 | 2021, day: 1 | 7) => {
  const result = parseISO(year + "-W53-" + day);
  isValid = !Number.isNaN(result.getTime());
  hasExtraWeek = year === 2020;
};

export const hasWeek = () => isValid === hasExtraWeek;`,
    patch: `diff --git a/pkgs/core/src/parseISO/index.ts b/pkgs/core/src/parseISO/index.ts
index 6e14711..0307909 100644
--- a/pkgs/core/src/parseISO/index.ts
+++ b/pkgs/core/src/parseISO/index.ts
@@ -293,6 +293,7 @@ function validateDayOfYearDate(year: number, dayOfYear: number): boolean {
 }
\x20
-function validateWeekDate(_year: number, week: number, day: number): boolean {
-  return week >= 1 && week <= 53 && day >= 0 && day <= 6;
+function validateWeekDate(year: number, week: number, day: number): boolean {
+  if (week < 1 || week > 53 || day < 0 || day > 6) return false;
+  return week !== 53 || dayOfISOWeekYear(year, week, 3).getUTCFullYear() === year;
 }
\x20
`,
  },
  {
    name: "dayjs",
    version: "1.11.23",
    slug: "dayjs-weeks",
    file: "src/plugin/duration/index.js",
    line: 264,
    project: "Day.js",
    title: "Adding a week left the date unchanged in Day.js",
    summary:
      "Day.js counted seven days in `P1W` but skipped the week when it added the duration to a date.",
    example:
      "A reminder starts on January 1. Adding `dayjs.duration({ weeks: 1 })` should move it to January 8. It stayed on January 1. Passing seven days instead moved it to January 8.",
    cause:
      "The duration plugin stores weeks separately from days. Its date arithmetic read the days and skipped the weeks. The patch adds seven days for each explicit week. It leaves durations already expressed in days alone.",
    action: "move(false, false)",
    observation: "days",
    actual: 0,
    expected: 7,
    invariant: "movesOneWeek",
    property:
      "Node adds and subtracts a week as an object and as an ISO duration. The model checks that the date moves seven days in the requested direction.",
    trace: String.raw`State 1: <Initial predicate>
/\ days = 0
/\ expected = 0

State 2: <move(FALSE,FALSE)>
/\ days = 0
/\ expected = 7`,
    states: 3,
    bundle: "browser",
    dependencies: ["dayjs@1.11.23"],
    record: `import duration from "./module.js";
import dayjs from "dayjs";

dayjs.extend(duration);
const start = dayjs("2024-01-01");
const results = [dayjs.duration({ weeks: 1 }), dayjs.duration("P1W")].map((week) => [
  start.add(week).diff(start, "day"),
  start.subtract(week).diff(start, "day"),
]);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let days = 0;
let expected = 0;

export const move = (iso: boolean, subtract: boolean) => {
  days = outputs[iso ? 1 : 0][subtract ? 1 : 0];
  expected = subtract ? -7 : 7;
};

export const movesOneWeek = () => days === expected;`,
    patch: `diff --git a/src/plugin/duration/index.js b/src/plugin/duration/index.js
index 5aaacee..d7ef041 100644
--- a/src/plugin/duration/index.js
+++ b/src/plugin/duration/index.js
@@ -262,5 +262,5 @@ const manipulateDuration = (date, duration, k) =>
   date.add(duration.years() * k, 'y')
     .add(duration.months() * k, 'M')
-    .add(duration.days() * k, 'd')
+    .add((duration.days() + (duration.$d.weeks || 0) * 7) * k, 'd')
     .add(duration.hours() * k, 'h')
     .add(duration.minutes() * k, 'm')
`,
  },
  {
    name: "dayjs",
    version: "1.11.23",
    slug: "dayjs-seconds",
    file: "src/plugin/duration/index.js",
    line: 268,
    project: "Day.js",
    title: "Day.js added half a second twice",
    summary:
      "Adding a duration of `PT1.5S` advanced the clock by two seconds. Adding 1,500 milliseconds advanced it by the right amount.",
    example:
      'A timer uses `dayjs.duration("PT1.5S")`. The duration reports 1,500 milliseconds. Adding it to midnight moves the clock to 00:00:02.000, half a second late.',
    cause:
      "For this input, `seconds()` returns 1.5. Day.js added those seconds and then added the 500 milliseconds that `milliseconds()` extracted from the total. The patch adds only the milliseconds stored separately from the seconds.",
    action: "advance(false, false)",
    observation: "elapsed",
    actual: 1000,
    expected: 500,
    invariant: "countsFractionOnce",
    property:
      "Node adds and subtracts durations of half a second and one and a half seconds. The model checks the elapsed time in milliseconds.",
    trace: String.raw`State 1: <Initial predicate>
/\ elapsed = 0
/\ expected = 0

State 2: <advance(FALSE,FALSE)>
/\ elapsed = 1000
/\ expected = 500`,
    states: 5,
    bundle: "browser",
    dependencies: ["dayjs@1.11.23"],
    record: `import duration from "./module.js";
import dayjs from "dayjs";

dayjs.extend(duration);
const start = dayjs(0);
const results = ["PT0.5S", "PT1.5S"].map((text) => {
  const interval = dayjs.duration(text);
  return [start.add(interval).valueOf(), start.subtract(interval).valueOf()];
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let elapsed = 0;
let expected = 0;

export const advance = (longer: boolean, subtract: boolean) => {
  elapsed = outputs[longer ? 1 : 0][subtract ? 1 : 0];
  expected = (longer ? 1500 : 500) * (subtract ? -1 : 1);
};

export const countsFractionOnce = () => elapsed === expected;`,
    patch: `diff --git a/src/plugin/duration/index.js b/src/plugin/duration/index.js
index 5aaacee..322adad 100644
--- a/src/plugin/duration/index.js
+++ b/src/plugin/duration/index.js
@@ -266,5 +266,5 @@ const manipulateDuration = (date, duration, k) =>
     .add(duration.minutes() * k, 'm')
     .add(duration.seconds() * k, 's')
-    .add(duration.milliseconds() * k, 'ms')
+    .add((duration.$d.milliseconds || 0) * k, 'ms')
\x20
 export default (option, Dayjs, dayjs) => {
`,
  },
  {
    name: "dayjs",
    version: "1.11.23",
    slug: "dayjs-sign",
    file: "src/plugin/duration/index.js",
    line: 87,
    project: "Day.js",
    title: "A negative duration came back positive in Day.js",
    summary:
      "Day.js wrote a one-second lead as `-PT1S`. When it read the same text, the lead became a one-second delay.",
    example:
      "Save a reminder offset of minus 60 seconds with `toISOString()`. Day.js writes `-PT1M`. Reading the offset back gives 60 seconds, moving the reminder two minutes later.",
    cause:
      "The parser captured the leading sign but skipped it when reading the numbers. The patch applies that sign to each component before calculating the total.",
    action: "restore(false, false)",
    observation: "seconds",
    actual: 1,
    expected: -1,
    invariant: "keepsOffset",
    property:
      "Node writes and reads offsets of one second and one minute in both directions. The model checks that the number of seconds survives the round trip.",
    trace: String.raw`State 1: <Initial predicate>
/\ seconds = 0
/\ expected = 0

State 2: <restore(FALSE,FALSE)>
/\ seconds = 1
/\ expected = -1`,
    states: 5,
    bundle: "browser",
    dependencies: ["dayjs@1.11.23"],
    record: `import duration from "./module.js";
import dayjs from "dayjs";

dayjs.extend(duration);
const results = [-1, -60, 1, 60].map((value) => {
  const saved = dayjs.duration(value, "seconds").toISOString();
  return dayjs.duration(saved).asSeconds();
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let seconds = 0;
let expected = 0;

export const restore = (positive: boolean, minute: boolean) => {
  seconds = outputs[(positive ? 2 : 0) + (minute ? 1 : 0)];
  expected = (positive ? 1 : -1) * (minute ? 60 : 1);
};

export const keepsOffset = () => seconds === expected;`,
    patch: `diff --git a/src/plugin/duration/index.js b/src/plugin/duration/index.js
index 5aaacee..a55a3b2 100644
--- a/src/plugin/duration/index.js
+++ b/src/plugin/duration/index.js
@@ -85,5 +85,6 @@ class Duration {
       if (d) {
         const properties = d.slice(2)
-        const numberD = properties.map(value => (value != null ? Number(value) : 0));
+        const sign = d[1] === '-' ? -1 : 1
+        const numberD = properties.map(value => (value != null ? sign * Number(value) : 0));
         [
           this.$d.years,
`,
  },
  {
    name: "zod",
    version: "4.6.7",
    slug: "zod-order",
    file: "packages/zod/src/v4/core/schemas.ts",
    line: 3503,
    project: "Zod",
    title: "Zod reordered a map while parsing it",
    summary:
      "An async transform returned every key unchanged. Whichever key finished first appeared first in the result.",
    example:
      "A palette lists red before blue. The transform for red waits one extra turn. Zod then returns blue before red. The same timing changes the order of a set. If two keys become the same key, it can even change which value the map keeps.",
    cause:
      "Zod inserted each entry as soon as its promise resolved. The patch lets the transforms run together and applies their results in input order. It keeps the synchronous path for entries before the first promise.",
    action: "palette(false, false)",
    observation: "order",
    actual: "blue,red",
    expected: "red,blue",
    invariant: "keepsOrder",
    property:
      "Node parses a map and a set, making either red or blue finish last. The model checks that an identity transform preserves the original order.",
    trace: String.raw`State 1: <Initial predicate>
order = "red,blue"

State 2: <palette(FALSE,FALSE)>
order = "blue,red"`,
    states: 1,
    bundle: "browser",
    entry: "packages/zod/src/v4/classic/schemas.ts",
    record: `import { map, number, set, string } from "./module.js";

const results = [];
for (const slow of ["red", "blue"]) {
  const color = string().transform(async (value) => {
    if (value === slow) await Promise.resolve();
    return value;
  });
  const input = new Map([["red", 1], ["blue", 2]]);
  const colors = await map(color, number()).parseAsync(input);
  const names = await set(color).parseAsync(new Set(input.keys()));
  results.push([Array.from(colors.keys()).join(","), Array.from(names).join(",")]);
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let order = "red,blue";

export const palette = (delayBlue: boolean, useSet: boolean) => {
  order = outputs[delayBlue ? 1 : 0][useSet ? 1 : 0];
};

export const keepsOrder = () => order === "red,blue";`,
    patch: `diff --git a/packages/zod/src/v4/core/schemas.ts b/packages/zod/src/v4/core/schemas.ts
index 2991ecb..4d6e63d 100644
--- a/packages/zod/src/v4/core/schemas.ts
+++ b/packages/zod/src/v4/core/schemas.ts
@@ -3486,5 +3486,5 @@ export const $ZodMap: core.$constructor<$ZodMap> = /*@__PURE__*/ core.$construct
     }
\x20
-    const proms: Promise<any>[] = [];
+    const proms: Promise<() => void>[] = [];
     payload.value = memo ? memo.alloc(inst, payload, new Map(), ctx) : new Map();
     const abortEarly = ctx?.abortEarly;
@@ -3499,7 +3499,7 @@ export const $ZodMap: core.$constructor<$ZodMap> = /*@__PURE__*/ core.$construct
       const valueResult = def.valueType._zod.run({ value: value, issues: [] }, ctx);
\x20
-      if (keyResult instanceof Promise || valueResult instanceof Promise) {
+      if (proms.length || keyResult instanceof Promise || valueResult instanceof Promise) {
         proms.push(
-          Promise.all([keyResult, valueResult]).then(([keyResult, valueResult]) => {
+          Promise.all([keyResult, valueResult]).then(([keyResult, valueResult]) => () => {
             handleMapResult(keyResult, valueResult, payload, key, input, inst, ctx);
           })
@@ -3510,5 +3510,10 @@ export const $ZodMap: core.$constructor<$ZodMap> = /*@__PURE__*/ core.$construct
     }
\x20
-    if (proms.length) return Promise.all(proms).then(() => payload);
+    if (proms.length) {
+      return Promise.all(proms).then((writes) => {
+        for (const write of writes) write();
+        return payload;
+      });
+    }
     return payload;
   };
@@ -3598,5 +3603,5 @@ export const $ZodSet: core.$constructor<$ZodSet> = /*@__PURE__*/ core.$construct
     }
\x20
-    const proms: Promise<any>[] = [];
+    const proms: Promise<() => void>[] = [];
     payload.value = memo ? memo.alloc(inst, payload, new Set(), ctx) : new Set();
     const abortEarly = ctx?.abortEarly;
@@ -3608,10 +3613,15 @@ export const $ZodSet: core.$constructor<$ZodSet> = /*@__PURE__*/ core.$construct
       }
       const result = def.valueType._zod.run({ value: item, issues: [] }, ctx);
-      if (result instanceof Promise) {
-        proms.push(result.then((result) => handleSetResult(result, payload)));
+      if (proms.length || result instanceof Promise) {
+        proms.push(Promise.resolve(result).then((item) => () => handleSetResult(item, payload)));
       } else handleSetResult(result, payload);
     }
\x20
-    if (proms.length) return Promise.all(proms).then(() => payload);
+    if (proms.length) {
+      return Promise.all(proms).then((writes) => {
+        for (const write of writes) write();
+        return payload;
+      });
+    }
     return payload;
   };
`,
  },
  {
    name: "semver",
    version: "7.8.6",
    slug: "semver-minimum",
    file: "ranges/min-version.js",
    line: 52,
    project: "semver",
    title: "semver missed the only version in a range",
    summary:
      "`2.0.0` matched the range `>1.0.0 <1.0.1 || 2.0.0`, yet `minVersion` returned `null`.",
    example:
      "The first alternative leaves no room for a stable release. The second allows 2.0.0. You can check that version with `satisfies` and get `true`. Asking for the minimum of the same range gives no version at all.",
    cause:
      "semver chose the lowest candidate before checking whether the range allowed it. It picked 1.0.1, rejected it and stopped. The patch checks candidates before letting them replace the current minimum.",
    action: "choose(false, false)",
    observation: "minimum",
    actual: "none",
    expected: "2.0.0",
    invariant: "findsRelease",
    property:
      "The model puts an empty interval before or after a single release. Whichever order it uses, that release must be the minimum.",
    trace: String.raw`State 1: <Initial predicate>
/\ minimum = ""
/\ expected = ""

State 2: <choose(FALSE,FALSE)>
/\ minimum = "none"
/\ expected = "2.0.0"`,
    states: 9,
    model: `import minVersion from "./package/ranges/min-version.js";

let minimum = "";
let expected = "";

export const choose = (reverse: boolean, newer: boolean) => {
  expected = newer ? "3.0.0" : "2.0.0";
  const empty = ">1.0.0 <1.0.1";
  const range = reverse ? expected + " || " + empty : empty + " || " + expected;
  minimum = minVersion(range)?.version ?? "none";
};

export const findsRelease = () => minimum === expected;`,
    patch: `diff --git a/ranges/min-version.js b/ranges/min-version.js
index 09a65aa..95c30b2 100644
--- a/ranges/min-version.js
+++ b/ranges/min-version.js
@@ -50,14 +50,10 @@ const minVersion = (range, loose) => {
       }
     })
-    if (setMin && (!minver || gt(minver, setMin))) {
+    if (setMin && (!minver || gt(minver, setMin)) && range.test(setMin)) {
       minver = setMin
     }
   }
\x20
-  if (minver && range.test(minver)) {
-    return minver
-  }
-
-  return null
+  return minver
 }
 module.exports = minVersion
`,
  },
  {
    name: "@date-fns/tz",
    version: "1.5.0",
    slug: "date-fns-tz-scan",
    file: "pkgs/tz/src/tzScan/index.ts",
    line: 49,
    project: "@date-fns/tz",
    title: "A one-day scan found a clock change nine days after it started",
    summary:
      "A search from March 1 to March 2 in New York returned the March 10 daylight saving change.",
    example:
      "A calendar asks `tzScan` for clock changes between March 1 and March 2, 2024. New York stayed on the same offset throughout that interval. The result included a change at 07:00 UTC on March 10.",
    cause:
      "The scan jumped a month and searched that whole month, even when the interval ended sooner. Each hourly step also kept the starting minute. The patch limits every step to the requested end and narrows each change to the first millisecond with the new offset.",
    action: "scan(2)",
    observation: "count",
    actual: 1,
    expected: 0,
    invariant: "staysInside",
    property:
      "Node scans four intervals starting on March 1. The model checks that the scan reports the March 10 change exactly once when the end date includes it and never when the interval ends earlier.",
    trace: String.raw`State 1: <Initial predicate>
/\ count = 0
/\ expected = 0

State 2: <scan(2)>
/\ count = 1
/\ expected = 0`,
    states: 2,
    bundle: "browser",
    record: `import { tzScan } from "./module.js";

const start = new Date("2024-03-01T00:00:00Z");
const results = [2, 9, 11, 20].map((day) => {
  const end = new Date(Date.UTC(2024, 2, day));
  return tzScan("America/New_York", { start, end }).length;
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let count = 0;
let expected = 0;

export const scan = (day: 2 | 9 | 11 | 20) => {
  count = outputs[[2, 9, 11, 20].indexOf(day)];
  expected = day > 10 ? 1 : 0;
};

export const staysInside = () => count === expected;`,
    patch: `diff --git a/pkgs/tz/src/tzScan/index.ts b/pkgs/tz/src/tzScan/index.ts
index 9407dd8..e7ae411 100644
--- a/pkgs/tz/src/tzScan/index.ts
+++ b/pkgs/tz/src/tzScan/index.ts
@@ -37,61 +37,27 @@ export function tzScan(
   const changes: TZChange[] = [];
\x20
-  const monthDate = new Date(interval.start);
-  monthDate.setUTCSeconds(0, 0);
-
-  const endDate = new Date(interval.end);
-  endDate.setUTCSeconds(0, 0);
-
-  const endMonthTime = +endDate;
-  let lastOffset = tzOffset(timeZone, monthDate);
-  while (+monthDate < endMonthTime) {
-    // Month forward
-    monthDate.setUTCMonth(monthDate.getUTCMonth() + 1);
-
-    // Find the month where the offset changes
-    const offset = tzOffset(timeZone, monthDate);
-    if (offset != lastOffset) {
-      // Rewind a month back to find the day where the offset changes
-      const dayDate = new Date(monthDate);
-      dayDate.setUTCMonth(dayDate.getUTCMonth() - 1);
-
-      const endDayTime = +monthDate;
-      lastOffset = tzOffset(timeZone, dayDate);
-      while (+dayDate < endDayTime) {
-        // Day forward
-        dayDate.setUTCDate(dayDate.getUTCDate() + 1);
-
-        // Find the day where the offset changes
-        const offset = tzOffset(timeZone, dayDate);
-        if (offset != lastOffset) {
-          // Rewind a day back to find the time where the offset changes
-          const hourDate = new Date(dayDate);
-          hourDate.setUTCDate(hourDate.getUTCDate() - 1);
-
-          const endHourTime = +dayDate;
-          lastOffset = tzOffset(timeZone, hourDate);
-          while (+hourDate < endHourTime) {
-            // Hour forward
-            hourDate.setUTCHours(hourDate.getUTCHours() + 1);
-
-            // Find the hour where the offset changes
-            const hourOffset = tzOffset(timeZone, hourDate);
-            if (hourOffset !== lastOffset) {
-              changes.push({
-                date: new Date(hourDate),
-                change: hourOffset - lastOffset,
-                offset: hourOffset,
-              });
-            }
-
-            lastOffset = hourOffset;
-          }
+  const end = interval.end.getTime();
+  let cursor = interval.start.getTime();
+  let lastOffset = tzOffset(timeZone, interval.start);
+  while (cursor < end) {
+    let next = Math.min(cursor + 7 * 86400000, end);
+    const offset = tzOffset(timeZone, new Date(next));
+    if (!Object.is(offset, lastOffset)) {
+      while (next - cursor > 1) {
+        const middle = cursor + Math.floor((next - cursor) / 2);
+        if (tzOffset(timeZone, new Date(middle)) === lastOffset) {
+          cursor = middle;
+        } else {
+          next = middle;
         }
-
-        lastOffset = offset;
       }
+      changes.push({
+        date: new Date(next),
+        change: offset - lastOffset,
+        offset,
+      });
+      lastOffset = offset;
     }
-
-    lastOffset = offset;
+    cursor = next;
   }
\x20
`,
  },
  {
    name: "date-fns-tz",
    version: "3.2.0",
    file: "src/_lib/tzParseTimezone/index.ts",
    line: 62,
    project: "date-fns-tz",
    title: "A timestamp of zero picked today's time zone offset",
    summary:
      "For Kathmandu, `getTimezoneOffset` returned 345 minutes for `0` and 330 minutes for `new Date(0)`.",
    example:
      "Both inputs refer to the start of 1970. Kathmandu used an offset of five hours and 30 minutes then. Passing the timestamp as a number added 15 minutes to the result. The two forms agreed one millisecond later.",
    cause:
      "The offset calculation used `date || Date.now()`. JavaScript treats the number zero as false, so the library used the current time. The patch uses `??` to preserve zero and still supplies the current time when the caller omits the date.",
    action: "offset(false, 0)",
    observation: "minutes",
    actual: 345,
    expected: 330,
    invariant: "agreesWithDate",
    property:
      "Node reads the offsets in Kathmandu and Singapore at timestamps zero and one. The model checks that each number gives the same offset as its Date object.",
    trace: String.raw`State 1: <Initial predicate>
/\ minutes = 0
/\ expected = 0

State 2: <offset(FALSE,0)>
/\ minutes = 345
/\ expected = 330`,
    states: 3,
    bundle: "browser",
    entry: "src/getTimezoneOffset/index.ts",
    record: `import { getTimezoneOffset } from "./module.js";

const results = ["Asia/Kathmandu", "Asia/Singapore"].map((zone) =>
  [0, 1].map((time) => [
    getTimezoneOffset(zone, time) / 60000,
    getTimezoneOffset(zone, new Date(time)) / 60000,
  ]),
);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let minutes = 0;
let expected = 0;

export const offset = (singapore: boolean, time: 0 | 1) => {
  const readings = outputs[singapore ? 1 : 0][time];
  minutes = readings[0];
  expected = readings[1];
};

export const agreesWithDate = () => minutes === expected;`,
    patch: `diff --git a/src/_lib/tzParseTimezone/index.ts b/src/_lib/tzParseTimezone/index.ts
index 82dde68..adb0711 100644
--- a/src/_lib/tzParseTimezone/index.ts
+++ b/src/_lib/tzParseTimezone/index.ts
@@ -60,5 +60,5 @@ export function tzParseTimezone(
   // IANA time zone
   if (isValidTimezoneIANAString(timezoneString)) {
-    date = new Date(date || Date.now())
+    date = new Date(date ?? Date.now())
     const utcDate = isUtcDate ? date : toUtcDate(date)
\x20
`,
  },
  {
    name: "moment",
    version: "2.31.0",
    file: "src/lib/duration/iso-string.js",
    line: 33,
    project: "Moment.js",
    title: "Moment.js saved a calendar adjustment as zero days",
    summary:
      "Adding one month and subtracting 30 days moved January 1 to January 2. Saving and loading that duration erased the change.",
    example:
      "Start on January 1, 2024. One month later is February 1. Subtract 30 days and you land on January 2. Moment serialized `{ months: 1, days: -30 }` as `P0D`, so applying the saved duration left the date at January 1.",
    cause:
      "Moment estimates a month as 30 days when it converts this duration to seconds. It took a total of zero to mean every component was zero. The patch uses the first nonzero component to pick a sign when the estimate cancels out. Moment can then write both parts as `P1M-30D`.",
    action: "apply(false, false)",
    observation: "restored",
    actual: "2024-01-01",
    expected: "2024-01-02",
    invariant: "keepsDate",
    property:
      "Node adds the original and saved durations to the first day of January and February. The model checks that saving and loading a duration preserves the resulting date.",
    trace: String.raw`State 1: <Initial predicate>
/\ original = ""
/\ restored = ""

State 2: <apply(FALSE,FALSE)>
/\ original = "2024-01-02"
/\ restored = "2024-01-01"`,
    states: 4,
    bundle: "browser",
    entry: "src/moment.js",
    record: `import moment from "./module.js";

const results = [0, 1].map((month) =>
  [1, -1].map((sign) => {
    const delta = moment.duration({ months: sign, days: -30 * sign });
    const saved = moment.duration(delta.toISOString());
    const start = moment.utc([2024, month, 1]);
    return [start.clone().add(delta), start.clone().add(saved)].map((date) =>
      date.format("YYYY-MM-DD"),
    );
  }),
);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let original = "";
let restored = "";

export const apply = (february: boolean, reverse: boolean) => {
  const dates = outputs[february ? 1 : 0][reverse ? 1 : 0];
  original = dates[0];
  restored = dates[1];
};

export const keepsDate = () => original === restored;`,
    patch: `diff --git a/src/lib/duration/iso-string.js b/src/lib/duration/iso-string.js
index 5fd2166..2e2cf05 100644
--- a/src/lib/duration/iso-string.js
+++ b/src/lib/duration/iso-string.js
@@ -25,5 +25,5 @@ export function toISOString() {
         years,
         s,
-        total = this.asSeconds(),
+        total = this.asSeconds() || this._months || this._days || this._milliseconds,
         totalSign,
         ymSign,
`,
  },
  {
    name: "@tanstack/query-core",
    version: "5.108.7",
    slug: "tanstack-query-dates",
    file: "packages/query-core/src/utils.ts",
    line: 368,
    project: "TanStack Query",
    title: "A January filter also matched February in TanStack Query",
    summary:
      "Two calendar entries used different dates in their query keys. Filtering by one date returned both entries.",
    example:
      'A calendar stores January 1 and February 1 under separate keys of the form `["calendar", date]`. Passing the January key to `getQueriesData` returns both records. Exact matching returns only January.',
    cause:
      "The partial matcher compared objects by their enumerable keys. Dates store their timestamps internally, so it had no keys to check. The patch compares timestamps when either part of a query key is a Date.",
    action: "filter(false, false)",
    observation: "matches",
    actual: true,
    expected: false,
    invariant: "matchesDay",
    property:
      "The model compares calendar keys with dates at the top level or under a day field. Two Date objects for the same day at midnight must match. Dates a month apart must differ.",
    trace: String.raw`State 1: <Initial predicate>
/\ matches = FALSE
/\ sameDate = FALSE

State 2: <filter(FALSE,FALSE)>
/\ matches = TRUE
/\ sameDate = FALSE`,
    states: 2,
    bundle: "browser",
    model: `import { partialMatchKey } from "./module.js";

let matches = false;
let sameDate = false;

export const filter = (same: boolean, nested: boolean) => {
  const january = new Date("2025-01-01");
  const other = new Date(same ? "2025-01-01" : "2025-02-01");
  const key = ["calendar", nested ? { day: other } : other];
  const query = ["calendar", nested ? { day: january } : january];
  matches = partialMatchKey(key, query);
  sameDate = same;
};

export const matchesDay = () => matches === sameDate;`,
    patch: `diff --git a/packages/query-core/src/utils.ts b/packages/query-core/src/utils.ts
index 08da5a1..cf16d99 100644
--- a/packages/query-core/src/utils.ts
+++ b/packages/query-core/src/utils.ts
@@ -352,4 +352,8 @@ export function partialMatchKey(a: any, b: any): boolean {
\x20
   if (a && b && typeof a === 'object' && typeof b === 'object') {
+    if (a instanceof Date || b instanceof Date) {
+      return a instanceof Date && b instanceof Date && a.getTime() === b.getTime()
+    }
+
     if (Array.isArray(a) !== Array.isArray(b)) {
       return false
`,
  },
  {
    name: "luxon",
    version: "3.7.2",
    slug: "luxon-overlap",
    file: "src/interval.js",
    line: 393,
    project: "Luxon",
    title: "Luxon reported a conflict with a zero-minute meeting",
    summary:
      "A meeting that starts and ends at 09:30 overlapped a 09:00 to 10:00 booking, even though the two intervals shared no time.",
    example:
      "Schedule a one-hour meeting at 09:00. Add a calendar marker at 09:30 with the same start and end time. Luxon says the marker is empty and the intersection is `null`. Yet `overlaps` returns `true` in both directions.",
    cause:
      "Luxon checked whether each interval started before the other ended. A marker inside the meeting passes both checks. The patch requires both intervals to have length. When merging sorted intervals, it still absorbs markers inside a longer interval.",
    action: "check(0, false)",
    observation: "overlaps",
    actual: true,
    expected: false,
    invariant: "sharesTime",
    property:
      "Node compares the meeting with a marker and a one-minute booking, in both orders. The model checks that only the one-minute booking overlaps.",
    trace: String.raw`State 1: <Initial predicate>
/\ overlaps = FALSE
/\ hasLength = FALSE

State 2: <check(0,FALSE)>
/\ overlaps = TRUE
/\ hasLength = FALSE`,
    states: 2,
    bundle: "browser",
    entry: "src/luxon.js",
    record: `import { DateTime, Interval } from "./module.js";

const start = DateTime.utc(2024, 1, 1, 9);
const meeting = Interval.after(start, { hours: 1 });
const results = [0, 1].map((minutes) => {
  const entry = Interval.after(start.plus({ minutes: 30 }), { minutes });
  return [meeting.overlaps(entry), entry.overlaps(meeting)];
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let overlaps = false;
let hasLength = false;

export const check = (minutes: 0 | 1, reverse: boolean) => {
  overlaps = outputs[minutes][reverse ? 1 : 0];
  hasLength = minutes > 0;
};

export const sharesTime = () => overlaps === hasLength;`,
    patch: `diff --git a/src/interval.js b/src/interval.js
index 48f9ba4..fb1e2d1 100644
--- a/src/interval.js
+++ b/src/interval.js
@@ -391,5 +391,5 @@ export default class Interval {
    */
   overlaps(other) {
-    return this.e > other.s && this.s < other.e;
+    return this.s < this.e && other.s < other.e && this.e > other.s && this.s < other.e;
   }
\x20
@@ -485,5 +485,5 @@ export default class Interval {
           if (!current) {
             return [sofar, item];
-          } else if (current.overlaps(item) || current.abutsStart(item)) {
+          } else if (current.e >= item.s) {
             return [sofar, current.union(item)];
           } else {
`,
  },
  {
    name: "papaparse",
    version: "5.7.1",
    file: "papaparse.js",
    line: 377,
    project: "Papa Parse",
    title: "Papa Parse split one appointment into four fields",
    summary:
      "A row had two fields, a date and a label. With a colon between fields, reading the exported row back produced four.",
    example:
      "A calendar exports a noon appointment and the label `lunch`. The timestamp contains two colons. With `delimiter` set to a colon, Papa Parse read each of them as a field separator. Even `quotes: true` left the timestamp unquoted.",
    cause:
      "The exporter returned a Date's ISO text before it reached the quoting rules. The patch converts the date to text, then applies the same rules as for any other field.",
    action: "write(false, false)",
    observation: "columns",
    actual: 4,
    expected: 2,
    invariant: "keepsColumns",
    property:
      "Node writes and reads a two-field row using commas and colons, with and without forced quotes. The model checks that each row still contains two fields.",
    trace: String.raw`State 1: <Initial predicate>
columns = 2

State 2: <write(FALSE,FALSE)>
columns = 4`,
    states: 1,
    record: `import Papa from "./package/papaparse.js";

const row = [new Date("2025-01-02T12:00:00Z"), "lunch"];
const results = [":", ","].map((delimiter) =>
  [false, true].map((quotes) => {
    const text = Papa.unparse([row], { delimiter, quotes });
    return Papa.parse(text, { delimiter }).data[0].length;
  }),
);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let columns = 2;

export const write = (comma: boolean, quotes: boolean) => {
  columns = outputs[comma ? 1 : 0][quotes ? 1 : 0];
};

export const keepsColumns = () => columns === 2;`,
    patch: `diff --git a/papaparse.js b/papaparse.js
index b7c3523..d813337 100755
--- a/papaparse.js
+++ b/papaparse.js
@@ -375,5 +375,5 @@ License: MIT
 \t\t\t\tif (isNaN(str.getTime()))
 \t\t\t\t\treturn '';
-\t\t\t\treturn str.toISOString();
+\t\t\t\tstr = str.toISOString();
 \t\t\t}
\x20
`,
  },
  {
    name: "@internationalized/date",
    version: "3.12.4",
    slug: "internationalized-date",
    file: "packages/@internationalized/date/src/string.ts",
    line: 191,
    project: "@internationalized/date",
    title: "A Newfoundland timestamp arrived an hour early",
    summary:
      "`parseAbsolute` converted noon at UTC−03:30 to 14:30 UTC. The correct time was 15:30 UTC.",
    example:
      "A calendar receives `2024-01-01T12:00:00-03:30` from St. John's. The clock is three and a half hours behind UTC. The parser added only two and a half hours.",
    cause:
      "The parser applied the minus sign to the hours and added positive minutes. A second parser took the sign from the numeric hour, which lost the sign at zero hours. The patch reads the sign from the text and applies it to the whole offset in both parsers.",
    action: "convert(false, false)",
    observation: "minutes",
    actual: 870,
    expected: 930,
    invariant: "appliesWholeOffset",
    property:
      "Node converts noon to UTC using four positive and negative offsets. The model checks the result against the number of minutes east or west of UTC.",
    trace: String.raw`State 1: <Initial predicate>
/\ minutes = 0
/\ expected = 0

State 2: <convert(FALSE,FALSE)>
/\ minutes = 870
/\ expected = 930`,
    states: 5,
    bundle: "browser",
    record: `import { parseAbsolute } from "./module.js";

const results = ["-03:30", "-00:30", "+03:30", "+00:30"].map((offset) => {
  const utc = parseAbsolute("2024-01-01T12:00:00" + offset, "UTC");
  return utc.hour * 60 + utc.minute;
});
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let minutes = 0;
let expected = 0;

export const convert = (east: boolean, zeroHour: boolean) => {
  minutes = outputs[(east ? 2 : 0) + (zeroHour ? 1 : 0)];
  const offset = zeroHour ? 30 : 210;
  expected = 12 * 60 + (east ? -offset : offset);
};

export const appliesWholeOffset = () => minutes === expected;`,
    patch: `diff --git a/packages/@internationalized/date/src/string.ts b/packages/@internationalized/date/src/string.ts
index c742445..9607f55 100644
--- a/packages/@internationalized/date/src/string.ts
+++ b/packages/@internationalized/date/src/string.ts
@@ -136,10 +136,5 @@ export function parseZonedDateTime(value: string, disambiguation?: Disambiguatio
   let ms: number;
   if (m[8]) {
-    let hourOffset = parseNumber(m[8], -23, 23);
-    date.offset =
-      Math.sign(hourOffset) *
-      (Math.abs(hourOffset) * 60 * 60 * 1000 +
-        parseNumber(m[9] ?? '0', 0, 59) * 60 * 1000 +
-        parseNumber(m[10] ?? '0', 0, 59) * 1000);
+    date.offset = parseOffset(m[8], m[9], m[10]);
     ms = epochFromDate(date as ZonedDateTime) - date.offset;
\x20
@@ -188,6 +183,5 @@ export function parseAbsolute(value: string, timeZone: string): ZonedDateTime {
\x20
   if (m[8]) {
-    date.offset =
-      parseNumber(m[8], -23, 23) * 60 * 60 * 1000 + parseNumber(m[9] ?? '0', 0, 59) * 60 * 1000;
+    date.offset = parseOffset(m[8], m[9]);
   }
\x20
@@ -203,4 +197,13 @@ export function parseAbsoluteToLocal(value: string): ZonedDateTime {
 }
\x20
+function parseOffset(hours: string, minutes = '0', seconds = '0'): number {
+  const sign = hours[0] === '-' ? -1 : 1;
+  return sign * (
+    parseNumber(hours.slice(1), 0, 23) * 3600000 +
+    parseNumber(minutes, 0, 59) * 60000 +
+    parseNumber(seconds, 0, 59) * 1000
+  );
+}
+
 function parseNumber(value: string, min: number, max: number) {
   let val = Number(value);
`,
  },
  {
    name: "@internationalized/date",
    version: "3.12.4",
    slug: "adobe-era",
    file: "packages/@internationalized/date/src/string.ts",
    line: 67,
    project: "@internationalized/date",
    title: "Saving a date moved it from 1 BC to AD 1",
    summary: "A calendar wrote 1 BC as year `0000`. Reading the same date back changed its era.",
    example:
      "A museum catalog stores December 31, 1 BC as `0000-12-31`. The catalog reads it with `parseDate` and gets `0001-12-31`, a year later.",
    cause:
      "The parser passed the ISO year straight to the calendar. The calendar assumed AD and raised zero to one. The patch uses the calendar's existing conversion from ISO years to an era and a year within that era.",
    action: "roundTrip(false, false)",
    observation: "restored",
    actual: "0001-01-01",
    expected: "0000-01-01",
    invariant: "keepsEra",
    property:
      "Node writes and reads January 1 and December 31 in both 1 BC and AD 1. The model checks that the text survives the round trip.",
    trace: String.raw`State 1: <Initial predicate>
/\ original = ""
/\ restored = ""

State 2: <roundTrip(FALSE,FALSE)>
/\ original = "0000-01-01"
/\ restored = "0001-01-01"`,
    states: 5,
    bundle: "browser",
    entry: "packages/@internationalized/date/src/index.ts",
    record: `import { CalendarDate, parseDate } from "./module.js";

const results = [];
for (const era of ["BC", "AD"]) {
  for (const [month, day] of [[1, 1], [12, 31]]) {
    const original = new CalendarDate(era, 1, month, day).toString();
    results.push(parseDate(original).toString());
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let original = "";
let restored = "";

export const roundTrip = (after: boolean, december: boolean) => {
  original = (after ? "0001" : "0000") + (december ? "-12-31" : "-01-01");
  restored = outputs[(after ? 2 : 0) + (december ? 1 : 0)];
};

export const keepsEra = () => restored === original;`,
    patch: `diff --git a/packages/@internationalized/date/src/string.ts b/packages/@internationalized/date/src/string.ts
index c742445..24eb662 100644
--- a/packages/@internationalized/date/src/string.ts
+++ b/packages/@internationalized/date/src/string.ts
@@ -23,5 +23,5 @@ import {
 } from './conversion';
 import {getLocalTimeZone} from './queries';
-import {GregorianCalendar} from './calendars/GregorianCalendar';
+import {fromExtendedYear, GregorianCalendar} from './calendars/GregorianCalendar';
 import {Mutable} from './utils';
\x20
@@ -64,6 +64,8 @@ export function parseDate(value: string): CalendarDate {
   }
\x20
+  let [era, year] = fromExtendedYear(parseNumber(m[1], -9998, 9999));
   let date: Mutable<CalendarDate> = new CalendarDate(
-    parseNumber(m[1], 0, 9999),
+    era,
+    year,
     parseNumber(m[2], 1, 12),
     1
`,
  },
  {
    name: "d3-dsv",
    version: "3.0.2",
    file: "src/dsv.js",
    line: 150,
    project: "d3-dsv",
    title: "D3 turned a two-column schedule into three columns",
    summary:
      "A schedule used colons between fields. D3 left the colon in `15:30` unquoted, so the time occupied two columns.",
    example:
      "The schedule has a date and an event name. D3 writes `2024-01-01T15:30Z:Tea`. Reading the row back puts `30Z` in the event column and moves Tea to a third column.",
    cause:
      "D3 returned the formatted date before checking for a separator. It also treated some separators, such as a closing bracket, as part of a regular expression. The patch formats each cell first and looks for the literal separator in the result.",
    action: "readRow(false, false)",
    observation: "columns",
    actual: 3,
    expected: 2,
    invariant: "keepsTwoColumns",
    property:
      "Node writes a date or text followed by an event name. The model checks the number of columns after D3 reads each row back with the same separator.",
    trace: String.raw`State 1: <Initial predicate>
columns = 2

State 2: <readRow(FALSE,FALSE)>
columns = 3`,
    states: 1,
    bundle: "browser",
    entry: "src/index.js",
    record: `import { dsvFormat } from "./module.js";

const results = [];
for (const separator of [":", "]"]) {
  const format = dsvFormat(separator);
  for (const value of [new Date("2024-01-01T15:30Z"), "[pm]"]) {
    const text = format.formatRow([value, "Tea"]);
    results.push(format.parseRows(text)[0].length);
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let columns = 2;

export const readRow = (bracket: boolean, text: boolean) => {
  columns = outputs[(bracket ? 2 : 0) + (text ? 1 : 0)];
};

export const keepsTwoColumns = () => columns === 2;`,
    patch: `diff --git a/src/dsv.js b/src/dsv.js
index 17838fb..dbafb9d 100644
--- a/src/dsv.js
+++ b/src/dsv.js
@@ -59,5 +59,5 @@ function formatDate(date) {
\x20
 export default function(delimiter) {
-  var reFormat = new RegExp("[\\"" + delimiter + "\\n\\r]"),
+  var reFormat = /["\\n\\r]/,
       DELIMITER = delimiter.charCodeAt(0);
\x20
@@ -147,7 +147,7 @@ export default function(delimiter) {
\x20
   function formatValue(value) {
-    return value == null ? ""
-        : value instanceof Date ? formatDate(value)
-        : reFormat.test(value += "") ? "\\"" + value.replace(/"/g, "\\"\\"") + "\\""
+    if (value == null) return "";
+    value = value instanceof Date ? formatDate(value) : value + "";
+    return reFormat.test(value) || value.indexOf(delimiter) >= 0 ? "\\"" + value.replace(/"/g, "\\"\\"") + "\\""
         : value;
   }
`,
  },
  {
    name: "effect",
    version: "4.2.1",
    slug: "effect-split",
    file: "packages/effect/src/Array.ts",
    line: 2852,
    project: "Effect",
    title: "Effect left one of three workers idle",
    summary: "`Array.split([1, 2, 3, 4], 3)` returned two pairs. A third worker got no work.",
    example:
      "A queue has jobs 1 through 4 and three workers. Effect documents `Array.split` for distributing work across a fixed number of groups. It gave two jobs each to the first two workers. A split of two, one and one would use all three.",
    cause:
      "Effect rounded four divided by three up to two. It used that size for every group and ran out of jobs after two groups. The patch recalculates each group's size from the jobs and groups left.",
    action: "assign(4, 3)",
    observation: "groups",
    actual: 2,
    expected: 3,
    invariant: "usesEachWorker",
    property:
      "The model splits four or five jobs among three or four workers. There are enough jobs to give every worker a group.",
    trace: String.raw`State 1: <Initial predicate>
/\ groups = 0
/\ workers = 0

State 2: <assign(4,3)>
/\ groups = 2
/\ workers = 3`,
    states: 3,
    bundle: "browser",
    model: `import { split } from "./module.js";

let groups = 0;
let workers = 0;

export const assign = (jobs: 4 | 5, count: 3 | 4) => {
  const queue = [1, 2, 3, 4, 5].slice(0, jobs);
  groups = split(queue, count).length;
  workers = count;
};

export const usesEachWorker = () => groups === workers;`,
    patch: `diff --git a/packages/effect/src/Array.ts b/packages/effect/src/Array.ts
index c9427f9..d7fbbdc 100644
--- a/packages/effect/src/Array.ts
+++ b/packages/effect/src/Array.ts
@@ -2850,5 +2850,12 @@ export const split: {
 } = dual(2, <A>(self: Iterable<A>, n: number) => {
   const input = fromIterable(self)
-  return chunksOf(input, Math.ceil(input.length / Count.normalizeNonEmpty(n)))
+  const groups: Array<Array<A>> = []
+  let start = 0
+  for (let left = Math.min(input.length, Count.normalizeNonEmpty(n)); left > 0; left--) {
+    const end = start + Math.ceil((input.length - start) / left)
+    groups.push(input.slice(start, end))
+    start = end
+  }
+  return groups
 })
\x20
`,
  },
  {
    name: "@tanstack/table-core",
    version: "9.3.1",
    slug: "tanstack-table-median",
    file: "packages/table-core/src/features/row-aggregation/aggregationFns.ts",
    line: 299,
    project: "TanStack Table",
    title: "A table showed a median above every row",
    summary:
      "The two middle values were `9e307` and `1.1e308`. TanStack Table showed `Infinity` in the summary row.",
    example:
      "Sort four readings, `8e307`, `9e307`, `1.1e308` and `1.2e308`. The middle two sit on either side of `1e308`. The median should be that midpoint. Instead, it exceeds the largest reading.",
    cause:
      "The two middle values fit into JavaScript numbers. Their sum does not. The patch keeps the original calculation when the sum fits and halves each value first when the sum overflows.",
    action: "summarize(false, false)",
    observation: "median",
    actual: "Infinity",
    expected: "1e+308",
    invariant: "keepsMidpoint",
    property:
      "Node asks for the median of the middle pair alone and then with the outer readings. The model checks the midpoint for both sets and their negatives.",
    trace: String.raw`State 1: <Initial predicate>
/\ median = ""
/\ expected = ""

State 2: <summarize(FALSE,FALSE)>
/\ median = "Infinity"
/\ expected = "1e+308"`,
    states: 3,
    bundle: "browser",
    record: `import { aggregationFn_median } from "./module.js";

const results = [];
for (const sign of [1, -1]) {
  for (const readings of [[8e307, 9e307, 1.1e308, 1.2e308], [9e307, 1.1e308]]) {
    const median = aggregationFn_median.aggregate({
      rows: readings.map((value) => ({ value: sign * value })),
      getValue: (row) => row.value,
    });
    results.push(String(median));
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let median = "";
let expected = "";

export const summarize = (negative: boolean, pair: boolean) => {
  median = outputs[(negative ? 2 : 0) + (pair ? 1 : 0)];
  expected = negative ? "-1e+308" : "1e+308";
};

export const keepsMidpoint = () => median === expected;`,
    patch: `diff --git a/packages/table-core/src/features/row-aggregation/aggregationFns.ts b/packages/table-core/src/features/row-aggregation/aggregationFns.ts
index 2e0d682..904cba9 100755
--- a/packages/table-core/src/features/row-aggregation/aggregationFns.ts
+++ b/packages/table-core/src/features/row-aggregation/aggregationFns.ts
@@ -295,7 +295,9 @@ export const aggregationFn_median = /* @__PURE__ */ constructAggregationFn<
     values.sort((a, b) => a - b)
     const mid = Math.floor(values.length / 2)
-    return values.length % 2
-      ? values[mid]
-      : (values[mid - 1]! + values[mid]!) / 2
+    if (values.length % 2) return values[mid]
+    const lower = values[mid - 1]!
+    const upper = values[mid]!
+    const sum = lower + upper
+    return Number.isFinite(sum) ? sum / 2 : lower / 2 + upper / 2
   },
 })
`,
  },
  {
    name: "polished",
    version: "4.3.1",
    file: "src/color/parseToRgb.js",
    line: 84,
    project: "polished",
    title: "A faint shadow turned solid black",
    summary:
      "`parseToRgb` read the alpha in `rgb(0 0 0 / 1%)` as `1`. The shadow should have had an alpha of `0.01`.",
    example:
      "A designer writes a faint shadow with one percent opacity. A browser renders it almost transparent. Passing the color through `parseToRgb` and back to CSS makes it fully opaque. Writing `0.01` in place of `1%` keeps the shadow faint.",
    cause:
      "The parser discarded the percent sign and assumed only numbers above one meant a percentage. The patch checks for the percent sign in both RGB and HSL colors. It keeps the existing treatment of bare values above one.",
    action: "read(false, false)",
    observation: "opacity",
    actual: 1,
    expected: 0.01,
    invariant: "respectsPercent",
    property:
      "Node parses RGB and HSL with one percent and half a percent opacity. The model checks that both forms give the specified fraction of full opacity.",
    trace: String.raw`State 1: <Initial predicate>
/\ opacity = 0
/\ expected = 0

State 2: <read(FALSE,FALSE)>
/\ opacity = 1
/\ expected = "0.01"`,
    states: 3,
    dependencies: [
      "@babel/cli@7.29.17",
      "@babel/core@7.29.19",
      "@babel/preset-env@7.29.17",
      "@babel/preset-flow@7.29.17",
      "babel-plugin-add-module-exports@1.0.4",
      "babel-plugin-preval@5.1.0",
    ],
    record: `import parseToRgb from "./package/lib/color/parseToRgb.js";

const results = [];
for (const color of ["rgb(0 0 0", "hsl(0 0% 0%"]) {
  for (const percent of [1, 0.5]) {
    results.push(parseToRgb(color + " / " + percent + "%)").alpha);
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let opacity = 0;
let expected = 0;

export const read = (hsl: boolean, half: boolean) => {
  opacity = outputs[(hsl ? 2 : 0) + (half ? 1 : 0)];
  expected = half ? 0.005 : 0.01;
};

export const respectsPercent = () => opacity === expected;`,
    patch: `diff --git a/src/color/parseToRgb.js b/src/color/parseToRgb.js
index a7c91fa..15f4b2d 100644
--- a/src/color/parseToRgb.js
+++ b/src/color/parseToRgb.js
@@ -15,4 +15,9 @@ const hslRegex = /^hsl\\(\\s*(\\d{0,3}[.]?[0-9]+(?:deg)?)\\s*(?:,)?\\s*(\\d{1,3}[.]?[0
 const hslaRegex = /^hsl(?:a)?\\(\\s*(\\d{0,3}[.]?[0-9]+(?:deg)?)\\s*(?:,)?\\s*(\\d{1,3}[.]?[0-9]?)%\\s*(?:,)?\\s*(\\d{1,3}[.]?[0-9]?)%\\s*(?:,|\\/)\\s*([-+]?\\d*[.]?\\d+[%]?)\\s*\\)$/i
\x20
+function parseAlpha(value: string): number {
+  const alpha = parseFloat(value)
+  return value.endsWith('%') || alpha > 1 ? alpha / 100 : alpha
+}
+
 /**
  * Returns an RgbColor or RgbaColor object. This utility function is only useful
@@ -81,8 +86,5 @@ export default function parseToRgb(color: string): RgbColor | RgbaColor {
       green: parseInt(\`\${rgbaMatched[2]}\`, 10),
       blue: parseInt(\`\${rgbaMatched[3]}\`, 10),
-      alpha:
-        parseFloat(\`\${rgbaMatched[4]}\`) > 1
-          ? parseFloat(\`\${rgbaMatched[4]}\`) / 100
-          : parseFloat(\`\${rgbaMatched[4]}\`),
+      alpha: parseAlpha(rgbaMatched[4]),
     }
   }
@@ -117,8 +119,5 @@ export default function parseToRgb(color: string): RgbColor | RgbaColor {
       green: parseInt(\`\${hslRgbMatched[2]}\`, 10),
       blue: parseInt(\`\${hslRgbMatched[3]}\`, 10),
-      alpha:
-        parseFloat(\`\${hslaMatched[4]}\`) > 1
-          ? parseFloat(\`\${hslaMatched[4]}\`) / 100
-          : parseFloat(\`\${hslaMatched[4]}\`),
+      alpha: parseAlpha(hslaMatched[4]),
     }
   }
`,
  },
  {
    name: "jstat",
    version: "1.9.6",
    file: "src/vector.js",
    line: 335,
    project: "jStat",
    title: "jStat gave two answers for the middle of two scores",
    summary:
      "For scores of 2 and 4, `median` returned 3. Asking for the 50th percentile returned 2.",
    example:
      "Two scores sit on either side of 3. With linear interpolation, the 50th percentile falls halfway between them. jStat returned the lower score. Even the 75th percentile gave 2.",
    cause:
      "The code interpolated only if the next score was strictly before the end of the array. That skipped the final pair, which is the only pair for two scores. The patch checks the first and last ranks directly. For a rank between them it uses the scores on either side, including the last pair.",
    action: "score(50, false)",
    observation: "percentile",
    actual: 2,
    expected: 3,
    invariant: "interpolatesLastPair",
    property:
      "The model asks for the 50th and 75th percentiles of two scores in either order. Each answer must be the same fraction of the way from 2 to 4. Run `make jstat.js` in the jStat checkout to rebuild the module after applying the patch.",
    trace: String.raw`State 1: <Initial predicate>
/\ percentile = 0
/\ expected = 0

State 2: <score(50,FALSE)>
/\ percentile = 2
/\ expected = 3`,
    states: 3,
    model: `import jStat from "./package/dist/jstat.js";

let percentile = 0;
let expected = 0;

export const score = (rank: 50 | 75, reverse: boolean) => {
  percentile = jStat.percentile(reverse ? [4, 2] : [2, 4], rank / 100);
  expected = 2 + 2 * rank / 100;
};

export const interpolatesLastPair = () => percentile === expected;`,
    patch: `diff --git a/src/vector.js b/src/vector.js
index 9a1e812..89e1aa4 100644
--- a/src/vector.js
+++ b/src/vector.js
@@ -330,12 +330,17 @@ jStat.quantiles = function quantiles(arr, quantilesArray, alphap, betap) {
 jStat.percentile = function percentile(arr, k, exclusive) {
   var _arr = arr.slice().sort(ascNum);
-  var realIndex = k * (_arr.length + (exclusive ? 1 : -1)) + (exclusive ? 0 : 1);
-  var index = parseInt(realIndex);
-  var frac = realIndex - index;
-  if (index + 1 < _arr.length) {
-    return _arr[index - 1] + frac * (_arr[index] - _arr[index - 1]);
-  } else {
-    return _arr[index - 1];
-  }
+  var count = _arr.length;
+  var intervals = exclusive ? count + 1 : count - 1;
+  var first = exclusive ? 1 / intervals : 0;
+  var last = exclusive ? count / intervals : 1;
+  if (k < first || k > last) return NaN;
+  if (k === first) return _arr[0];
+  if (k === last) return _arr[count - 1];
+
+  var position = k * intervals - (exclusive ? 1 : 0);
+  var index = Math.floor(position);
+  var frac = position - index;
+  if (!frac) return _arr[index];
+  return _arr[index] + frac * (_arr[index + 1] - _arr[index]);
 }
\x20
`,
  },
  {
    name: "jstat",
    version: "1.9.6",
    slug: "jstat-histogram",
    file: "src/vector.js",
    line: 378,
    project: "jStat",
    title: "The histogram lost a whole day of steady readings",
    summary: "Three readings of 4 gave two empty bins. The counts in the chart added up to zero.",
    example:
      "A sensor reports 4 three times. Calling `histogram([4, 4, 4], 2)` gives `[0, 0]` for the two bars. Changing the last reading to 5 brings all three readings back.",
    cause:
      "The highest and lowest readings were equal, so each bin had width zero. Dividing zero by zero gave `NaN`. The counter went to a property named `NaN` outside the numbered bins. The patch puts the full count in the first bin when the range is zero.",
    action: "plot(false, 2)",
    observation: "count",
    actual: 0,
    expected: 3,
    invariant: "countsAllReadings",
    property:
      "The model builds two or four bins for a series of equal values and a series with one change. The bin counts must add up to three in every case. Run `make jstat.js` in the jStat checkout to rebuild the module after applying the patch.",
    trace: String.raw`State 1: <Initial predicate>
count = 3

State 2: <plot(FALSE,2)>
count = 0`,
    states: 1,
    model: `import jStat from "./package/dist/jstat.js";

let count = 3;

export const plot = (changes: boolean, bins: 2 | 4) => {
  const values = [4, 4, changes ? 5 : 4];
  count = jStat.histogram(values, bins).reduce((sum, value) => sum + value, 0);
};

export const countsAllReadings = () => count === 3;`,
    patch: `diff --git a/src/vector.js b/src/vector.js
index 9a1e812..f9b204d 100644
--- a/src/vector.js
+++ b/src/vector.js
@@ -375,4 +375,8 @@ jStat.histogram = function histogram(arr, binCnt) {
   for (i = 0; i < binCnt; i++)
     bins[i] = 0;
+  if (binWidth === 0) {
+    bins[0] = len;
+    return bins;
+  }
   for (i = 0; i < len; i++)
     bins[Math.min(Math.floor(((arr[i] - first) / binWidth)), binCnt - 1)] += 1;
`,
  },
  {
    name: "jstat",
    version: "1.9.6",
    slug: "jstat-quantiles",
    file: "src/vector.js",
    line: 322,
    project: "jStat",
    title: "jStat returned NaN for every quartile of a single score",
    summary:
      "For a class with just one score of 80, jStat returned `NaN` for the 25th, 50th and 75th percentiles.",
    example:
      "The first student scores 80. Asking `quantiles([80], [0.25, 0.5, 0.75])` for a summary gives three missing numbers. Adding a second score of 80 makes all three values 80.",
    cause:
      "The calculation always used a pair of neighboring scores. A single score had no neighbor, so the calculation multiplied a weight by `undefined`. The patch returns the one score for each requested quantile.",
    action: "summarize(80, false)",
    observation: "quartiles",
    actual: "NaN,NaN,NaN",
    expected: "80,80,80",
    invariant: "keepsScore",
    property:
      "The model asks for the three quartiles of one or two identical scores. Each quartile must equal the only score present. Run `make jstat.js` in the jStat checkout to rebuild the module after applying the patch.",
    trace: String.raw`State 1: <Initial predicate>
/\ quartiles = ""
/\ expected = ""

State 2: <summarize(80,FALSE)>
/\ quartiles = "NaN,NaN,NaN"
/\ expected = "80,80,80"`,
    states: 3,
    model: `import jStat from "./package/dist/jstat.js";

let quartiles = "";
let expected = "";

export const summarize = (score: 80 | 90, duplicate: boolean) => {
  const scores = duplicate ? [score, score] : [score];
  quartiles = jStat.quantiles(scores, [0.25, 0.5, 0.75]).join(",");
  expected = [score, score, score].join(",");
};

export const keepsScore = () => quartiles === expected;`,
    patch: `diff --git a/src/vector.js b/src/vector.js
index 9a1e812..ff5abee 100644
--- a/src/vector.js
+++ b/src/vector.js
@@ -305,4 +305,6 @@ jStat.quartiles = function quartiles(arr) {
 jStat.quantiles = function quantiles(arr, quantilesArray, alphap, betap) {
   var sortedArray = arr.slice().sort(ascNum);
+  if (sortedArray.length === 1)
+    return quantilesArray.map(function() { return sortedArray[0]; });
   var quantileVals = [quantilesArray.length];
   var n = arr.length;
`,
  },
  {
    name: "humanize-plus",
    version: "1.8.2",
    file: "src/humanize.js",
    line: 86,
    project: "humanize-plus",
    title: "Multiplying a large count by ten shrank it to one",
    summary: "`compactInteger` printed `10 ** 20` as `1x10^20`. For `10 ** 21` it printed `1`.",
    example:
      "A counter passes successive powers of ten to the formatter. The label for the next power should increase the exponent by one. At 21 digits after the leading one, the exponent disappears. A negative input loses the exponent too.",
    cause:
      "JavaScript writes the larger number as `1e+21`. The formatter passed the number through `parseInt`, which stopped at the letter e. It also chose scientific notation by counting characters. The patch keeps numeric inputs as numbers and checks the magnitude directly.",
    action: "format(21, false)",
    observation: "label",
    actual: "1",
    expected: "1x10^21",
    invariant: "keepsExponent",
    property:
      "Node formats positive and negative powers of ten with exponents 20 and 21. The model checks the sign and exponent in each label.",
    trace: String.raw`State 1: <Initial predicate>
/\ label = ""
/\ expected = ""

State 2: <format(21,FALSE)>
/\ label = "1"
/\ expected = "1x10^21"`,
    states: 5,
    record: `import Humanize from "./package/src/humanize.js";

const results = [];
for (const exponent of [21, 20]) {
  for (const sign of [1, -1]) {
    results.push(Humanize.compactInteger(sign * 10 ** exponent));
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let label = "";
let expected = "";

export const format = (exponent: 21 | 20, negative: boolean) => {
  label = outputs[(exponent === 21 ? 0 : 2) + (negative ? 1 : 0)];
  expected = (negative ? "-1" : "1") + "x10^" + exponent;
};

export const keepsExponent = () => label === expected;`,
    patch: `diff --git a/src/humanize.js b/src/humanize.js
index afe4354..5a0e0dd 100644
--- a/src/humanize.js
+++ b/src/humanize.js
@@ -84,5 +84,5 @@
     compactInteger(input, decimals = 0) {
       decimals = Math.max(decimals, 0);
-      const number = parseInt(input, 10);
+      const number = typeof input === 'number' ? Math.trunc(input) : parseInt(input, 10);
       const signString = number < 0 ? '-' : '';
       const unsignedNumber = Math.abs(number);
@@ -98,5 +98,5 @@
\x20
       // really big numbers
-      if (numberLength > numberLengths[0] + 3) {
+      if (unsignedNumber >= 1e16) {
         return number.toExponential(decimals).replace('e+', 'x10^');
       }
`,
  },
  {
    name: "redux",
    version: "5.0.1",
    file: "src/combineReducers.ts",
    line: 195,
    project: "Redux",
    title: "Redux lost the minus sign until another value changed",
    summary:
      "A reducer returned `-0` for a reading just below freezing. The store kept `0` unless a second reducer also changed its value.",
    example:
      "A thermometer rounds −0.4°C to `-0`. JavaScript can display the sign with `Intl.NumberFormat`. When the old reading was zero, the store dropped the sign. Turning on an unrelated update counter made the same action keep it.",
    cause:
      "Redux used `!==` to decide whether to return the new state. That comparison treats both zeros as equal. If the counter stayed the same, Redux returned the old state and lost the new reading. The patch uses `Object.is` to distinguish the two zeros.",
    action: "measure(false, false)",
    observation: "reading",
    actual: "0",
    expected: "-0",
    invariant: "keepsReading",
    property:
      "Node dispatches the same reading with the counter on and off. The model checks that the store keeps the sign the temperature reducer returned in both cases.",
    trace: String.raw`State 1: <Initial predicate>
/\ reading = ""
/\ expected = ""

State 2: <measure(FALSE,FALSE)>
/\ reading = "0"
/\ expected = "-0"`,
    states: 3,
    bundle: "node",
    entry: "src/index.ts",
    record: `import { combineReducers, createStore } from "./module.js";

const results = [];
for (const value of [-0.4, 0.4]) {
  for (const counting of [false, true]) {
    const store = createStore(combineReducers({
      temperature: (old = 0, action) =>
        action.type === "read" ? Math.round(value) : old,
      count: (old = 0, action) =>
        counting && action.type === "read" ? old + 1 : old,
    }));
    store.dispatch({ type: "read" });
    results.push(Object.is(store.getState().temperature, -0) ? "-0" : "0");
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let reading = "";
let expected = "";

export const measure = (above: boolean, counting: boolean) => {
  reading = outputs[(above ? 2 : 0) + (counting ? 1 : 0)];
  expected = above ? "0" : "-0";
};

export const keepsReading = () => reading === expected;`,
    patch: `diff --git a/src/combineReducers.ts b/src/combineReducers.ts
index 5d99a8b..00bf439 100644
--- a/src/combineReducers.ts
+++ b/src/combineReducers.ts
@@ -193,5 +193,5 @@ export default function combineReducers(reducers: {
       }
       nextState[key] = nextStateForKey
-      hasChanged = hasChanged || nextStateForKey !== previousStateForKey
+      hasChanged = hasChanged || !Object.is(nextStateForKey, previousStateForKey)
     }
     hasChanged =
`,
  },
  {
    name: "fast-equals",
    version: "6.4.4",
    file: "src/utils.ts",
    line: 89,
    project: "fast-equals",
    title: "A read-only score compared equal to an editable one",
    summary:
      "`strictDeepEqual` missed a setter. Both scores read as 18, but only one object let the caller change the score.",
    example:
      "Two scorecards have the same getter. One also has a setter. Reading either score gives 18. Assigning a new score works on only one card. The strict comparison promises to check property descriptors, so the cards should differ.",
    cause:
      "The comparator checked the property value and the configurable, enumerable and writable flags. The writable flag is absent on both accessor properties. The patch checks whether each property has a getter and a setter.",
    action: "compare(false, false)",
    observation: "equal",
    actual: true,
    expected: false,
    invariant: "matchesAccessors",
    property:
      "Node compares scorecards in both orders. The model checks that the strict comparison detects a missing setter and still accepts two matching descriptors.",
    trace: String.raw`State 1: <Initial predicate>
/\ equal = FALSE
/\ bothEditable = FALSE

State 2: <compare(FALSE,FALSE)>
/\ equal = TRUE
/\ bothEditable = FALSE`,
    states: 2,
    bundle: "browser",
    entry: "src/index.ts",
    record: `import { strictDeepEqual } from "./module.js";

let score = 18;
const get = () => score;
const set = (value: number) => { score = value; };
const editable = Object.defineProperty({}, "score", { get, set });
const results = [];
for (const writable of [false, true]) {
  const other = Object.defineProperty({}, "score", writable ? { get, set } : { get });
  results.push(strictDeepEqual(editable, other), strictDeepEqual(other, editable));
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let equal = false;
let bothEditable = false;

export const compare = (editable: boolean, reverse: boolean) => {
  equal = outputs[(editable ? 2 : 0) + (reverse ? 1 : 0)];
  bothEditable = editable;
};

export const matchesAccessors = () => equal === bothEditable;`,
    patch: `diff --git a/src/utils.ts b/src/utils.ts
index f9fa369..fa160d9 100644
--- a/src/utils.ts
+++ b/src/utils.ts
@@ -87,5 +87,7 @@ export function areStrictPropertiesEqual(
         || descriptorA.configurable !== descriptorB.configurable
         || descriptorA.enumerable !== descriptorB.enumerable
-        || descriptorA.writable !== descriptorB.writable)
+        || descriptorA.writable !== descriptorB.writable
+        || (descriptorA.get === undefined) !== (descriptorB.get === undefined)
+        || (descriptorA.set === undefined) !== (descriptorB.set === undefined))
     ) {
       return false;
`,
  },
  {
    name: "lodash",
    version: "4.18.1",
    slug: "lodash-buffer",
    file: "_cloneBuffer.js",
    line: 26,
    project: "Lodash",
    title: "Editing a deep copy also changed the original in Lodash",
    summary:
      "`cloneDeep` copied an audio clip. Setting a sample in the copy to zero also silenced that sample in the original.",
    example:
      "An editor keeps an original clip with samples 10, 20 and 30. It makes a deep copy and changes the middle sample to zero. Reading the original now gives 10, 0 and 30. Both objects still point to the same audio data.",
    cause:
      "On a Node Buffer, `slice()` creates another view of the same bytes. The patch uses `Buffer.from(buffer)` to copy the samples in both the standalone module and the full Lodash build.",
    action: "edit(false, false)",
    observation: "original",
    actual: 0,
    expected: 20,
    invariant: "keepsOriginal",
    property:
      "Node edits the first or second sample in a copied Buffer, either on its own or inside an object. The model checks the original against the starting samples.",
    trace: String.raw`State 1: <Initial predicate>
/\ original = 0
/\ expected = 0

State 2: <edit(FALSE,FALSE)>
/\ original = 0
/\ expected = 20`,
    states: 3,
    record: `import cloneDeep from "./package/cloneDeep.js";

const results = [];
for (const nested of [false, true]) {
  for (const index of [1, 0]) {
    const samples = Buffer.from([10, 20, 30]);
    const copy = nested ? cloneDeep({ samples }).samples : cloneDeep(samples);
    copy[index] = 0;
    results.push(samples[index]);
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let original = 0;
let expected = 0;

export const edit = (nested: boolean, first: boolean) => {
  original = outputs[(nested ? 2 : 0) + (first ? 1 : 0)];
  expected = first ? 10 : 20;
};

export const keepsOriginal = () => original === expected;`,
    patch: `diff --git a/_cloneBuffer.js b/_cloneBuffer.js
index 27c4810..cdb515b 100644
--- a/_cloneBuffer.js
+++ b/_cloneBuffer.js
@@ -25,3 +25,3 @@ function cloneBuffer(buffer, isDeep) {
   if (isDeep) {
-    return buffer.slice();
+    return Buffer.from(buffer);
   }
diff --git a/lodash.js b/lodash.js
index 8634cab..7b43d77 100644
--- a/lodash.js
+++ b/lodash.js
@@ -4600,3 +4600,3 @@
       if (isDeep) {
-        return buffer.slice();
+        return Buffer.from(buffer);
       }
`,
  },
  {
    name: "zod",
    version: "4.6.7",
    slug: "zod-date",
    file: "packages/zod/src/v4/core/util.ts",
    line: 558,
    project: "Zod",
    title: "One form changed the default date on the next form",
    summary:
      "A Zod schema supplied January 1 when a date was missing. Editing the first result to January 2 moved the next default to January 2 as well.",
    example:
      "Two bookings use the same date schema. The first booking starts on January 1. Move it to January 2 with `setUTCDate(2)`. The next booking omits its date and starts on January 2, even though no one edited the schema.",
    cause:
      "Zod copies mutable defaults such as maps and sets on each parse. Its copy helper returned the original Date, so every result shared the date stored in the schema. The patch copies a plain Date by timestamp.",
    action: "book(false, true)",
    observation: "day",
    actual: 2,
    expected: 1,
    invariant: "keepsDefault",
    property:
      "Node parses two missing dates with `default` and `prefault`. The model checks that editing the first result leaves the second on January 1.",
    trace: String.raw`State 1: <Initial predicate>
day = 1

State 2: <book(FALSE,TRUE)>
day = 2`,
    states: 1,
    bundle: "browser",
    entry: "packages/zod/src/v4/classic/schemas.ts",
    record: `import { date } from "./module.js";

const results = [];
for (const prefault of [false, true]) {
  for (const edit of [false, true]) {
    const start = new Date("2025-01-01T00:00:00Z");
    const schema = prefault ? date().prefault(start) : date().default(start);
    const first = schema.parse(undefined);
    if (edit) first.setUTCDate(2);
    results.push(schema.parse(undefined).getUTCDate());
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let day = 1;

export const book = (prefault: boolean, edit: boolean) => {
  day = outputs[(prefault ? 2 : 0) + (edit ? 1 : 0)];
};

export const keepsDefault = () => day === 1;`,
    patch: `diff --git a/packages/zod/src/v4/core/util.ts b/packages/zod/src/v4/core/util.ts
index 8835801..d999fc0 100644
--- a/packages/zod/src/v4/core/util.ts
+++ b/packages/zod/src/v4/core/util.ts
@@ -559,4 +559,5 @@ export function shallowClone(o: any): any {
   if (isPlainObject(o)) return { ...o };
   if (Array.isArray(o)) return [...o];
+  if (o instanceof Date && o.constructor === Date) return new Date(o.getTime());
   if (o instanceof Map) return new Map(o);
   if (o instanceof Set) return new Set(o);
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    slug: "date-fns-json",
    file: "pkgs/core/src/parseJSON/index.ts",
    line: 54,
    project: "date-fns",
    title: "Reading a JSON timestamp moved it forward 1,900 years",
    summary:
      "`parseJSON` read January 1 of year `0001` as January 1, 1901. The same timestamp kept its year in `parseISO`.",
    example:
      "A catalog saves `0001-01-01T00:00:00.000Z` with JavaScript's date serializer. Reading it back with date-fns changes the year. With a two-hour offset, the timestamp should move back to the last day of year zero. The parser lands in December 1900.",
    cause:
      "The parser passed the year to `Date.UTC`, which adds 1,900 to years 0 through 99. It also read only four digits from longer years. The patch reads the full year and sets it with `setUTCFullYear` before applying the time and offset.",
    action: "restore(false, false)",
    observation: "year",
    actual: 1901,
    expected: 1,
    invariant: "keepsSameYear",
    property:
      "The model round-trips timestamps for years 1, 99, 2001 and 10000 through the date-fns JSON parser. Each UTC timestamp must survive unchanged.",
    trace: String.raw`State 1: <Initial predicate>
/\ year = 0
/\ expected = 0

State 2: <restore(FALSE,FALSE)>
/\ year = 1901
/\ expected = 1`,
    states: 5,
    bundle: "browser",
    model: `import { parseJSON } from "./module.js";

let year = 0;
let expected = 0;

export const restore = (modern: boolean, later: boolean) => {
  const text = modern ? (later ? "+010000" : "2001") : (later ? "0099" : "0001");
  year = parseJSON(text + "-01-01T00:00:00.000Z").getUTCFullYear();
  expected = Number(text);
};

export const keepsYear = () => year === expected;`,
    patch: `diff --git a/pkgs/core/src/parseJSON/index.ts b/pkgs/core/src/parseJSON/index.ts
index de7f04a..ab96531 100644
--- a/pkgs/core/src/parseJSON/index.ts
+++ b/pkgs/core/src/parseJSON/index.ts
@@ -46,20 +46,18 @@ export function parseJSON<ResultDate extends Date = Date>(
 ): ResultDate {
   const parts = dateStr.match(
-    /(\\d{4})-(\\d{2})-(\\d{2})[T ](\\d{2}):(\\d{2}):(\\d{2})(?:\\.(\\d{0,7}))?(?:Z|(.)(\\d{2}):?(\\d{2})?)?/,
+    /([+-]\\d{6}|\\d{4})-(\\d{2})-(\\d{2})[T ](\\d{2}):(\\d{2}):(\\d{2})(?:\\.(\\d{0,7}))?(?:Z|(.)(\\d{2}):?(\\d{2})?)?/,
   );
\x20
   if (!parts) return toDate(NaN, options?.in);
\x20
-  return toDate(
-    Date.UTC(
-      +parts[1],
-      +parts[2] - 1,
-      +parts[3],
-      +parts[4] - (+parts[9] || 0) * (parts[8] == "-" ? -1 : 1),
-      +parts[5] - (+parts[10] || 0) * (parts[8] == "-" ? -1 : 1),
-      +parts[6],
-      +((parts[7] || "0") + "00").substring(0, 3),
-    ),
-    options?.in,
+  const date = new Date(0);
+  date.setUTCFullYear(+parts[1], +parts[2] - 1, +parts[3]);
+  const sign = parts[8] === "-" ? -1 : 1;
+  const time = date.setUTCHours(
+    +parts[4] - (+parts[9] || 0) * sign,
+    +parts[5] - (+parts[10] || 0) * sign,
+    +parts[6],
+    +((parts[7] || "0") + "00").substring(0, 3),
   );
+  return toDate(time, options?.in);
 }
`,
  },
  {
    name: "effect",
    version: "4.2.1",
    slug: "effect-round",
    file: "packages/effect/src/Number.ts",
    line: 787,
    project: "Effect",
    title: "Rounding 100,000 to the nearest 100,000 changed it",
    summary:
      "Effect returned `99999.99999999999` for `Number.round(100000, -5)`. A whole number of people became a fraction.",
    example:
      "A chart rounds city populations to the nearest hundred thousand. For a city of exactly 100,000 people, the label should stay at 100,000. Even a city with 130,000 people got a label just short of that mark.",
    cause:
      "Effect multiplied the population by 0.00001, rounded it and divided by 0.00001. JavaScript stores that fraction as an approximation. The patch divides by the whole number 100,000 and multiplies by it after rounding.",
    action: "label(100000, 5)",
    observation: "rounded",
    actual: 99999.99999999999,
    expected: 100000,
    invariant: "keepsExactCounts",
    property:
      "The model rounds populations of 100,000 and 200,000 to the nearest ten thousand and hundred thousand. Both populations are exact multiples of either step.",
    trace: String.raw`State 1: <Initial predicate>
/\ rounded = 0
/\ expected = 0

State 2: <label(100000,5)>
/\ rounded = "99999.99999999999"
/\ expected = 100000`,
    states: 3,
    bundle: "browser",
    model: `import { round } from "./module.js";

let rounded = 0;
let expected = 0;

export const label = (people: 100000 | 200000, places: 5 | 4) => {
  rounded = round(people, -places);
  expected = people;
};

export const keepsExactCounts = () => rounded === expected;`,
    patch: `diff --git a/packages/effect/src/Number.ts b/packages/effect/src/Number.ts
index 20eaee2..bf9a25f 100644
--- a/packages/effect/src/Number.ts
+++ b/packages/effect/src/Number.ts
@@ -784,4 +784,8 @@ export const round: {
     return self
   }
+  if (precision < 0 && Number.isInteger(precision)) {
+    const step = 10 ** -precision
+    return Math.round(self / step) * step
+  }
   const factor = Math.pow(10, precision)
   return Math.round(self * factor) / factor
`,
  },
  {
    name: "quick-lru",
    version: "8.0.0",
    file: "index.js",
    line: 183,
    project: "QuickLRU",
    title: "QuickLRU gave a callback a different key from the one it stored",
    summary:
      "For a key of `-0`, `getOrInsertComputed` gave the callback negative zero. Reading the keys back gave positive zero. A native Map used positive zero both times.",
    example:
      "A chart rounds −0.2 to the nearest tick. JavaScript returns `-0`. A label formatter that distinguishes the two zeros sees a negative tick. The chart then asks for tick zero and gets that same negative label. With a native Map the label reads zero.",
    cause:
      "A Map treats both zeros as the same key. It converts negative zero to positive zero before it computes the value. QuickLRU passed the original key to the callback and converted the key only when storing it. The patch normalizes zero before the call.",
    action: "label(false, false)",
    observation: "tick",
    actual: "-0",
    expected: "0",
    invariant: "matchesMap",
    property:
      "Node asks QuickLRU and a native Map for the label of a rounded tick. The model checks that computing the label and reading it by the stored key give the native result.",
    trace: String.raw`State 1: <Initial predicate>
/\ tick = ""
/\ expected = ""

State 2: <label(FALSE,FALSE)>
/\ tick = "-0"
/\ expected = "0"`,
    states: 2,
    record: `import QuickLRU from "./package/index.js";

const results = [];
for (const position of [-0.2, 0.2]) {
  for (const readBack of [false, true]) {
    const labels = [];
    for (const map of [new QuickLRU({ maxSize: 4 }), new Map()]) {
      const value = map.getOrInsertComputed(Math.round(position),
        (key) => Object.is(key, -0) ? "-0" : String(key));
      labels.push(readBack ? map.get(0) : value);
    }
    results.push(labels);
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let tick = "";
let expected = "";

export const label = (positive: boolean, readBack: boolean) => {
  const result = outputs[(positive ? 2 : 0) + (readBack ? 1 : 0)];
  tick = result[0];
  expected = result[1];
};

export const matchesMap = () => tick === expected;`,
    patch: `diff --git a/index.js b/index.js
index 255f7c3..719fdc2 100644
--- a/index.js
+++ b/index.js
@@ -181,5 +181,5 @@ export default class QuickLRU extends Map {
 \t\tif (item === undefined) {
 \t\t\t// Only called for a missing key, matching \`Map\`.
-\t\t\tconst value = callback(key);
+\t\t\tconst value = callback(key === 0 ? 0 : key);
 \t\t\tthis.set(key, value);
 \t\t\treturn value;
`,
  },
  {
    name: "memoize-one",
    version: "7.0.0",
    file: "src/memoize-one.ts",
    line: 85,
    project: "memoize-one",
    title: "Comparing two tags stripped the hash from the second one",
    summary:
      "A formatter returned `#tea` the first time and `tea` the second time. The comparison called the same formatter on the tag names.",
    example:
      "A formatter lowercases text and prefixes tags with a hash. The cache compares two tags by formatting their names as text. Both names give `tea`, so the tags match. The cache returns the text from the inner call and loses the hash.",
    cause:
      "The cache held one result. The comparison started with a tag in that slot. By the time the comparison finished, the slot held a name. The patch keeps the entry whose arguments it compared and reads the result from that entry.",
    action: "compare(true, false)",
    observation: "tag",
    actual: "tea",
    expected: "#tea",
    invariant: "keepsPrefix",
    property:
      "The model formats a tag twice. The comparator either lowercases its name directly or calls the same formatter on the name. The second tag must keep its hash in both cases.",
    trace: String.raw`State 1: <Initial predicate>
/\ tag = ""
/\ expected = ""

State 2: <compare(TRUE,FALSE)>
/\ tag = "tea"
/\ expected = "#tea"`,
    states: 2,
    bundle: "browser",
    model: `import { memoizeOne } from "./module.js";

let tag = "";
let expected = "";

export const compare = (nested: boolean, changeCase: boolean) => {
  const format = memoizeOne(
    (item) => typeof item === "string" ? item.toLowerCase() : "#" + item.name.toLowerCase(),
    (next, last) => {
      const left = next[0];
      const right = last[0];
      if (typeof left === "string" || typeof right === "string") return left === right;
      return nested
        ? format(left.name) === format(right.name)
        : left.name.toLowerCase() === right.name.toLowerCase();
    },
  );
  expected = format({ name: "tea" });
  tag = format({ name: changeCase ? "TEA" : "tea" });
};

export const keepsPrefix = () => tag === expected;`,
    patch: `diff --git a/src/memoize-one.ts b/src/memoize-one.ts
index 2ea7f1a..ec38837 100644
--- a/src/memoize-one.ts
+++ b/src/memoize-one.ts
@@ -82,6 +82,7 @@ export function memoizeOne<TFunc extends (this: any, ...newArgs: any[]) => any>(
     ...newArgs: Parameters<TFunc>
   ): ReturnType<TFunc> {
-    if (cache && Object.is(cache.lastThis, this) && isEqual(newArgs, cache.lastArgs)) {
-      return cache.lastResult;
+    const previous = cache;
+    if (previous && Object.is(previous.lastThis, this) && isEqual(newArgs, previous.lastArgs)) {
+      return previous.lastResult;
     }
\x20
`,
  },
  {
    name: "underscore",
    version: "1.13.8",
    file: "modules/isEqual.js",
    line: 117,
    project: "Underscore",
    title: "Swapping two playlists changed whether they were equal",
    summary:
      "One playlist repeats from the start. Another plays an intro, then repeats the second track. Underscore said they were equal in only one order.",
    example:
      "Each track has a link to the next track. In one playlist the first track links to itself. In the other it links to a second track that repeats. Comparing the second playlist with the first gave `true`. Swapping the arguments gave `false`.",
    cause:
      "Underscore checked whether it had visited a track on the left. It missed the first repeated track on the right. The patch checks both paths and accepts a repeat only when the same pair of tracks appeared together earlier.",
    action: "compare(true, false)",
    observation: "forward",
    actual: true,
    expected: false,
    invariant: "agreesInReverse",
    property:
      "The model builds two playlists with or without an intro. Swapping the arguments to `isEqual` must preserve the answer.",
    trace: String.raw`State 1: <Initial predicate>
/\ forward = FALSE
/\ reverse = FALSE

State 2: <compare(TRUE,FALSE)>
/\ forward = TRUE
/\ reverse = FALSE`,
    states: 2,
    bundle: "browser",
    model: `import isEqual from "./module.js";

let forward = false;
let reverse = false;

export const compare = (intro: boolean, otherIntro: boolean) => {
  const left = {};
  const right = {};
  left.next = left;
  right.next = right;
  const first = intro ? { next: left } : left;
  const second = otherIntro ? { next: right } : right;
  forward = isEqual(first, second);
  reverse = isEqual(second, first);
};

export const agreesInReverse = () => forward === reverse;`,
    patch: `diff --git a/modules/isEqual.js b/modules/isEqual.js
index e329923..c67b7cd 100644
--- a/modules/isEqual.js
+++ b/modules/isEqual.js
@@ -115,6 +115,6 @@ export default function isEqual(a, b) {
       // Linear search. Performance is inversely proportional to the number of
       // unique nested structures.
-      if (aStack[length] === a) {
-        if (bStack[length] === b) break;
+      if (aStack[length] === a || bStack[length] === b) {
+        if (aStack[length] === a && bStack[length] === b) break;
         return false;
       }
`,
  },
  {
    name: "object-hash",
    version: "3.0.0",
    file: "index.js",
    line: 206,
    project: "object-hash",
    title: "A shared color looked like a circular reference",
    summary:
      "Two swatches used the same color. The text that object-hash wrote for the second swatch marked it as circular, even though no path led back to the first swatch.",
    example:
      "Two swatches both use `{ red: 12 }`. With separate copies, the text preview includes that value twice. When both swatches point to the same object, the second value becomes `[CIRCULAR:1]`. The color has no links to either swatch.",
    cause:
      "The traversal kept every object it had visited. A second visit to a color from another branch looked like a link back to a parent. The patch restores the previous path after each visit, so the two swatches can share a color.",
    action: "paint(true, false)",
    observation: "marked",
    actual: true,
    expected: false,
    invariant: "marksOnlyCycles",
    property:
      "Node uses `passthrough` to read the serialized text. The model checks that only a link back to a parent earns a circular marker. It tries a shared color and two separate copies.",
    trace: String.raw`State 1: <Initial predicate>
/\ marked = FALSE
/\ loops = FALSE

State 2: <paint(TRUE,FALSE)>
/\ marked = TRUE
/\ loops = FALSE`,
    states: 2,
    record: `import serialize from "./package/index.js";

const results = [];
for (const shared of [false, true]) {
  for (const circular of [false, true]) {
    const color = { red: 12 };
    const swatches = [color, shared ? color : { ...color }];
    if (circular) color.parent = swatches;
    const text = serialize(swatches, { algorithm: "passthrough", respectType: false });
    results.push(text.includes("[CIRCULAR:"));
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let marked = false;
let loops = false;

export const paint = (shared: boolean, circular: boolean) => {
  marked = outputs[(shared ? 2 : 0) + (circular ? 1 : 0)];
  loops = circular;
};

export const marksOnlyCycles = () => marked === loops;`,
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
  },
  {
    name: "dayjs",
    version: "1.11.23",
    slug: "dayjs-quarter",
    file: "src/plugin/timezone/index.js",
    line: 124,
    project: "Day.js",
    title: "A quarterly meeting moved an hour late in Day.js",
    summary:
      "Adding one quarter to noon on January 31 in New York gave April 30 at noon with January's UTC offset. The saved meeting started at 1 p.m. local time.",
    example:
      "With the UTC, Timezone and QuarterOfYear plugins, Day.js gets April 30 right. New York changes from UTC−5 to UTC−4 between those two dates. Day.js kept UTC−5. Saving the result gave `17:00Z`, an hour after noon in New York.",
    cause:
      "Day.js did calendar arithmetic with the starting offset. The patch adds calendar units to the local clock reading and looks up the offset for the resulting date in the original time zone. Adding a fixed number of hours still measures elapsed time.",
    action: "schedule(false, 1)",
    observation: "saved",
    actual: "2024-04-30T17:00:00.000Z",
    expected: "2024-04-30T16:00:00.000Z",
    invariant: "keepsNoon",
    property:
      "Node adds one or two quarters to January 31 in New York and Phoenix. The model compares each instant with noon on the target date. Phoenix keeps the same offset all year.",
    trace: String.raw`State 1: <Initial predicate>
/\ saved = ""
/\ expected = ""

State 2: <schedule(FALSE,1)>
/\ saved = "2024-04-30T17:00:00.000Z"
/\ expected = "2024-04-30T16:00:00.000Z"`,
    states: 5,
    bundle: "browser",
    dependencies: ["dayjs@1.11.23"],
    record: `import timezone from "./module.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import quarter from "dayjs/plugin/quarterOfYear.js";

dayjs.extend(utc);
dayjs.extend(timezone);
dayjs.extend(quarter);

const results = [];
for (const zone of ["America/New_York", "America/Phoenix"]) {
  const start = dayjs.tz("2024-01-31 12:00", zone);
  for (const count of [1, 2]) {
    const date = count === 1 ? "2024-04-30" : "2024-07-31";
    const result = start.add(count, "quarter");
    const noon = dayjs.tz(date + " 12:00", zone);
    results.push([result.toISOString(), noon.toISOString()]);
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let saved = "";
let expected = "";

export const schedule = (phoenix: boolean, quarters: 1 | 2) => {
  const result = outputs[(phoenix ? 2 : 0) + quarters - 1];
  saved = result[0];
  expected = result[1];
};

export const keepsNoon = () => saved === expected;`,
    patch: `diff --git a/src/plugin/timezone/index.js b/src/plugin/timezone/index.js
index b541416..bbea614 100644
--- a/src/plugin/timezone/index.js
+++ b/src/plugin/timezone/index.js
@@ -1,3 +1,3 @@
-import { MIN, MS } from '../../constant'
+import { D, W, M, Q, Y, MIN, MS, MILLISECONDS_A_MINUTE } from '../../constant'
\x20
 const typeToPos = {
@@ -122,4 +122,18 @@ export default (o, c, d) => {
   }
\x20
+  const oldAdd = proto.add
+  proto.add = function (amount, units) {
+    const zone = this.$x && this.$x.$timezone
+    if (!zone || [D, W, M, Q, Y].indexOf(this.$utils().p(units)) === -1) {
+      return oldAdd.call(this, amount, units)
+    }
+    const offset = this.utcOffset()
+    const local = d.utc(this.valueOf() + offset * MILLISECONDS_A_MINUTE)
+    const target = oldAdd.call(local, amount, units)
+    if (!target.isValid()) return target
+    const [timestamp] = fixOffset(target.valueOf(), offset, zone)
+    return d(timestamp, { locale: this.$L }).tz(zone)
+  }
+
   const oldStartOf = proto.startOf
   proto.startOf = function (units, startOf) {
`,
  },
  {
    name: "dayjs",
    version: "1.11.23",
    slug: "dayjs-date",
    file: "src/plugin/timezone/index.js",
    line: 138,
    project: "Day.js",
    title: "Day.js read the same November date differently in July",
    summary:
      "New York had two readings of 1:30 a.m. on November 4, 2012. Day.js chose one in January and the other in July.",
    example:
      "An archive stores `2012-11-04 01:30` in New York time. Open it in January and the timestamp reads `06:30Z`. In July it reads `05:30Z`. The original date, time and city never changed.",
    cause:
      "The parser used today's UTC offset to choose between two possible instants. The patch starts with the offset a day before the supplied timestamp. That chooses the first occurrence in New York, as the Day.js test for the repeated hour expects.",
    action: "open(false, false)",
    observation: "saved",
    actual: "06:30",
    expected: "05:30",
    invariant: "keepsOriginalTime",
    property:
      "Node runs the parser with the clock set to January and July using MockDate. The model checks that both runs pick the first occurrence of 1:00 and 1:30 a.m.",
    trace: String.raw`State 1: <Initial predicate>
/\ saved = ""
/\ expected = ""

State 2: <open(FALSE,FALSE)>
/\ saved = "06:30"
/\ expected = "05:30"`,
    states: 3,
    bundle: "browser",
    dependencies: ["dayjs@1.11.23", "mockdate@3.0.5"],
    record: `import timezone from "./module.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";
import MockDate from "mockdate";

dayjs.extend(utc);
dayjs.extend(timezone);
const results = [];
for (const today of ["2024-01-15", "2024-07-15"]) {
  MockDate.set(today);
  for (const time of ["01:30", "01:00"]) {
    const date = dayjs.tz("2012-11-04 " + time, "America/New_York");
    results.push(date.toISOString().slice(11, 16));
  }
}
MockDate.reset();
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let saved = "";
let expected = "";

export const open = (summer: boolean, onHour: boolean) => {
  saved = outputs[(summer ? 2 : 0) + (onHour ? 1 : 0)];
  expected = onHour ? "05:00" : "05:30";
};

export const keepsOriginalTime = () => saved === expected;`,
    patch: `diff --git a/src/plugin/timezone/index.js b/src/plugin/timezone/index.js
index b541416..6b6e236 100644
--- a/src/plugin/timezone/index.js
+++ b/src/plugin/timezone/index.js
@@ -1,3 +1,3 @@
-import { MIN, MS } from '../../constant'
+import { MIN, MS, MILLISECONDS_A_DAY } from '../../constant'
\x20
 const typeToPos = {
@@ -136,5 +136,4 @@ export default (o, c, d) => {
     const parseFormat = arg2 && arg1
     const timezone = arg2 || arg1 || defaultTimezone
-    const previousOffset = tzOffset(+d(), timezone)
     if (typeof input !== 'string') {
       // timestamp number || js Date || Day.js
@@ -147,4 +146,5 @@ export default (o, c, d) => {
       return ins
     }
+    const previousOffset = tzOffset(localTs - MILLISECONDS_A_DAY, timezone)
     const [targetTs, targetOffset] = fixOffset(localTs, previousOffset, timezone)
     const ins = d(targetTs).utcOffset(targetOffset)
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    slug: "date-fns-months",
    file: "pkgs/core/src/differenceInMonths/index.ts",
    line: 53,
    project: "date-fns",
    title: "Reversing two dates made a whole month disappear",
    summary:
      "date-fns counted one month from February 28 to March 28. Reversing the arguments to `differenceInMonths` returned zero.",
    example:
      "A subscription starts on February 28, 2023. On March 28, the account shows one month of service. Ask how far back the start date was and the same two dates give zero months. Starting on February 27 gives the expected answer of −1.",
    cause:
      "The function moved the first date to February 30 to handle short months. JavaScript rolled that date into March. With the dates reversed, that adjustment moved the start past the day it needed to compare. The patch starts with the earlier date, uses `addMonths` to find the anniversary and then applies the sign.",
    action: "measure(28, true)",
    observation: "months",
    actual: 0,
    expected: -1,
    invariant: "countsWholeMonth",
    property:
      "The model compares February and March on the same day of the month. The gap must be one month in either direction, with the sign set by the order of the dates.",
    trace: String.raw`State 1: <Initial predicate>
/\ months = 0
/\ expected = 0

State 2: <measure(28,TRUE)>
/\ months = 0
/\ expected = -1`,
    states: 3,
    bundle: "browser",
    model: `import { differenceInMonths } from "./module.js";

let months = 0;
let expected = 0;

export const measure = (day: 27 | 28, reversed: boolean) => {
  const start = new Date(2023, 1, day);
  const end = new Date(2023, 2, day);
  months = reversed ? differenceInMonths(start, end) : differenceInMonths(end, start);
  expected = reversed ? -1 : 1;
};

export const countsWholeMonth = () => months === expected;`,
    patch: `diff --git a/pkgs/core/src/differenceInMonths/index.ts b/pkgs/core/src/differenceInMonths/index.ts
index 0eb9d1a..b1894f8 100644
--- a/pkgs/core/src/differenceInMonths/index.ts
+++ b/pkgs/core/src/differenceInMonths/index.ts
@@ -1,6 +1,6 @@
 import { normalizeDates } from "../_lib/normalizeDates/index.ts";
+import { addMonths } from "../addMonths/index.ts";
 import { compareAsc } from "../compareAsc/index.ts";
 import { differenceInCalendarMonths } from "../differenceInCalendarMonths/index.ts";
-import { isLastDayOfMonth } from "../isLastDayOfMonth/index.ts";
 import type { ContextOptions, DateArg } from "../types.ts";
\x20
@@ -37,34 +37,13 @@ export function differenceInMonths(
   options?: DifferenceInMonthsOptions | undefined,
 ): number {
-  const [laterDate_, workingLaterDate, earlierDate_] = normalizeDates(
-    options?.in,
-    laterDate,
-    laterDate,
-    earlierDate,
-  );
-
-  const sign = compareAsc(workingLaterDate, earlierDate_);
-  const difference = Math.abs(
-    differenceInCalendarMonths(workingLaterDate, earlierDate_),
-  );
-
+  const [first, second] = normalizeDates(options?.in, laterDate, earlierDate);
+  const sign = compareAsc(first, second);
+  const start = sign < 0 ? first : second;
+  const end = sign < 0 ? second : first;
+  const difference = differenceInCalendarMonths(end, start);
   if (difference < 1) return 0;
\x20
-  if (workingLaterDate.getMonth() === 1 && workingLaterDate.getDate() > 27)
-    workingLaterDate.setDate(30);
-
-  workingLaterDate.setMonth(workingLaterDate.getMonth() - sign * difference);
-
-  let isLastMonthNotFull = compareAsc(workingLaterDate, earlierDate_) === -sign;
-
-  if (
-    isLastDayOfMonth(laterDate_) &&
-    difference === 1 &&
-    compareAsc(laterDate_, earlierDate_) === 1
-  ) {
-    isLastMonthNotFull = false;
-  }
-
-  const result = sign * (difference - +isLastMonthNotFull);
+  const anniversary = addMonths(start, difference);
+  const result = sign * (difference - Number(anniversary > end));
   return result === 0 ? 0 : result;
 }
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    slug: "date-fns-rfc",
    file: "pkgs/core/src/formatRFC3339/index.ts",
    line: 55,
    project: "date-fns",
    title: "date-fns dropped the leading zero from the year",
    summary:
      "For January 1 in the year 950, `formatRFC3339` wrote `950-01-01T00:00:00Z`. The year field needs four digits.",
    example:
      "An archive stores dates as [RFC 3339 timestamps](https://www.rfc-editor.org/rfc/rfc3339.html#section-5.6). A record from 950 should begin with `0950`. The formatter dropped the initial zero, and JavaScript could no longer read the timestamp it produced.",
    cause:
      "date-fns padded the month and day but wrote the year as a number. The patch uses the same helper to give the year at least four digits.",
    action: "write(false, false)",
    observation: "year",
    actual: "950",
    expected: "0950",
    invariant: "keepsFourDigits",
    property:
      "Node formats dates in UTC, with and without milliseconds. The model checks that dates in 950 and 1950 have a four-digit year.",
    trace: String.raw`State 1: <Initial predicate>
/\ year = ""
/\ expected = ""

State 2: <write(FALSE,FALSE)>
/\ year = "950"
/\ expected = "0950"`,
    states: 3,
    bundle: "browser",
    record: `import { formatRFC3339 } from "./module.js";

const results = [];
for (const year of [950, 1950]) {
  for (const fractionDigits of [0, 3]) {
    const date = new Date(Date.UTC(year, 0, 1));
    const stamp = formatRFC3339(date, { fractionDigits });
    results.push(stamp.split("-")[0]);
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let year = "";
let expected = "";

export const write = (later: boolean, fractions: boolean) => {
  year = outputs[(later ? 2 : 0) + (fractions ? 1 : 0)];
  expected = later ? "1950" : "0950";
};

export const keepsFourDigits = () => year === expected;`,
    patch: `diff --git a/pkgs/core/src/formatRFC3339/index.ts b/pkgs/core/src/formatRFC3339/index.ts
index b1e3b48..8b0c1ee 100644
--- a/pkgs/core/src/formatRFC3339/index.ts
+++ b/pkgs/core/src/formatRFC3339/index.ts
@@ -53,5 +53,5 @@ export function formatRFC3339(
   const day = addLeadingZeros(date_.getDate(), 2);
   const month = addLeadingZeros(date_.getMonth() + 1, 2);
-  const year = date_.getFullYear();
+  const year = addLeadingZeros(date_.getFullYear(), 4);
\x20
   const hour = addLeadingZeros(date_.getHours(), 2);
`,
  },
  {
    name: "dayjs",
    version: "1.11.23",
    slug: "dayjs-clock",
    file: "src/plugin/duration/index.js",
    line: 62,
    project: "Day.js",
    title: "Day.js printed undefined on a five-second timer",
    summary:
      "A five-second timer read `undefined:undefined:05` when the duration came from `{ seconds: 5 }`. The same duration in milliseconds read `00:00:05`.",
    example:
      "A timer saves only the units that the person entered. For five seconds, Day.js reports zero hours and zero minutes. Formatting those same fields with `HH:mm:ss` prints the word `undefined` twice.",
    cause:
      "Day.js filled in every time field when it split a number of milliseconds into units. For an object it copied only the fields supplied. The formatter read the missing fields directly. The patch initializes each unit to zero.",
    action: "show(false, true)",
    observation: "clock",
    actual: "undefined:undefined:05",
    expected: "00:00:05",
    invariant: "fillsMissingFields",
    property:
      "Node formats five and ten seconds from an object and from a count of milliseconds. The model checks that the display shows zeros for the missing hours and minutes.",
    trace: String.raw`State 1: <Initial predicate>
/\ clock = ""
/\ expected = ""

State 2: <show(FALSE,TRUE)>
/\ clock = "undefined:undefined:05"
/\ expected = "00:00:05"`,
    states: 3,
    bundle: "browser",
    dependencies: ["dayjs@1.11.23"],
    record: `import duration from "./module.js";
import dayjs from "dayjs";

dayjs.extend(duration);
const results = [5, 10].map((seconds) =>
  [seconds * 1000, { seconds }].map((value) =>
    dayjs.duration(value).format("HH:mm:ss"),
  ),
);
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let clock = "";
let expected = "";

export const show = (longer: boolean, useObject: boolean) => {
  clock = outputs[longer ? 1 : 0][useObject ? 1 : 0];
  expected = longer ? "00:00:10" : "00:00:05";
};

export const fillsMissingFields = () => clock === expected;`,
    patch: `diff --git a/src/plugin/duration/index.js b/src/plugin/duration/index.js
index 5aaacee..5ddb8a2 100644
--- a/src/plugin/duration/index.js
+++ b/src/plugin/duration/index.js
@@ -60,5 +60,13 @@ const getNumberUnitFormat = (number, unit) => {
 class Duration {
   constructor(input, unit, locale) {
-    this.$d = {}
+    this.$d = {
+      years: 0,
+      months: 0,
+      days: 0,
+      hours: 0,
+      minutes: 0,
+      seconds: 0,
+      milliseconds: 0
+    }
     this.$l = locale
     if (input === undefined) {
`,
  },
  {
    name: "rxjs",
    version: "7.8.2",
    slug: "rxjs-buffers",
    file: "src/internal/operators/bufferToggle.ts",
    line: 77,
    project: "RxJS",
    title: "RxJS sent the same batch twice",
    summary:
      "A single recording collected the points 1 and 2. When the receiver sent a second stop signal, `bufferToggle` delivered the same two points again.",
    example:
      "A drawing app collects points between a start signal and a stop signal. Saving a stroke also stops the recorder. That second stop arrives while the app handles the stroke. The app gets two copies of the line from one start.",
    cause:
      "RxJS sent the points before it stopped listening for the next stop signal. It also waited for the subscription call to return before saving it. The patch creates the listener first and removes it before sending the batch.",
    action: "draw(false, true)",
    observation: "batches",
    actual: 2,
    expected: 1,
    invariant: "deliversOnce",
    property:
      "Node opens one buffer and sends one or two points. The receiver can send another stop signal while handling the result. The model checks that one start produces one batch.",
    trace: String.raw`State 1: <Initial predicate>
/\ batches = 0
/\ starts = 0

State 2: <draw(FALSE,TRUE)>
/\ batches = 2
/\ starts = 1`,
    states: 2,
    bundle: "node",
    entry: "src/index.ts",
    record: `import { Subject, bufferToggle } from "./module.js";

const results = [];
for (const points of [1, 2]) {
  for (const stopAgain of [false, true]) {
    const start = new Subject();
    const stop = new Subject();
    const pen = new Subject();
    const strokes = [];
    pen.pipe(bufferToggle(start, () => stop)).subscribe((line) => {
      strokes.push(line);
      if (stopAgain && strokes.length === 1) stop.next();
    });
    start.next();
    pen.next(1);
    if (points === 2) pen.next(2);
    stop.next();
    pen.complete();
    results.push(strokes.length);
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let batches = 0;
let starts = 0;

export const draw = (single: boolean, stopAgain: boolean) => {
  starts = 1;
  batches = outputs[(single ? 0 : 2) + (stopAgain ? 1 : 0)];
};

export const deliversOnce = () => batches === starts;`,
    patch: `diff --git a/src/internal/operators/bufferToggle.ts b/src/internal/operators/bufferToggle.ts
index fabefbc..a23cf67 100644
--- a/src/internal/operators/bufferToggle.ts
+++ b/src/internal/operators/bufferToggle.ts
@@ -1,3 +1,2 @@
-import { Subscription } from '../Subscription';
 import { OperatorFunction, ObservableInput } from '../types';
 import { operate } from '../util/lift';
@@ -64,16 +63,14 @@ export function bufferToggle<T, O>(
           const buffer: T[] = [];
           buffers.push(buffer);
-          // We use this composite subscription, so that
-          // when the closing notifier emits, we can tear it down.
-          const closingSubscription = new Subscription();
-
-          const emitBuffer = () => {
-            arrRemove(buffers, buffer);
-            subscriber.next(buffer);
-            closingSubscription.unsubscribe();
-          };
-
-          // The line below will add the subscription to the parent subscriber *and* the closing subscription.
-          closingSubscription.add(innerFrom(closingSelector(openValue)).subscribe(createOperatorSubscriber(subscriber, emitBuffer, noop)));
+          const closingSubscriber = createOperatorSubscriber(
+            subscriber,
+            () => {
+              arrRemove(buffers, buffer);
+              closingSubscriber.unsubscribe();
+              subscriber.next(buffer);
+            },
+            noop
+          );
+          innerFrom(closingSelector(openValue)).subscribe(closingSubscriber);
         },
         noop
`,
  },
  {
    name: "rxjs",
    version: "7.8.2",
    slug: "rxjs-throttle",
    file: "src/internal/operators/throttle.ts",
    line: 107,
    project: "RxJS",
    title: "RxJS dropped updates after the waiting period ended",
    summary:
      "A stream emitted 1, 2 and 3. The signal that let the next value through arrived immediately each time. `throttle` still delivered only 1.",
    example:
      "A chart can draw the next reading as soon as it gets a ready signal. A BehaviorSubject sends its current value when the chart subscribes. Even when that value arrives immediately, the chart misses the next two readings. A signal that also completes immediately lets all three through.",
    cause:
      "RxJS saved the subscription after it started listening. The ready signal arrived during that call and cleared the wait. When the call returned, RxJS put the still-open subscription back and kept waiting. The patch stores the listener before subscribing, so the signal can remove it.",
    action: "read(false, true)",
    observation: "readings",
    actual: "1",
    expected: "1,2,3",
    invariant: "passesEveryReading",
    property:
      "Node sends two or three readings. Each wait ends immediately, either with a signal that stays open or one that completes. The model checks that every reading gets through.",
    trace: String.raw`State 1: <Initial predicate>
/\ readings = ""
/\ expected = ""

State 2: <read(FALSE,TRUE)>
/\ readings = "1"
/\ expected = "1,2,3"`,
    states: 3,
    bundle: "node",
    entry: "src/index.ts",
    record: `import { BehaviorSubject, of, throttle } from "./module.js";

const results = [];
for (const longer of [false, true]) {
  for (const staysOpen of [false, true]) {
    const ready = staysOpen ? new BehaviorSubject(true) : of(true);
    const readings = [];
    const source = longer ? of(1, 2, 3) : of(1, 2);
    source.pipe(throttle(() => ready)).subscribe((value) => readings.push(value));
    results.push(readings.join(","));
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let readings = "";
let expected = "";

export const read = (shorter: boolean, staysOpen: boolean) => {
  readings = outputs[(shorter ? 0 : 2) + (staysOpen ? 1 : 0)];
  expected = shorter ? "1,2" : "1,2,3";
};

export const passesEveryReading = () => readings === expected;`,
    patch: `diff --git a/src/internal/operators/throttle.ts b/src/internal/operators/throttle.ts
index 8c53a1c..656d4df 100644
--- a/src/internal/operators/throttle.ts
+++ b/src/internal/operators/throttle.ts
@@ -104,6 +104,10 @@ export function throttle<T>(durationSelector: (value: T) => ObservableInput<any>
     };
\x20
-    const startThrottle = (value: T) =>
-      (throttled = innerFrom(durationSelector(value)).subscribe(createOperatorSubscriber(subscriber, endThrottling, cleanupThrottling)));
+    const startThrottle = (value: T) => {
+      const duration = innerFrom(durationSelector(value));
+      const listener = createOperatorSubscriber(subscriber, endThrottling, cleanupThrottling);
+      throttled = listener;
+      duration.subscribe(listener);
+    };
\x20
     const send = () => {
`,
  },
  {
    name: "zod",
    version: "4.6.7",
    slug: "zod-tuple",
    file: "packages/zod/src/v4/core/json-schema-processors.ts",
    line: 550,
    project: "Zod",
    title: "Zod exported an empty tuple that Ajv couldn't read",
    summary:
      "`z.tuple([])` accepts an empty list. Zod's default JSON Schema export for that tuple failed Ajv's check before it could read any list.",
    example:
      "A form builder exports a tuple with no fixed fields. Zod includes `prefixItems: []`. [JSON Schema 2020-12](https://json-schema.org/draft/2020-12/json-schema-core#section-10.3.1.1) requires at least one entry when that field is present. Ajv rejects the schema even if the tuple allows extra strings.",
    cause:
      "The exporter always wrote `prefixItems`, including when the list of fixed fields was empty. The patch omits the field in that case. The existing `items` rule still says whether the tuple allows additional entries.",
    action: "convert(false, false)",
    observation: "valid",
    actual: false,
    expected: true,
    invariant: "exportsValidSchema",
    property:
      "Node exports tuples with zero or one fixed field, with and without extra strings. The model checks that Ajv 8.20.0 accepts each exported schema.",
    trace: String.raw`State 1: <Initial predicate>
valid = TRUE

State 2: <convert(FALSE,FALSE)>
valid = FALSE`,
    states: 1,
    bundle: "browser",
    entry: "packages/zod/src/v4/index.ts",
    dependencies: ["ajv@8.20.0"],
    record: `import { string, toJSONSchema, tuple } from "./module.js";
import Ajv2020 from "ajv/dist/2020.js";

const results = [];
const ajv = new Ajv2020();
for (const fixed of [false, true]) {
  for (const extra of [false, true]) {
    const fields = fixed ? [string()] : [];
    const schema = extra ? tuple(fields, string()) : tuple(fields);
    results.push(ajv.validateSchema(toJSONSchema(schema)));
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let valid = true;

export const convert = (fixed: boolean, extra: boolean) => {
  valid = outputs[(fixed ? 2 : 0) + (extra ? 1 : 0)];
};

export const exportsValidSchema = () => valid;`,
    patch: `diff --git a/packages/zod/src/v4/core/json-schema-processors.ts b/packages/zod/src/v4/core/json-schema-processors.ts
index 69ec446..05835d7 100644
--- a/packages/zod/src/v4/core/json-schema-processors.ts
+++ b/packages/zod/src/v4/core/json-schema-processors.ts
@@ -548,5 +548,5 @@ export const tupleProcessor: Processor<schemas.$ZodTuple> = (schema, ctx, _json,
\x20
   if (ctx.target === "draft-2020-12") {
-    json.prefixItems = prefixItems;
+    if (prefixItems.length > 0) json.prefixItems = prefixItems;
     if (isClosed) {
       json.items = false;
`,
  },
  {
    name: "@tanstack/store",
    version: "0.11.3",
    slug: "tanstack-store",
    file: "packages/store/src/compare.ts",
    line: 88,
    project: "TanStack Store",
    title: "One order matched two different orders in TanStack Store",
    summary:
      "Two tea orders compared equal to one tea and one coffee. Reversing the arguments to `compareDeep` gave the opposite answer.",
    example:
      "A café keeps one object per order in a Set. Two customers can order the same drink, so two objects can both say tea. Replace the second tea with coffee. TanStack Store still says the set matches the original.",
    cause:
      "Both tea orders matched the first tea on the other side. The comparison never had to look at the coffee. The patch removes each match from the candidates. It tracks pairs on the current path so a failed comparison cannot count as a match later.",
    action: "checkOrders(true, false)",
    observation: "same",
    actual: true,
    expected: false,
    invariant: "countsEachOrder",
    property:
      "Node compares two sets of orders in both directions. The model checks the result. If either customer changes a drink, the two sets must differ.",
    trace: String.raw`State 1: <Initial predicate>
/\ same = TRUE
/\ changed = FALSE

State 2: <checkOrders(TRUE,FALSE)>
/\ same = TRUE
/\ changed = TRUE`,
    states: 2,
    bundle: "browser",
    record: `import { compareDeep } from "./module.js";

const results = [];
for (const replace of [false, true]) {
  const first = new Set([{ drink: "tea" }, { drink: "tea" }]);
  const next = new Set([{ drink: "tea" }, { drink: replace ? "coffee" : "tea" }]);
  results.push([compareDeep(first, next), compareDeep(next, first)]);
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let same = true;
let changed = false;

export const checkOrders = (replace: boolean, reverse: boolean) => {
  changed = replace;
  same = outputs[replace ? 1 : 0][reverse ? 1 : 0];
};

export const countsEachOrder = () => same === !changed;`,
    patch: `diff --git a/packages/store/src/compare.ts b/packages/store/src/compare.ts
index 2cc6a05..9ab3372 100644
--- a/packages/store/src/compare.ts
+++ b/packages/store/src/compare.ts
@@ -37,7 +37,19 @@ function _evaluate<T>(
     }
\x20
-    seenB.add(objB as object)
+    seenB.add(objB)
+    const result = compareObjects(objA, objB, config, seen)
+    seenB.delete(objB)
+    return result
   }
\x20
+  return compareObjects(objA, objB, config, seen)
+}
+
+function compareObjects<T extends object>(
+  objA: T,
+  objB: T,
+  config: { mode: 'shallow' | 'deep' },
+  seen: WeakMap<object, WeakSet<object>>,
+): boolean {
   // guards against runtime cross type evaluation
   if (Object.getPrototypeOf(objA) !== Object.getPrototypeOf(objB)) {
@@ -85,7 +97,11 @@ function _evaluate<T>(
\x20
     if (config.mode === 'deep') {
-      for (const v of objA) {
-        if (![...objB].some((bv) => _evaluate(v, bv, config, seen)))
-          return false
+      const remaining = [...objB]
+      for (const value of objA) {
+        const index = remaining.findIndex((other) =>
+          _evaluate(value, other, config, seen),
+        )
+        if (index < 0) return false
+        remaining.splice(index, 1)
       }
     }
`,
  },
  {
    name: "@tanstack/store",
    version: "0.11.3",
    slug: "store-seats",
    file: "packages/store/src/compare.ts",
    line: 122,
    project: "TanStack Store",
    title: "Adding an empty seat went unnoticed in TanStack Store",
    summary:
      "A row had two seats. Increasing the array length to three added an empty seat. All three comparison functions said the row was unchanged.",
    example:
      "A seating plan uses an array with one slot per seat. A name appears only when someone books a seat. The first seat belongs to Jo. Add a third seat at the end. A view that relies on `compareDeep` still sees the two-seat plan as equal to the new one.",
    cause:
      "The comparison used the list of present keys. An empty slot adds to the length but has no key. The patch compares array lengths before comparing the keys and values.",
    action: "setSeats(true, true)",
    observation: "equal",
    actual: "true,true,true",
    expected: "false,false,false",
    invariant: "seesCapacity",
    property:
      "Node compares a pair of seat rows with and without a booking. The model checks that `shallow`, `compareShallow` and `compareDeep` all notice a change in capacity.",
    trace: String.raw`State 1: <Initial predicate>
/\ equal = ""
/\ expected = ""

State 2: <setSeats(FALSE,TRUE)>
/\ equal = "true,true,true"
/\ expected = "false,false,false"`,
    states: 3,
    bundle: "browser",
    entry: "packages/store/src/index.ts",
    record: `import { shallow, compareShallow, compareDeep } from "./module.js";

const results = [];
for (const booked of [false, true]) {
  for (const expand of [false, true]) {
    const row = new Array(2);
    if (booked) row[0] = "Jo";
    const next = row.slice();
    if (expand) next.length = 3;
    results.push([shallow, compareShallow, compareDeep]
      .map((compare) => compare(row, next)).join(","));
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let equal = "";
let expected = "";

export const setSeats = (booked: boolean, expand: boolean) => {
  equal = outputs[(booked ? 2 : 0) + (expand ? 1 : 0)];
  expected = expand ? "false,false,false" : "true,true,true";
};

export const seesCapacity = () => equal === expected;`,
    patch: `diff --git a/packages/store/src/compare.ts b/packages/store/src/compare.ts
index 2cc6a05..6fe3778 100644
--- a/packages/store/src/compare.ts
+++ b/packages/store/src/compare.ts
@@ -120,4 +120,8 @@ function _evaluate<T>(
   }
\x20
+  if (Array.isArray(objA) && Array.isArray(objB) && objA.length !== objB.length) {
+    return false
+  }
+
   const keysA = getOwnKeys(objA as object)
   const keysB = getOwnKeys(objB as object)
diff --git a/packages/store/src/shallow.ts b/packages/store/src/shallow.ts
index 75ff163..e5a45b8 100644
--- a/packages/store/src/shallow.ts
+++ b/packages/store/src/shallow.ts
@@ -34,4 +34,8 @@ export function shallow<T>(objA: T, objB: T) {
   }
\x20
+  if (Array.isArray(objA) && Array.isArray(objB) && objA.length !== objB.length) {
+    return false
+  }
+
   const keysA = getOwnKeys(objA)
   if (keysA.length !== getOwnKeys(objB).length) {
`,
  },
  {
    name: "@tanstack/store",
    version: "0.11.3",
    slug: "store-types",
    file: "packages/store/src/shallow.ts",
    line: 15,
    project: "TanStack Store",
    title: "A shopping list compared equal to a price list",
    summary:
      "TanStack Store's `shallow` treated a Set of groceries and a Map of prices as equal, even when their contents had nothing in common.",
    example:
      "A shopping list holds a set of names. The price list maps each name to an amount. A view switches from one to the other. The comparison reports no change, even for a set with two items and a map with only one.",
    cause:
      "The comparison handled two sets or two maps. With one of each it compared ordinary object keys. Neither collection stores its entries as object keys. The patch checks the prototypes first, as the package's `compareShallow` already does.",
    action: "compare(true, false)",
    observation: "same",
    actual: true,
    expected: false,
    invariant: "distinguishesKinds",
    property:
      "The model compares one map with a second map or a set, in both directions. A set and a map must compare unequal.",
    trace: String.raw`State 1: <Initial predicate>
/\ same = TRUE
/\ changed = FALSE

State 2: <compare(TRUE,FALSE)>
/\ same = TRUE
/\ changed = TRUE`,
    states: 2,
    bundle: "browser",
    model: `import { shallow } from "./module.js";

let same = true;
let changed = false;

export const compare = (switchKind: boolean, reverse: boolean) => {
  const prices = new Map([["tea", 4]]);
  const other = switchKind ? new Set(["milk", "bread"]) : new Map(prices);
  same = reverse ? shallow(other, prices) : shallow(prices, other);
  changed = switchKind;
};

export const distinguishesKinds = () => same === !changed;`,
    patch: `diff --git a/packages/store/src/shallow.ts b/packages/store/src/shallow.ts
index 75ff163..3fad56b 100644
--- a/packages/store/src/shallow.ts
+++ b/packages/store/src/shallow.ts
@@ -13,4 +13,8 @@ export function shallow<T>(objA: T, objB: T) {
   }
\x20
+  if (Object.getPrototypeOf(objA) !== Object.getPrototypeOf(objB)) {
+    return false
+  }
+
   if (objA instanceof Map && objB instanceof Map) {
     if (objA.size !== objB.size) return false
`,
  },
  {
    name: "dayjs",
    version: "1.11.23",
    slug: "dayjs-epoch",
    file: "src/plugin/advancedFormat/index.js",
    line: 37,
    project: "Day.js",
    title: "Changing the display offset changed the Unix timestamp",
    summary:
      "At the Unix epoch, `format('X')` printed 7200 with a two-hour offset. The same Day.js object returned zero from `unix()`.",
    example:
      "An event starts at midnight UTC on January 1, 1970. A calendar shows 2 a.m. to someone two hours ahead. The instant is still zero seconds after the epoch. Exporting the timestamp with the AdvancedFormat plugin added those two hours again.",
    cause:
      "The formatter read the internal Date that Day.js shifts to display local time. The patch asks `unix()` for seconds and `valueOf()` for milliseconds. Both methods account for the display offset.",
    action: "display(false, false)",
    observation: "stamp",
    actual: "7200",
    expected: "0",
    invariant: "keepsInstant",
    property:
      "Node displays the Unix epoch at UTC+2 and UTC−5. The model checks that seconds and milliseconds since the epoch both stay at zero.",
    trace: String.raw`State 1: <Initial predicate>
stamp = "0"

State 2: <display(FALSE,FALSE)>
stamp = "7200"`,
    states: 1,
    bundle: "browser",
    dependencies: ["dayjs@1.11.23"],
    record: `import advancedFormat from "./module.js";
import dayjs from "dayjs";
import utc from "dayjs/plugin/utc.js";

dayjs.extend(utc);
dayjs.extend(advancedFormat);
const results = [];
for (const offset of [2, -5]) {
  const date = dayjs(0).utcOffset(offset);
  results.push(date.format("X"), date.format("x"));
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let stamp = "0";

export const display = (west: boolean, milliseconds: boolean) => {
  stamp = outputs[(west ? 2 : 0) + (milliseconds ? 1 : 0)];
};

export const keepsInstant = () => stamp === "0";`,
    patch: `diff --git a/src/plugin/advancedFormat/index.js b/src/plugin/advancedFormat/index.js
index 7794af9..c06d5c2 100644
--- a/src/plugin/advancedFormat/index.js
+++ b/src/plugin/advancedFormat/index.js
@@ -35,7 +35,7 @@ export default (o, c) => { // locale needed later
           return utils.s(String(this.$H === 0 ? 24 : this.$H), match === 'k' ? 1 : 2, '0')
         case 'X':
-          return Math.floor(this.$d.getTime() / 1000)
+          return this.unix()
         case 'x':
-          return this.$d.getTime()
+          return this.valueOf()
         case 'z':
           return \`[\${this.offsetName()}]\`
`,
  },
  {
    name: "xstate",
    version: "5.33.5",
    file: "packages/core/src/mapState.ts",
    line: 78,
    project: "XState",
    title: "XState put a general label ahead of a more specific one",
    summary:
      "A music player showed `Player` instead of `Muted`. Changing the order of two parallel states changed the first label.",
    example:
      "A player tracks playback and sound in parallel. The interface takes the first label from `mapState()`, which promises the most specific match first. With playback first in the definition, the root label `Player` came before `Muted`. Putting sound first gave `Muted` for the same settings.",
    cause:
      "XState walked up to the root after visiting the first active branch. It ran the root mapper before it reached the second branch. The patch sorts a copy of the active nodes by depth. It runs the most specific mappers first and leaves the snapshot untouched.",
    action: "display(false, true)",
    observation: "label",
    actual: "Player",
    expected: "Muted",
    invariant: "showsMute",
    property:
      "Node tries both branch orders, with and without a root label. The sound stays muted in all four cases. The first label should always be `Muted`.",
    trace: String.raw`State 1: <Initial predicate>
label = "Muted"

State 2: <display(FALSE,TRUE)>
label = "Player"`,
    states: 1,
    bundle: "browser",
    entry: "packages/core/src/index.ts",
    record: `import { createActor, createMachine, mapState } from "./module.js";

const playback = { initial: "playing", states: { playing: {} } };
const sound = { initial: "muted", states: { muted: {} } };
const results = [];
for (const states of [{ playback, sound }, { sound, playback }]) {
  const machine = createMachine({ type: "parallel", states });
  const snapshot = createActor(machine).getSnapshot();
  for (const showPlayer of [false, true]) {
    const labels = mapState(snapshot, {
      map: showPlayer ? () => "Player" : undefined,
      states: { sound: { states: { muted: { map: () => "Muted" } } } },
    });
    results.push(labels[0].result);
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let label = "Muted";

export const display = (soundFirst: boolean, showPlayer: boolean) => {
  label = outputs[(soundFirst ? 2 : 0) + (showPlayer ? 1 : 0)];
};

export const showsMute = () => label === "Muted";`,
    patch: `diff --git a/packages/core/src/mapState.ts b/packages/core/src/mapState.ts
index a584b2f..e90180d 100644
--- a/packages/core/src/mapState.ts
+++ b/packages/core/src/mapState.ts
@@ -1,4 +1,3 @@
 import { MachineSnapshot } from './State.ts';
-import { isAtomicStateNode } from './stateUtils.ts';
 import { AnyMachineSnapshot, AnyStateNode, StateSchema } from './types.ts';
\x20
@@ -74,17 +73,12 @@ export function mapState<T extends AnyMachineSnapshot, TResult>(
   };
\x20
-  const visited = new Set<AnyStateNode>();
+  const active = snapshot.nodes
+    .slice()
+    .sort((first, second) => second.path.length - first.path.length);
\x20
-  for (const atomicNode of snapshot.nodes.filter(isAtomicStateNode)) {
-    let current: AnyStateNode | undefined = atomicNode;
-    while (current && !visited.has(current)) {
-      visited.add(current);
-
-      const nodeMapper = findMapper(mapper, current.path);
-      if (nodeMapper?.map) {
-        results.push({ stateNode: current, result: nodeMapper.map(snapshot) });
-      }
-
-      current = current.parent;
+  for (const stateNode of active) {
+    const nodeMapper = findMapper(mapper, stateNode.path);
+    if (nodeMapper?.map) {
+      results.push({ stateNode, result: nodeMapper.map(snapshot) });
     }
   }
`,
  },
  {
    name: "zustand",
    version: "5.1.0",
    slug: "zustand-symbols",
    file: "src/vanilla/shallow.ts",
    line: 71,
    project: "Zustand",
    title: "Zustand missed a new score under a symbol key",
    summary:
      "A scoreboard stored a score under a symbol. Changing the score from one to two left the two snapshots equal according to `shallow()`.",
    example:
      "A scoreboard gives each plugin its own key. The score is a number on the top level of a plain object. [Zustand's comparison](https://zustand.docs.pmnd.rs/reference/apis/shallow) noticed a change from one to two with a string key. With an enumerable symbol key, it reported that the snapshots matched. A selector using `useShallow()` could keep the old score.",
    cause:
      "`Object.entries()` skips symbol keys. The patch reads the object's own keys with `Reflect.ownKeys()` and keeps the enumerable ones. The existing comparison then checks both string and symbol keys.",
    action: "compare(true, true)",
    observation: "matches",
    actual: true,
    expected: false,
    invariant: "seesScore",
    property:
      "Node compares two snapshots with a string or a symbol as the score key. The model expects them to match exactly when both scores are one.",
    trace: String.raw`State 1: <Initial predicate>
/\ matches = TRUE
/\ didChange = FALSE

State 2: <compare(TRUE,TRUE)>
/\ matches = TRUE
/\ didChange = TRUE`,
    states: 2,
    bundle: "browser",
    record: `import { shallow } from "./module.js";

const results = [];
for (const key of ["score", Symbol("score")]) {
  const first = { team: "Red", [key]: 1 };
  for (const score of [1, 2]) {
    results.push(shallow(first, { team: "Red", [key]: score }));
  }
}
console.log(JSON.stringify(results));`,
    model: `import { outputs } from "./outputs.ts";

let matches = true;
let didChange = false;

export const compare = (useSymbol: boolean, addPoint: boolean) => {
  didChange = addPoint;
  matches = outputs[(useSymbol ? 2 : 0) + (addPoint ? 1 : 0)];
};

export const seesScore = () => matches !== didChange;`,
    patch: `diff --git a/src/vanilla/shallow.ts b/src/vanilla/shallow.ts
index 2621ef8..1d382b2 100644
--- a/src/vanilla/shallow.ts
+++ b/src/vanilla/shallow.ts
@@ -68,7 +68,11 @@ export function shallow<T>(valueA: T, valueB: T): boolean {
   }
   // assume plain objects
+  const entries = (value: object): [PropertyKey, unknown][] =>
+    Reflect.ownKeys(value)
+      .filter((key) => Object.prototype.propertyIsEnumerable.call(value, key))
+      .map((key) => [key, Reflect.get(value, key)])
   return compareEntries(
-    { entries: () => Object.entries(valueA) },
-    { entries: () => Object.entries(valueB) },
+    { entries: () => entries(valueA) },
+    { entries: () => entries(valueB) },
   )
 }
`,
  },
  {
    name: "path-to-regexp",
    version: "9.0.0",
    file: "src/index.ts",
    line: 406,
    project: "Path-to-Regexp",
    title: "A malformed percent escape threw during routing",
    summary:
      "A path with an invalid percent escape made `match` throw instead of return a match or `false`.",
    example:
      "A request for `/%` made `match('/:id')` throw `URIError`. Route matching handles untrusted request paths, so a scanner can turn a normal miss into an exception.",
    cause:
      "The fix decodes a parameter with a helper that keeps the raw text when `decodeURIComponent` rejects it.",
    action: 'matchPath("/%")',
    observation: "threw",
    actual: true,
    expected: false,
    invariant: "handlesBadEncoding",
    property:
      "`matchPath` matches a path with three encodings, including two invalid ones. `handlesBadEncoding` requires each call to return without throwing.",
    trace: String.raw`State 1: <Initial predicate>
/\ threw = FALSE
/\ params = ""

State 2: <matchPath("/%")>
/\ threw = TRUE
/\ params = ""`,
    states: 4,
    bundle: "node",
    model: `import { match } from "./module.js";

let threw = false;
let params = "";

export const matchPath = (input: "/%" | "/%ZZ" | "/ok") => {
  threw = false;
  try {
    params = JSON.stringify(match("/:id")(input));
  } catch {
    threw = true;
  }
};

export const handlesBadEncoding = () => !threw;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index 5f0674a..3112ccc 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -396,6 +396,14 @@ export type MatchFunction<P extends ParamData> = (path: string) => Match<P>;
  */
 export type Path = string | TokenData;
\x20
+function tryDecode(value: string): string {
+  try {
+    return decodeURIComponent(value);
+  } catch {
+    return value;
+  }
+}
+
 /**
  * Transform a path into a match function.
  */
@@ -403,7 +411,7 @@ export function match<P extends ParamData>(
   path: Path | Path[],
   options: MatchOptions & ParseOptions = {},
 ): MatchFunction<P> {
-  const { decode = decodeURIComponent, delimiter = DEFAULT_DELIMITER } =
+  const { decode = tryDecode, delimiter = DEFAULT_DELIMITER } =
     options;
   const { regexp, keys } = pathToRegexp(path, options);
\x20
`,
  },
  {
    name: "next",
    version: "16.5.1",
    file: "packages/next/src/shared/lib/get-hostname.ts",
    line: 17,
    project: "Next.js",
    title: "An IPv6 Host header lost its address",
    summary:
      "`getHostname` read `[::1]:3000` as `[`, so host-based lookups saw a bracket instead of the address.",
    example:
      "A request to an IPv6 address sends `Host: [::1]:3000`. The helper split the header at the first colon, which is inside the brackets. Domain-locale selection and route-module lookups then received `[`.",
    cause: "The fix keeps the bracketed address when the header starts with `[`.",
    action: "parseHost(true)",
    observation: "hostname",
    actual: "[",
    expected: "[::1]",
    invariant: "keepsBrackets",
    property:
      "`parseHost` reads one IPv4 host and one IPv6 host, each with a port. `keepsBrackets` requires an IPv6 result to keep both brackets.",
    trace: String.raw`State 1: <Initial predicate>
/\ isIpv6 = FALSE
/\ hostname = ""

State 2: <parseHost(TRUE)>
/\ isIpv6 = TRUE
/\ hostname = "["`,
    states: 3,
    bundle: "node",
    model: `import { getHostname } from "./module.js";

let isIpv6 = false;
let hostname = "";

export const parseHost = (ipv6: boolean) => {
  isIpv6 = ipv6;
  hostname = getHostname({}, { host: ipv6 ? "[::1]:3000" : "example.com:3000" }) ?? "";
};

export const keepsBrackets = () => !isIpv6 || (hostname.startsWith("[") && hostname.endsWith("]"));`,
    patch: `diff --git a/packages/next/src/shared/lib/get-hostname.ts b/packages/next/src/shared/lib/get-hostname.ts
index e9beb51..f08983a 100644
--- a/packages/next/src/shared/lib/get-hostname.ts
+++ b/packages/next/src/shared/lib/get-hostname.ts
@@ -14,7 +14,10 @@ export function getHostname(
   // hostname.
   let hostname: string
   if (headers?.host && !Array.isArray(headers.host)) {
-    hostname = headers.host.toString().split(':', 1)[0]
+    const host = headers.host.toString()
+    hostname = host.startsWith('[')
+      ? host.slice(0, host.indexOf(']') + 1)
+      : host.split(':', 1)[0]
   } else if (parsed.hostname) {
     hostname = parsed.hostname
   } else return
`,
  },
  {
    name: "next",
    version: "16.5.1",
    slug: "next-remote-pattern",
    file: "packages/next/src/shared/lib/match-remote-pattern.ts",
    line: 24,
    project: "Next.js",
    title: "An uppercase remote pattern rejected its own host",
    summary: "A remote pattern with `Example.com` did not match `https://example.com`.",
    example:
      "DNS names are case-insensitive, and the URL parser lowercases them. The pattern reached picomatch as written, so `Example.com` produced a case-sensitive regular expression and every image from that host was rejected.",
    cause: "The fix lowercases the pattern hostname before compiling it.",
    action: "matchHost(true)",
    observation: "matches",
    actual: false,
    expected: true,
    invariant: "ignoresCase",
    property:
      "`matchHost` matches the same host through a lowercase pattern and an uppercase pattern. `ignoresCase` requires both calls to match.",
    trace: String.raw`State 1: <Initial predicate>
matches = TRUE

State 2: <matchHost(TRUE)>
matches = FALSE`,
    states: 2,
    dependencies: ["next@16.5.1"],
    bundle: "node",
    model: `import { matchRemotePattern } from "./module.js";

let matches = true;

export const matchHost = (isUppercase: boolean) => {
  const pattern = { hostname: isUppercase ? "Example.com" : "example.com" };
  const url = {
    protocol: "https:",
    port: "",
    hostname: "example.com",
    search: "",
    pathname: "/logo.png",
  };
  matches = matchRemotePattern(pattern, url);
};

export const ignoresCase = () => matches;`,
    patch: `diff --git a/packages/next/src/shared/lib/match-remote-pattern.ts b/packages/next/src/shared/lib/match-remote-pattern.ts
index 657d8224..1b50b629 100644
--- a/packages/next/src/shared/lib/match-remote-pattern.ts
+++ b/packages/next/src/shared/lib/match-remote-pattern.ts
@@ -22,7 +22,7 @@ export function matchRemotePattern(
       \`Pattern should define hostname but found\\n\${JSON.stringify(pattern)}\`
     )
   } else {
-    if (!makeRe(pattern.hostname).test(url.hostname)) {
+    if (!makeRe(pattern.hostname.toLowerCase()).test(url.hostname)) {
       return false
     }
   }
`,
  },
  {
    name: "nanoid",
    version: "6.0.2",
    file: "index.js",
    line: 30,
    project: "Nano ID",
    title: "An empty alphabet made Nano ID spin forever",
    summary:
      "`customAlphabet('', 5)()` never returned because the rejection loop had no character to append.",
    example:
      "An alphabet that comes from configuration can be empty. `customRandom` divides by the alphabet length, so the cutoff became `NaN`. Every fill produced no accepted byte, and the `while (true)` loop never ended. A request that generated an ID hung the process.",
    cause:
      "The fix rejects an empty alphabet when the generator is created, before any call can loop.",
    action: "makeGenerator(true)",
    observation: "threw",
    actual: false,
    expected: true,
    invariant: "rejectsEmptyAlphabet",
    property:
      "`makeGenerator` creates a generator with an empty alphabet and with `ab`. `rejectsEmptyAlphabet` requires the empty case to throw, because calling the returned function never fills an ID.",
    trace: String.raw`State 1: <Initial predicate>
/\ isEmpty = FALSE
/\ threw = FALSE

State 2: <makeGenerator(TRUE)>
/\ isEmpty = TRUE
/\ threw = FALSE`,
    states: 2,
    bundle: "node",
    model: `import { customRandom } from "./module.js";

let isEmpty = false;
let threw = false;

export const makeGenerator = (emptyAlphabet: boolean) => {
  isEmpty = emptyAlphabet;
  threw = false;
  try {
    customRandom(emptyAlphabet ? "" : "ab", 5, (size: number) => new Uint8Array(size));
  } catch {
    threw = true;
  }
};

export const rejectsEmptyAlphabet = () => !isEmpty || threw;`,
    patch: `diff --git a/index.js b/index.js
index 7b1ace7..13a4eba 100644
--- a/index.js
+++ b/index.js
@@ -27,6 +27,10 @@ export function random(bytes) {
 }
 
 export function customRandom(alphabet, defaultSize, getRandom) {
+  if (!alphabet.length) {
+    throw new RangeError('Alphabet must contain at least one character')
+  }
+
   // Random bytes are 0-255. \`random % alphabet.length\` can waste
   // that entropy by making some symbols more likely.
   //
@@ -44,6 +48,7 @@ export function customRandom(alphabet, defaultSize, getRandom) {
     let mask = alphabet.length - 1
 
     return (size = defaultSize) => {
+      if (Number.isNaN(size)) throw new RangeError('Wrong ID size')
       if (!size) return ''
       let id = ''
       while (true) {
@@ -61,6 +66,7 @@ export function customRandom(alphabet, defaultSize, getRandom) {
   }
 
   return (size = defaultSize) => {
+    if (Number.isNaN(size)) throw new RangeError('Wrong ID size')
     if (!size) return ''
     let id = ''
     // Secure random calls are expensive because system calls
@@ -131,6 +137,7 @@ export function customAlphabet(alphabet, defaultSize = 21) {
   let poolNext = 0
 
   return (size = defaultSize) => {
+    if (Number.isNaN(size)) throw new RangeError('Wrong ID size')
     // \`|=\` convert \`size\` to number to prevent \`valueOf\` abusing
     // and pool offset pollution
     size |= 0
`,
  },
  {
    name: "nanoid",
    version: "6.0.2",
    slug: "nanoid-size",
    file: "index.js",
    line: 51,
    project: "Nano ID",
    title: "A NaN size produced an empty ID",
    summary: "`customAlphabet('ab', NaN)()` returned `''`, so every request shared one ID.",
    example:
      "A size that comes from `parseInt` or a broken calculation can be `NaN`. `size |= 0` turned it into `0`, and the generator returned the empty string. Two empty IDs collide, so a dedupe or session key stops being unique.",
    cause: "The fix rejects a `NaN` size instead of coercing it to zero.",
    action: "generate(true)",
    observation: "threw",
    actual: false,
    expected: true,
    invariant: "rejectsInvalidSize",
    property:
      "`generate` asks for four characters and for a `NaN` count. `rejectsInvalidSize` requires the `NaN` call to throw rather than return an empty ID.",
    trace: String.raw`State 1: <Initial predicate>
/\ isInvalid = FALSE
/\ threw = FALSE

State 2: <generate(TRUE)>
/\ isInvalid = TRUE
/\ threw = FALSE`,
    states: 2,
    bundle: "node",
    model: `import { customRandom } from "./module.js";

let isInvalid = false;
let threw = false;

export const generate = (invalidSize: boolean) => {
  isInvalid = invalidSize;
  threw = false;
  const generator = customRandom("ab", invalidSize ? NaN : 4, (size: number) => {
    const bytes = new Uint8Array(size);
    for (let index = 0; index < size; index++) bytes[index] = index;
    return bytes;
  });
  try {
    generator();
  } catch {
    threw = true;
  }
};

export const rejectsInvalidSize = () => !isInvalid || threw;`,
    patch: `diff --git a/index.js b/index.js
index 7b1ace7..13a4eba 100644
--- a/index.js
+++ b/index.js
@@ -27,6 +27,10 @@ export function random(bytes) {
 }
 
 export function customRandom(alphabet, defaultSize, getRandom) {
+  if (!alphabet.length) {
+    throw new RangeError('Alphabet must contain at least one character')
+  }
+
   // Random bytes are 0-255. \`random % alphabet.length\` can waste
   // that entropy by making some symbols more likely.
   //
@@ -44,6 +48,7 @@ export function customRandom(alphabet, defaultSize, getRandom) {
     let mask = alphabet.length - 1
 
     return (size = defaultSize) => {
+      if (Number.isNaN(size)) throw new RangeError('Wrong ID size')
       if (!size) return ''
       let id = ''
       while (true) {
@@ -61,6 +66,7 @@ export function customRandom(alphabet, defaultSize, getRandom) {
   }
 
   return (size = defaultSize) => {
+    if (Number.isNaN(size)) throw new RangeError('Wrong ID size')
     if (!size) return ''
     let id = ''
     // Secure random calls are expensive because system calls
@@ -131,6 +137,7 @@ export function customAlphabet(alphabet, defaultSize = 21) {
   let poolNext = 0
 
   return (size = defaultSize) => {
+    if (Number.isNaN(size)) throw new RangeError('Wrong ID size')
     // \`|=\` convert \`size\` to number to prevent \`valueOf\` abusing
     // and pool offset pollution
     size |= 0
`,
  },
  {
    name: "cookie",
    version: "2.0.2",
    slug: "cookie-max-age",
    file: "src/index.ts",
    line: 440,
    project: "cookie",
    title: "An oversized Max-Age produced a cookie its own serializer rejected",
    summary:
      "`parseSetCookie` read `Max-Age=999999999999999999999` as `1e21`, and `stringifySetCookie` then threw.",
    example:
      "A header with a 21-digit Max-Age parsed into a cookie whose `maxAge` was `1e21`. Echoing that cookie back threw `TypeError: cookie maxAge is invalid`. A proxy that parses and reserializes `Set-Cookie` turned a valid response into a server error.",
    cause:
      "The fix clamps a parsed Max-Age to `Number.MAX_SAFE_INTEGER`, which keeps the far-future meaning and stays serializable.",
    action: "roundTrip(true)",
    observation: "threw",
    actual: true,
    expected: false,
    invariant: "reserializes",
    property:
      "`roundTrip` parses a normal Max-Age and an oversized one, then serializes each result. `reserializes` requires neither call to throw.",
    trace: String.raw`State 1: <Initial predicate>
/\ threw = FALSE
/\ tested = FALSE

State 2: <roundTrip(TRUE)>
/\ threw = TRUE
/\ tested = TRUE`,
    states: 2,
    bundle: "node",
    model: `import { parseSetCookie, stringifySetCookie } from "./module.js";

let threw = false;
let tested = false;

export const roundTrip = (isHuge: boolean) => {
  tested = true;
  threw = false;
  const cookie = parseSetCookie(
    isHuge ? "a=b; Max-Age=999999999999999999999" : "a=b; Max-Age=10",
  );
  try {
    stringifySetCookie({ name: cookie.name, value: cookie.value, maxAge: cookie.maxAge });
  } catch {
    threw = true;
  }
};

export const reserializes = () => !tested || !threw;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index 005b07d..e9d949c 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -437,7 +437,15 @@ export function parseSetCookie(str: string, options?: ParseOptions): SetCookie {
         setCookie.path = val;
         break;
       case "max-age":
-        if (val && maxAgeRegExp.test(val)) setCookie.maxAge = Number(val);
+        if (val && maxAgeRegExp.test(val)) {
+          const maxAge = Number(val);
+          setCookie.maxAge =
+            maxAge > Number.MAX_SAFE_INTEGER
+              ? Number.MAX_SAFE_INTEGER
+              : maxAge < -Number.MAX_SAFE_INTEGER
+                ? -Number.MAX_SAFE_INTEGER
+                : maxAge;
+        }
         break;
       case "expires":
         if (!val) break;
`,
  },
  {
    name: "cookie",
    version: "2.0.2",
    slug: "cookie-name",
    file: "src/index.ts",
    line: 133,
    project: "cookie",
    title: "A cookie name with a space broke the header round trip",
    summary: "`parseCookie` accepted `a b=c`, and `stringifyCookie` then threw on the same name.",
    example:
      "A Cookie header with a space in a name parsed into `{ 'a b': 'c' }`. Passing that object to `stringifyCookie` threw `TypeError: cookie name is invalid: a b`. A gateway that parses and re-emits cookies failed on a header the parser had accepted.",
    cause:
      "The fix skips a pair whose name is not an RFC 6265 token, so the parser cannot produce a name the serializer rejects.",
    action: "roundTrip(true)",
    observation: "threw",
    actual: true,
    expected: false,
    invariant: "reserializes",
    property:
      "`roundTrip` parses a header with a valid pair and with an invalid name, then serializes each result. `reserializes` requires neither call to throw.",
    trace: String.raw`State 1: <Initial predicate>
/\ threw = FALSE
/\ tested = FALSE

State 2: <roundTrip(TRUE)>
/\ threw = TRUE
/\ tested = TRUE`,
    states: 2,
    bundle: "node",
    model: `import { parseCookie, stringifyCookie } from "./module.js";

let threw = false;
let tested = false;

export const roundTrip = (isInvalid: boolean) => {
  tested = true;
  threw = false;
  const parsed = parseCookie(isInvalid ? "a b=c; good=1" : "good=1");
  try {
    stringifyCookie(parsed);
  } catch {
    threw = true;
  }
};

export const reserializes = () => !tested || !threw;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index 005b07d..b01e9e9 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -132,6 +132,11 @@ export function parseCookie(str: string, options?: ParseOptions): Cookies {
\x20
     const key = valueSlice(str, index, eqIdx);
\x20
+    if (!cookieNameRegExp.test(key)) {
+      index = endIdx + 1;
+      continue;
+    }
+
     // only assign once
     if (obj[key] === undefined) {
       obj[key] = dec(valueSlice(str, eqIdx + 1, endIdx));
`,
  },
  {
    name: "tough-cookie",
    version: "6.1.0",
    file: "lib/cookie/cookie.ts",
    line: 749,
    project: "tough-cookie",
    title: "A cookie value with a semicolon injected attributes",
    summary:
      "`Cookie#toString` wrote a value unescaped, so `; Secure` in the value became the Secure attribute.",
    example:
      "A cookie with value `abc; Secure` serialized as `session=abc; Secure; Domain=example.com; Path=/`. Reparsing gave value `abc` with `Secure` set. A value that comes from user input could add or change attributes, and a newline in the value fails Node's header check.",
    cause:
      "The fix rejects a value outside RFC 6265's cookie-octet set before writing it, as the library already does for names in `validate()`.",
    action: "serialize()",
    observation: "threw",
    actual: false,
    expected: true,
    invariant: "rejectsUnsafeValue",
    property:
      "Node records whether serializing a value with `; Secure` throws, and what reparsing the header produced. The model reads the recorded flag, and `rejectsUnsafeValue` requires the unsafe value to be rejected.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ threw = FALSE

State 2: <serialize>
/\ tested = TRUE
/\ threw = FALSE`,
    states: 2,
    dependencies: ["tldts@7.6.8"],
    bundle: "node",
    record: `import { Cookie } from "./module.js";

const cookie = new Cookie({
  key: "session",
  value: "abc; Secure",
  domain: "example.com",
  path: "/",
});

let threw = false;
let value = "";
let secure = false;
try {
  const header = cookie.toString();
  const parsed = Cookie.parse(header);
  value = parsed.value;
  secure = Boolean(parsed.secure);
} catch {
  threw = true;
}
console.log(JSON.stringify({ throws: threw, value, secure }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let threw = false;

export const serialize = () => {
  tested = true;
  threw = outputs.throws;
};

export const rejectsUnsafeValue = () => !tested || threw;`,
    patch: `diff --git a/lib/cookie/cookie.ts b/lib/cookie/cookie.ts
index 100402f..c8129ea 100644
--- a/lib/cookie/cookie.ts
+++ b/lib/cookie/cookie.ts
@@ -747,6 +747,9 @@ export class Cookie {
    */
   cookieString(): string {
     const val = this.value || ''
+    if (val && !COOKIE_OCTETS.test(val)) {
+      throw new TypeError(\`Invalid cookie value: \${val}\`)
+    }
     if (this.key) {
       return \`\${this.key}=\${val}\`
     }
`,
  },
  {
    name: "next",
    version: "16.5.1",
    slug: "next-host-condition",
    file: "packages/next/src/shared/lib/router/utils/prepare-destination.ts",
    line: 84,
    project: "Next.js",
    title: "An IPv6 host skipped a host-gated route",
    summary:
      "`matchHas` read `Host: [::1]:3000` as `[`, so a route with a host condition did not match an IPv6 request.",
    example:
      "A rewrite or middleware matcher can require `has: [{ type: 'host', value: '...' }]`. For an IPv6 request the helper split the header at the first colon inside the brackets and produced `[`. The host condition failed, so the gated route or middleware did not run for IPv6 clients.",
    cause: "The fix keeps a bracketed IPv6 address whole, then removes its port.",
    action: "checkHost(true)",
    observation: "matched",
    actual: false,
    expected: true,
    invariant: "matchesHost",
    property:
      "`checkHost` evaluates a host condition for an IPv4 host and an IPv6 host. `matchesHost` requires the IPv6 request to satisfy the same host condition.",
    trace: String.raw`State 1: <Initial predicate>
/\ isIpv6 = FALSE
/\ matched = TRUE

State 2: <checkHost(TRUE)>
/\ isIpv6 = TRUE
/\ matched = FALSE`,
    states: 3,
    dependencies: ["next@16.5.1"],
    bundle: "browser",
    model: `import { matchHas } from "./module.js";

let isIpv6 = false;
let matched = true;

export const checkHost = (ipv6: boolean) => {
  isIpv6 = ipv6;
  const request = {
    headers: { host: ipv6 ? "[::1]:3000" : "example.com:3000" },
    cookies: {},
  };
  matched = Boolean(matchHas(request, {}, [{ type: "host", value: "\\\\[::1\\\\]|example\\\\.com" }]));
};

export const matchesHost = () => !isIpv6 || matched;`,
    patch: `diff --git a/packages/next/src/shared/lib/router/utils/prepare-destination.ts b/packages/next/src/shared/lib/router/utils/prepare-destination.ts
index ad0090bd..3092a12b 100644
--- a/packages/next/src/shared/lib/router/utils/prepare-destination.ts
+++ b/packages/next/src/shared/lib/router/utils/prepare-destination.ts
@@ -81,8 +81,10 @@ export function matchHas(
       }
       case 'host': {
         const { host } = req?.headers || {}
-        // remove port from host if present
-        const hostname = host?.split(':', 1)[0].toLowerCase()
+        // keep a bracketed IPv6 address whole and remove a port from it
+        const hostname = host?.startsWith('[')
+          ? host.slice(0, host.indexOf(']') + 1).toLowerCase()
+          : host?.split(':', 1)[0].toLowerCase()
         value = hostname
         break
       }
`,
  },
  {
    name: "cookie",
    version: "2.0.2",
    slug: "cookie-domain",
    file: "src/index.ts",
    line: 433,
    project: "cookie",
    title: "A cookie domain with a space broke the header round trip",
    summary:
      "`parseSetCookie` accepted `Domain=exa mple.com`, and `stringifySetCookie` then threw on the same domain.",
    example:
      "A header with a malformed domain parsed into a cookie whose `domain` had a space. Passing that cookie back to `stringifySetCookie` threw `cookie domain is invalid`. A gateway that parses and re-emits `Set-Cookie` failed on a header the parser had accepted.",
    cause:
      "The fix checks a parsed domain against the domain syntax and ignores a value that cannot be serialized.",
    action: "roundTrip(true)",
    observation: "threw",
    actual: true,
    expected: false,
    invariant: "reserializes",
    property:
      "`roundTrip` parses a valid domain and a domain with a space, then serializes each result. `reserializes` requires neither call to throw.",
    trace: String.raw`State 1: <Initial predicate>
/\ threw = FALSE
/\ tested = FALSE

State 2: <roundTrip(TRUE)>
/\ threw = TRUE
/\ tested = TRUE`,
    states: 3,
    bundle: "node",
    model: `import { parseSetCookie, stringifySetCookie } from "./module.js";

let threw = false;
let tested = false;

export const roundTrip = (isInvalid: boolean) => {
  tested = true;
  threw = false;
  const cookie = parseSetCookie(
    isInvalid ? "a=b; Domain=exa mple.com" : "a=b; Domain=example.com",
  );
  try {
    stringifySetCookie({ name: cookie.name, value: cookie.value, domain: cookie.domain });
  } catch {
    threw = true;
  }
};

export const reserializes = () => !tested || !threw;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index 005b07d..62adfe1 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -431,7 +431,7 @@ export function parseSetCookie(str: string, options?: ParseOptions): SetCookie {
         setCookie.partitioned = true;
         break;
       case "domain":
-        setCookie.domain = val;
+        if (domainValueRegExp.test(val)) setCookie.domain = val;
         break;
       case "path":
         setCookie.path = val;
`,
  },
  {
    name: "next",
    version: "16.5.1",
    slug: "next-default-port",
    file: "packages/next/src/shared/lib/match-remote-pattern.ts",
    line: 15,
    project: "Next.js",
    title: "A remote pattern with the default port rejected its host",
    summary:
      "A remote pattern with `port: '443'` did not match `https://example.com/`, because a URL leaves its default port empty.",
    example:
      "The docs let a pattern name a port. When the pattern names `443` and the URL uses `https` without writing the port, `url.port` is `''`. The comparison failed and the image optimizer answered 400 for every image from that host.",
    cause:
      "The fix resolves the protocol's default port when the URL has no explicit port, then compares it with the pattern.",
    action: "matchPort(true)",
    observation: "matches",
    actual: false,
    expected: true,
    invariant: "usesDefaultPort",
    property:
      "`matchPort` matches an `https` image with a pattern that names `443` and with a pattern that names no port. `usesDefaultPort` requires the explicit default port to match.",
    trace: String.raw`State 1: <Initial predicate>
/\ isExplicit = FALSE
/\ matches = TRUE

State 2: <matchPort(TRUE)>
/\ isExplicit = TRUE
/\ matches = FALSE`,
    states: 3,
    dependencies: ["next@16.5.1"],
    bundle: "browser",
    model: `import { matchRemotePattern } from "./module.js";

let isExplicit = false;
let matches = true;

export const matchPort = (explicit: boolean) => {
  isExplicit = explicit;
  const pattern = explicit
    ? { protocol: "https", hostname: "example.com", port: "443" }
    : { protocol: "https", hostname: "example.com" };
  const url = {
    protocol: "https:",
    port: "",
    hostname: "example.com",
    search: "",
    pathname: "/logo.png",
  };
  matches = matchRemotePattern(pattern, url);
};

export const usesDefaultPort = () => !isExplicit || matches;`,
    patch: `diff --git a/packages/next/src/shared/lib/match-remote-pattern.ts b/packages/next/src/shared/lib/match-remote-pattern.ts
index 657d8224..a700e7c9 100644
--- a/packages/next/src/shared/lib/match-remote-pattern.ts
+++ b/packages/next/src/shared/lib/match-remote-pattern.ts
@@ -12,7 +12,10 @@ export function matchRemotePattern(
     }
   }
   if (pattern.port !== undefined) {
-    if (pattern.port !== url.port) {
+    const port =
+      url.port ||
+      (url.protocol === 'https:' ? '443' : url.protocol === 'http:' ? '80' : '')
+    if (pattern.port !== port) {
       return false
     }
   }
`,
  },
  {
    name: "next",
    version: "16.5.1",
    slug: "next-network-path",
    file: "packages/next/src/shared/lib/utils.ts",
    line: 324,
    project: "Next.js",
    title: "A protocol-relative URL was not absolute",
    summary:
      "`isAbsoluteUrl('//evil.com/x')` returned false, so `isLocalURL` treated a network-path reference as a local path.",
    example:
      "A network-path reference such as `//cdn.example.com/x` names an authority without a scheme. The helper required a scheme, so the router considered the link local and handled it as a same-origin path instead of a cross-origin navigation.",
    cause: "The fix treats a leading `//` as an absolute URL.",
    action: "checkUrl(true)",
    observation: "absolute",
    actual: false,
    expected: true,
    invariant: "treatsNetworkPath",
    property:
      "`checkUrl` classifies an `https` URL and a protocol-relative URL. `treatsNetworkPath` requires both to be absolute.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ absolute = FALSE

State 2: <checkUrl(TRUE)>
/\ tested = TRUE
/\ absolute = FALSE`,
    states: 3,
    bundle: "browser",
    model: `import { isAbsoluteUrl } from "./module.js";

let tested = false;
let absolute = false;

export const checkUrl = (protocolRelative: boolean) => {
  tested = true;
  absolute = isAbsoluteUrl(protocolRelative ? "//evil.com/x" : "https://example.com/x");
};

export const treatsNetworkPath = () => !tested || absolute;`,
    patch: `diff --git a/packages/next/src/shared/lib/utils.ts b/packages/next/src/shared/lib/utils.ts
index 7f1377ac..10a6eb20 100644
--- a/packages/next/src/shared/lib/utils.ts
+++ b/packages/next/src/shared/lib/utils.ts
@@ -322,6 +322,11 @@ export function execOnce<T extends (...args: any[]) => ReturnType<T>>(
 // Absolute URL: https://tools.ietf.org/html/rfc3986#section-4.3
 const ABSOLUTE_URL_REGEX = /^[a-zA-Z][a-zA-Z\\d+\\-.]*?:/
 export const isAbsoluteUrl = (url: string) => {
+  // A network-path reference has an authority even without a scheme.
+  if (url.startsWith('//')) {
+    return true
+  }
+
   // Fast path: an absolute URL must start with a letter (the scheme).
   // Check for a-z and A-Z without the cost of the regex.
   const c = url.charCodeAt(0)
`,
  },
  {
    name: "cookie",
    version: "2.0.2",
    slug: "cookie-expires",
    file: "src/index.ts",
    line: 442,
    project: "cookie",
    title: "An ancient cookie Expires produced a cookie its serializer rejected",
    summary:
      "`parseSetCookie` accepted `Expires` in year 1500, and `stringifySetCookie` then threw because it requires years 1601 to 9999.",
    example:
      "A header with `Expires=Fri, 01 Jan 1500 00:00:00 GMT` parsed into a cookie with a year-1500 date. Passing that cookie back to `stringifySetCookie` threw `cookie expires is invalid`. A proxy that parses and re-emits `Set-Cookie` failed on a header the parser had accepted.",
    cause: "The fix ignores an `Expires` date outside the range the serializer accepts.",
    action: "roundTrip(true)",
    observation: "threw",
    actual: true,
    expected: false,
    invariant: "reserializes",
    property:
      "`roundTrip` parses a year-2100 expiry and a year-1500 expiry, then serializes each result. `reserializes` requires neither call to throw.",
    trace: String.raw`State 1: <Initial predicate>
/\ threw = FALSE
/\ tested = FALSE

State 2: <roundTrip(TRUE)>
/\ threw = TRUE
/\ tested = TRUE`,
    states: 2,
    bundle: "node",
    model: `import { parseSetCookie, stringifySetCookie } from "./module.js";

let threw = false;
let tested = false;

export const roundTrip = (isAncient: boolean) => {
  tested = true;
  threw = false;
  const cookie = parseSetCookie(
    isAncient
      ? "a=b; Expires=Fri, 01 Jan 1500 00:00:00 GMT"
      : "a=b; Expires=Fri, 01 Jan 2100 00:00:00 GMT",
  );
  try {
    stringifySetCookie({ name: cookie.name, value: cookie.value, expires: cookie.expires });
  } catch {
    threw = true;
  }
};

export const reserializes = () => !tested || !threw;`,
    patch: `diff --git a/src/index.ts b/src/index.ts
index 005b07d..2560f3e 100644
--- a/src/index.ts
+++ b/src/index.ts
@@ -442,7 +442,12 @@ export function parseSetCookie(str: string, options?: ParseOptions): SetCookie {
       case "expires":
         if (!val) break;
         const date = new Date(val);
-        if (Number.isFinite(date.valueOf())) setCookie.expires = date;
+        if (
+          Number.isFinite(date.valueOf()) &&
+          date.getUTCFullYear() >= 1601 &&
+          date.getUTCFullYear() <= 9999
+        )
+          setCookie.expires = date;
         break;
       case "priority":
         if (!val) break;
`,
  },
  {
    name: "effect",
    version: "4.2.1",
    slug: "effect-impossible-date",
    entry: "packages/effect/src/Schema.ts",
    file: "packages/effect/src/SchemaGetter.ts",
    line: 1056,
    project: "Effect",
    title: "An impossible calendar date passed a date schema",
    summary:
      "`Schema.DateFromString` decoded `2023-02-30` to March 2, because the parser kept the rollover that `Date` applies.",
    example:
      "ISO 8601 has no February 30. `new Date('2023-02-30')` rolls over to March 2, and the schema only checked that the result was a valid `Date`. A birthday or an expiry field accepted a date that never existed. February 29 of a non-leap year and April 31 behaved the same way.",
    cause:
      "The fix checks the parsed year, month and day against the date part of the input before it accepts the result.",
    action: "decode()",
    observation: "threw",
    actual: false,
    expected: true,
    invariant: "rejectsImpossibleDate",
    property:
      "Node decodes `2023-02-30` with the real schema and records whether it throws. The model reads that flag, and `rejectsImpossibleDate` requires the impossible date to be rejected.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ threw = FALSE

State 2: <decode>
/\ tested = TRUE
/\ threw = FALSE`,
    states: 2,
    bundle: "browser",
    record: `import { DateFromString, decodeUnknownSync } from "./module.js";

let threw = false;
let value = "";
try {
  value = decodeUnknownSync(DateFromString)("2023-02-30").toISOString();
} catch {
  threw = true;
}
console.log(JSON.stringify({ throws: threw, value }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let threw = false;

export const decode = () => {
  tested = true;
  threw = outputs.throws;
};

export const rejectsImpossibleDate = () => !tested || threw;`,
    patch: `diff --git a/packages/effect/src/SchemaGetter.ts b/packages/effect/src/SchemaGetter.ts
index 715df7c..f8b6c38 100644
--- a/packages/effect/src/SchemaGetter.ts
+++ b/packages/effect/src/SchemaGetter.ts
@@ -1054,7 +1054,21 @@ export function BigInt<E extends string | number | bigint | boolean>(): Getter<b
  * @since 4.0.0
  */
 export function Date<E extends string | number | Date>(): Getter<Date, E> {
-  return transform((u) => new globalThis.Date(u))
+  return transform((u) => {
+    const date = new globalThis.Date(u)
+    if (typeof u === "string") {
+      const match = /^(\\d{4})-(\\d{2})-(\\d{2})/.exec(u)
+      if (
+        match !== null &&
+        (date.getUTCFullYear() !== Number(match[1]) ||
+          date.getUTCMonth() + 1 !== Number(match[2]) ||
+          date.getUTCDate() !== Number(match[3]))
+      ) {
+        throw new globalThis.Error(\`Invalid date: \${u}\`)
+      }
+    }
+    return date
+  })
 }
\x20
 /**
`,
  },
  {
    name: "typescript",
    version: "7.1.0",
    slug: "typescript-root",
    file: "packages/typescript/src/api/path.ts",
    line: 190,
    project: "TypeScript",
    title: "Removing a trailing separator turned the root into an empty path",
    summary:
      "`removeTrailingDirectorySeparator('/')` returned `''`, so the volume root became a relative empty path.",
    example:
      "The helper removed the only separator of a root. A caller that strips a trailing separator from `/` or `c:/` then resolves a child against an empty path, which points at the working directory instead of the volume root.",
    cause: "The fix keeps the separator when the path is only a root.",
    action: "stripSeparator(true)",
    observation: "kept",
    actual: false,
    expected: true,
    invariant: "keepsRoot",
    property:
      "`stripSeparator` strips a trailing separator from an ordinary directory and from a root. `keepsRoot` requires the root length to survive both calls.",
    trace: String.raw`State 1: <Initial predicate>
/\ isRoot = FALSE
/\ kept = TRUE

State 2: <stripSeparator(TRUE)>
/\ isRoot = TRUE
/\ kept = FALSE`,
    states: 2,
    bundle: "node",
    model: `import { getRootLength, removeTrailingDirectorySeparator } from "./module.js";

let isRoot = false;
let kept = true;

export const stripSeparator = (root: boolean) => {
  isRoot = root;
  const path = root ? "/" : "/a/";
  kept = getRootLength(removeTrailingDirectorySeparator(path)) === getRootLength(path);
};

export const keepsRoot = () => !isRoot || kept;`,
    patch: `diff --git a/packages/typescript/src/api/path.ts b/packages/typescript/src/api/path.ts
index a1c7ea7..509b2d5 100644
--- a/packages/typescript/src/api/path.ts
+++ b/packages/typescript/src/api/path.ts
@@ -188,7 +188,7 @@ export function hasTrailingDirectorySeparator(path: string): boolean {
  * Removes a trailing directory separator from a path, if it does not already have one.
  */
 export function removeTrailingDirectorySeparator(path: string): string {
-    if (hasTrailingDirectorySeparator(path)) {
+    if (path.length > getRootLength(path) && hasTrailingDirectorySeparator(path)) {
         return path.substr(0, path.length - 1);
     }
     return path;
`,
  },
  {
    name: "proper-lockfile",
    version: "4.1.2",
    file: "lib/lockfile.js",
    line: 292,
    project: "proper-lockfile",
    title: "A release deleted a lock that another process owned",
    summary: "After another process replaced the lock, `release()` removed the new lock anyway.",
    example:
      "Process A holds a lock. A stale check lets process B remove the lock and create its own. A then calls release, which deletes B's lock directory without checking ownership. A third process can acquire the lock while B still holds it, so mutual exclusion fails.",
    cause:
      "The fix checks that the lockfile still has the mtime recorded at acquisition before removing it, and rejects with `ENOTACQUIRED` otherwise.",
    action: "release()",
    observation: "survives",
    actual: false,
    expected: true,
    invariant: "keepsForeignLock",
    dependencies: ["graceful-fs@4.2.11", "retry@0.12.0", "signal-exit@3.0.7"],
    property:
      "Node acquires a lock, replaces its directory with a new one, and calls release. The model reads whether the new lock survived, and `keepsForeignLock` requires it to remain.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ survives = TRUE

State 2: <release>
/\ tested = TRUE
/\ survives = FALSE`,
    states: 2,
    record: `import { mkdtempSync, writeFileSync, rmSync, mkdirSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import lockfile from "./package/index.js";

const directory = mkdtempSync(join(tmpdir(), "lock-study-"));
const target = join(directory, "file.txt");
writeFileSync(target, "x");
const lockPath = \`\${target}.lock\`;

const release = await lockfile.lock(target, { retries: 0, update: 1000, stale: 2000 });
rmSync(lockPath, { recursive: true, force: true });
await new Promise((resolve) => setTimeout(resolve, 50));
mkdirSync(lockPath);

let released = false;
let code = "";
try {
  await release();
  released = true;
} catch (error: any) {
  code = String(error.code);
}
const survives = existsSync(lockPath);
rmSync(directory, { recursive: true, force: true });
console.log(JSON.stringify({ released, survives, code }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let survives = true;

export const release = () => {
  tested = true;
  survives = outputs.survives;
};

export const keepsForeignLock = () => !tested || survives;`,
    patch: `diff --git a/lib/lockfile.js b/lib/lockfile.js
index 97b6637..11b5a9f 100644
--- a/lib/lockfile.js
+++ b/lib/lockfile.js
@@ -289,7 +289,20 @@ function unlock(file, options, callback) {
         lock.released = true; // Signal the lock has been released
         delete locks[file]; // Delete from locks
\x20
-        removeLock(file, options, callback);
+        options.fs.stat(lock.lockfilePath, (statErr, stat) => {
+            if (statErr) {
+                if (statErr.code === 'ENOENT') {
+                    return callback();
+                }
+                return callback(statErr);
+            }
+
+            if (lock.mtime.getTime() !== stat.mtime.getTime()) {
+                return callback(Object.assign(new Error('Lock is not owned by you'), { code: 'ENOTACQUIRED' }));
+            }
+
+            removeLock(file, options, callback);
+        });
     });
 }
\x20
`,
  },
  {
    name: "qs",
    version: "6.17.1",
    entry: "lib/index.js",
    file: "lib/parse.js",
    line: 141,
    project: "qs",
    title: "Padding a query hid its parameters from the limit",
    summary:
      "`qs.parse('&&&&a=1', { parameterLimit: 1 })` returned `{}`, because empty pairs counted against the limit.",
    example:
      "An attacker or an edge proxy can prepend `&` characters to a query. The parser spends its parameter budget on empty pairs and drops the real ones. A backend with a parameter limit then sees fewer parameters than the edge sent, so the two disagree about the same request.",
    cause: "The fix counts only non-empty pairs against the limit.",
    action: "parsePadding()",
    observation: "kept",
    actual: false,
    expected: true,
    invariant: "keepsParameter",
    property:
      "Node parses a padded query with a limit of one and records whether `a` survived. The model reads that flag, and `keepsParameter` requires the real pair to be kept.",
    trace: String.raw`State 1: <Initial predicate>
kept = TRUE

State 2: <parsePadding>
kept = FALSE`,
    states: 1,
    dependencies: ["es-define-property@1.0.1", "side-channel@1.1.0"],
    bundle: "node",
    record: `import qs from "./module.js";

const result = qs.parse("&&&&a=1", { parameterLimit: 1 });
console.log(JSON.stringify({ kept: result.a === "1" }));`,
    model: `import { outputs } from "./outputs.ts";

let kept = true;

export const parsePadding = () => {
  kept = outputs.kept;
};

export const keepsParameter = () => kept;`,
    patch: `diff --git a/lib/parse.js b/lib/parse.js
index 9f4010c..d7b3ab4 100644
--- a/lib/parse.js
+++ b/lib/parse.js
@@ -138,13 +138,21 @@ var parseValues = function parseQueryStringValues(str, options) {
     cleanStr = cleanStr.replace(/%5B/gi, '[').replace(/%5D/gi, ']');
\x20
     var limit = options.parameterLimit === Infinity ? void undefined : options.parameterLimit;
-    var parts = cleanStr.split(
-        options.delimiter,
-        options.throwOnLimitExceeded && typeof limit !== 'undefined' ? limit + 1 : limit
-    );
+    var parts = cleanStr.split(options.delimiter);
\x20
-    if (options.throwOnLimitExceeded && typeof limit !== 'undefined' && parts.length > limit) {
-        throw new RangeError('Parameter limit exceeded. Only ' + limit + ' parameter' + (limit === 1 ? '' : 's') + ' allowed.');
+    if (typeof limit !== 'undefined') {
+        var kept = [];
+        for (var p = 0; p < parts.length; p += 1) {
+            if (parts[p] !== '') {
+                kept[kept.length] = parts[p];
+            }
+        }
+
+        if (options.throwOnLimitExceeded && kept.length > limit) {
+            throw new RangeError('Parameter limit exceeded. Only ' + limit + ' parameter' + (limit === 1 ? '' : 's') + ' allowed.');
+        }
+
+        parts = kept.slice(0, limit);
     }
\x20
     var skipIndex = -1; // Keep track of where the utf8 sentinel was found
`,
  },
  {
    name: "typescript",
    version: "7.1.0",
    slug: "typescript-lone-parent",
    file: "packages/typescript/src/api/path.ts",
    line: 318,
    project: "TypeScript",
    title: "Normalizing a lone parent segment kept its child",
    summary:
      "`normalizePath('a/..')` returned `'a'`, so a path that steps up stayed inside its child.",
    example:
      "`a/..` names the directory that contains `a`. The normalizer kept the only segment instead of removing it. A containment check that normalizes `a/..` and compares prefixes then keeps files it should exclude.",
    cause: "The fix resolves the popped only segment to the root instead of the segment.",
    action: "normalize(true)",
    observation: "normalized",
    actual: "a",
    expected: "",
    invariant: "cancelsParent",
    property:
      "`normalize` normalizes `a/..` and `a/b/..`. `cancelsParent` requires each parent segment to cancel the segment before it.",
    trace: String.raw`State 1: <Initial predicate>
/\ isSingle = FALSE
/\ tested = FALSE
/\ normalized = ""

State 2: <normalize(TRUE)>
/\ isSingle = TRUE
/\ tested = TRUE
/\ normalized = "a"`,
    states: 3,
    bundle: "node",
    model: `import { normalizePath } from "./module.js";

let isSingle = false;
let tested = false;
let normalized = "";

export const normalize = (singleSegment: boolean) => {
  isSingle = singleSegment;
  tested = true;
  normalized = normalizePath(singleSegment ? "a/.." : "a/b/..");
};

export const cancelsParent = () => !tested || normalized === (isSingle ? "" : "a");`,
    patch: `diff --git a/packages/typescript/src/api/path.ts b/packages/typescript/src/api/path.ts
index a1c7ea789..bcaa5745c 100644
--- a/packages/typescript/src/api/path.ts
+++ b/packages/typescript/src/api/path.ts
@@ -315,7 +315,7 @@ export function getNormalizedAbsolutePath(path: string, currentDirectory: string
                     normalized = path.substring(0, Math.max(rootLength, path.lastIndexOf(directorySeparator, normalizedUpTo - 2)));
                 }
                 else {
-                    normalized = path.substring(0, normalizedUpTo);
+                    normalized = root;
                 }
             }
             else {
`,
  },
  {
    name: "axios",
    version: "1.22.0",
    file: "lib/core/buildFullPath.js",
    line: 75,
    project: "Axios",
    title: "A protocol-relative URL reached Node without a scheme",
    summary:
      "`buildFullPath` returned `//cdn.example.com/x`, which Node's `URL` rejects because it has no scheme.",
    example:
      "A link from user input that begins `//` is valid in browsers, and `isAbsoluteURL` classifies it as absolute. Axios passed it through unchanged, and the Node adapter's `new URL` threw `Invalid URL` before any request was sent.",
    cause: "The fix qualifies a protocol-relative target with the base URL's scheme.",
    action: "buildPath()",
    observation: "keepsScheme",
    actual: false,
    expected: true,
    invariant: "requiresScheme",
    property:
      "Node builds a full path from an `https` base and a protocol-relative target. The model reads whether the result keeps a scheme, and `requiresScheme` requires it.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ keepsScheme = TRUE

State 2: <buildPath>
/\ tested = TRUE
/\ keepsScheme = FALSE`,
    states: 2,
    bundle: "node",
    record: `import buildFullPath from "./module.js";

const url = buildFullPath("https://api.example.com/v1", "//cdn.example.com/x", true, undefined);
console.log(JSON.stringify({ url, keepsScheme: url.startsWith("https://") }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let keepsScheme = true;

export const buildPath = () => {
  tested = true;
  keepsScheme = outputs.keepsScheme;
};

export const requiresScheme = () => !tested || keepsScheme;`,
    patch: `diff --git a/lib/core/buildFullPath.js b/lib/core/buildFullPath.js
index 6a962d4..d9b5e45 100644
--- a/lib/core/buildFullPath.js
+++ b/lib/core/buildFullPath.js
@@ -72,5 +72,11 @@ export default function buildFullPath(baseURL, requestedURL, allowAbsoluteUrls,
     assertValidHttpProtocolURL(baseURL, config);
     return combineURLs(baseURL, requestedURL);
   }
+  if (baseURL && typeof requestedURL === 'string' && requestedURL.startsWith('//')) {
+    const scheme = baseURL.slice(0, baseURL.indexOf(':') + 1);
+    if (scheme.length > 1) {
+      return scheme + requestedURL;
+    }
+  }
   return requestedURL;
 }
`,
  },
  {
    name: "typescript",
    version: "7.1.0",
    slug: "typescript-triple-slash",
    file: "packages/typescript/src/api/path.ts",
    line: 355,
    project: "TypeScript",
    title: "Three leading slashes survived normalization",
    summary:
      "`normalizePath('///etc/passwd')` returned `///etc/passwd`, so one file had two normalized spellings.",
    example:
      "POSIX leaves exactly two leading slashes implementation-defined and collapses three or more to one. TypeScript kept the run, so the same file normalized to both `///etc/passwd` and `/etc/passwd`. An allowlist or containment check that compares normalized paths treats them as different.",
    cause:
      "The fix collapses a run of three or more leading separators to one, and keeps `//host` and `//server/share`.",
    action: "normalize(true)",
    observation: "sameRoot",
    actual: false,
    expected: true,
    invariant: "comparesRoots",
    property:
      "`normalize` normalizes `/etc/passwd` and a version with extra leading slashes. `comparesRoots` requires both to produce the same path.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ sameRoot = TRUE

State 2: <normalize(TRUE)>
/\ tested = TRUE
/\ sameRoot = FALSE`,
    states: 2,
    bundle: "node",
    model: `import { normalizePath } from "./module.js";

let tested = false;
let sameRoot = true;

export const normalize = (tripleSlash: boolean) => {
  tested = true;
  const left = normalizePath(tripleSlash ? "///etc/passwd" : "/etc/passwd");
  const right = normalizePath("/etc/passwd");
  sameRoot = left === right;
};

export const comparesRoots = () => !tested || sameRoot;`,
    patch: `diff --git a/packages/typescript/src/api/path.ts b/packages/typescript/src/api/path.ts
index a1c7ea789..6408035a4 100644
--- a/packages/typescript/src/api/path.ts
+++ b/packages/typescript/src/api/path.ts
@@ -352,6 +352,11 @@ export function getNormalizedAbsolutePath(path: string, currentDirectory: string
  */
 export function normalizePath(path: string): string {
     path = normalizeSlashes(path);
+    if (path.charCodeAt(0) === CharacterCodesSlash && path.charCodeAt(1) === CharacterCodesSlash && path.charCodeAt(2) === CharacterCodesSlash) {
+        let k = 3;
+        while (k < path.length && path.charCodeAt(k) === CharacterCodesSlash) k++;
+        path = path.slice(k - 1);
+    }
     let normalized = simpleNormalizePath(path);
     if (normalized !== undefined) {
         return normalized;
`,
  },
  {
    name: "typescript",
    version: "7.1.0",
    slug: "typescript-dot-slash",
    file: "packages/typescript/src/api/path.ts",
    line: 241,
    project: "TypeScript",
    title: "A double slash after a leading dot made a relative path absolute",
    summary:
      "`normalizePath('.//a')` returned `/a`, so a relative path resolved from the filesystem root.",
    example:
      "The fast path removed the leading `./` from `.//a` and left `/a`, which is absolute. A relative path supplied by a caller could resolve from the root of the volume instead of the project directory. `.///a` and `.////a` behaved the same way.",
    cause: "The fix strips the leading `./` only when the next character is not another separator.",
    action: "normalize(true)",
    observation: "staysRelative",
    actual: false,
    expected: true,
    invariant: "keepsRelative",
    property:
      "`normalize` normalizes `./a` and `.//a`. `keepsRelative` requires both results to stay relative and equal `a`.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ staysRelative = TRUE

State 2: <normalize(TRUE)>
/\ tested = TRUE
/\ staysRelative = FALSE`,
    states: 3,
    bundle: "node",
    model: `import { normalizePath } from "./module.js";

let tested = false;
let staysRelative = true;

export const normalize = (doubleSlash: boolean) => {
  tested = true;
  const normalized = normalizePath(doubleSlash ? ".//a" : "./a");
  staysRelative = normalized === "a";
};

export const keepsRelative = () => !tested || staysRelative;`,
    patch: `diff --git a/packages/typescript/src/api/path.ts b/packages/typescript/src/api/path.ts
index a1c7ea789..48828e58a 100644
--- a/packages/typescript/src/api/path.ts
+++ b/packages/typescript/src/api/path.ts
@@ -238,7 +238,7 @@ function simpleNormalizePath(path: string): string | undefined {
     }
     // Some paths only require cleanup of \`/./\` or leading \`./\`
     let simplified = path.replace(/\\/\\.\\//g, "/");
-    if (simplified.startsWith("./")) {
+    if (simplified.startsWith("./") && !isAnyDirectorySeparator(simplified.charCodeAt(2))) {
         simplified = simplified.slice(2);
     }
     if (simplified !== path) {
`,
  },
  {
    name: "next",
    version: "16.5.1",
    slug: "next-double-slash",
    file: "packages/next/src/shared/lib/router/utils/remove-path-prefix.ts",
    line: 32,
    project: "Next.js",
    title: "A double slash survived base path removal",
    summary:
      "`removePathPrefix('/base//x', '/base')` returned `//x`, so the route after the base path did not match `/x`.",
    example:
      "A client can request `/base//x`. An edge proxy that collapses `//` sees `/base/x`, while Next sees `/base//x`. After the base path is removed the route is `//x`, which does not match `/x`, so the proxy and the app disagree about the same request.",
    cause: "The fix collapses the separators that the prefix removal exposed.",
    action: "strip(true)",
    observation: "path",
    actual: "//x",
    expected: "/x",
    invariant: "keepsSingleSlash",
    property:
      "`strip` removes a base path from `/base/x` and from `/base//x`. `keepsSingleSlash` requires both results to be `/x`.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ path = ""

State 2: <strip(TRUE)>
/\ tested = TRUE
/\ path = "//x"`,
    states: 3,
    bundle: "browser",
    model: `import { removePathPrefix } from "./module.js";

let tested = false;
let path = "";

export const strip = (doubleSlash: boolean) => {
  tested = true;
  path = removePathPrefix(doubleSlash ? "/base//x" : "/base/x", "/base");
};

export const keepsSingleSlash = () => !tested || path === "/x";`,
    patch: `diff --git a/packages/next/src/shared/lib/router/utils/remove-path-prefix.ts b/packages/next/src/shared/lib/router/utils/remove-path-prefix.ts
index a94d7551..dc026250 100644
--- a/packages/next/src/shared/lib/router/utils/remove-path-prefix.ts
+++ b/packages/next/src/shared/lib/router/utils/remove-path-prefix.ts
@@ -28,9 +28,10 @@ export function removePathPrefix(path: string, prefix: string): string {
   // Remove the prefix from the path via slicing.
   const withoutPrefix = path.slice(prefix.length)
\x20
-  // If the path without the prefix starts with a \`/\` we can return it as is.
+  // If the path without the prefix starts with a \`/\` we can return it as is,
+  // collapsing the separators that the prefix removal exposed.
   if (withoutPrefix.startsWith('/')) {
-    return withoutPrefix
+    return withoutPrefix.replace(/^\\/+/, '/')
   }
\x20
   // If the path without the prefix doesn't start with a \`/\` we need to add it
`,
  },
  {
    name: "typescript",
    version: "7.1.0",
    slug: "typescript-unresolved-parents",
    file: "packages/typescript/src/api/path.ts",
    line: 322,
    project: "TypeScript",
    title: "Normalizing a relative path dropped unresolved parent segments",
    summary:
      "`normalizePath('a/../../b')` returned `'b'`, so a path that steps above its base resolved inside it.",
    example:
      'One `..` cancels `a`, and the second has nothing left to cancel, so it must stay in the path. TypeScript dropped it, so the result named `b` in the working directory instead of `b` one directory above. `a/../..` became `""` instead of `".."`, and `../a/../../b` became `b` instead of `../../b`. A containment or include check that normalizes then compares prefixes is wrong for these paths.',
    cause: "The fix keeps an unresolved parent segment and prepends it to the normalized result.",
    action: "normalize()",
    observation: "result",
    actual: "b",
    expected: "../b",
    invariant: "keepsParents",
    property:
      "Node normalizes `a/../../b` with the real path module. The model reads the result, and `keepsParents` requires the unresolved parent to stay.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ result = ""

State 2: <normalize>
/\ tested = TRUE
/\ result = "b"`,
    states: 2,
    bundle: "node",
    model: `import { normalizePath } from "./module.js";

let tested = false;
let result = "";

export const normalize = () => {
  tested = true;
  result = normalizePath("a/../../b");
};

export const keepsParents = () => !tested || result === "../b";`,
    patch: `diff --git a/packages/typescript/src/api/path.ts b/packages/typescript/src/api/path.ts
index a1c7ea789..dbf079ef0 100644
--- a/packages/typescript/src/api/path.ts
+++ b/packages/typescript/src/api/path.ts
@@ -307,6 +307,7 @@ export function getNormalizedAbsolutePath(path: string, currentDirectory: string
                     normalized += normalized.length === rootLength ? ".." : "/..";
                 }
                 else {
+                    normalized = path.substring(0, index + 2);
                     normalizedUpTo = index + 2;
                 }
             }
@@ -315,7 +316,7 @@ export function getNormalizedAbsolutePath(path: string, currentDirectory: string
                     normalized = path.substring(0, Math.max(rootLength, path.lastIndexOf(directorySeparator, normalizedUpTo - 2)));
                 }
                 else {
-                    normalized = path.substring(0, normalizedUpTo);
+                    normalized = root;
                 }
             }
             else {
@@ -323,6 +324,9 @@ export function getNormalizedAbsolutePath(path: string, currentDirectory: string
                 if (lastSlash !== -1) {
                     normalized = normalized.substring(0, Math.max(rootLength, lastSlash));
                 }
+                else if (rootLength === 0 && (normalized === "" || /(?:^|\\/)\\.\\.$/.test(normalized))) {
+                    normalized = normalized === "" ? ".." : normalized + "/..";
+                }
                 else {
                     normalized = root;
                 }
`,
  },
  {
    name: "uuid",
    version: "14.0.3",
    entry: "src/index.ts",
    file: "src/v1.ts",
    line: 172,
    project: "uuid",
    title: "An out-of-range clock sequence produced an invalid UUID",
    summary:
      "`v1({clockseq: 0x4000})` set the variant bits to `110`, and `uuid.validate` rejected the result.",
    example:
      "The `clockseq` option is documented as 14-bit. A caller that passes a 16-bit random value puts a bit into the variant field, so the UUID is no longer RFC 9562. `uuid.validate` returned false for the library's own output, and a downstream parser can reject it.",
    cause: "The fix masks the clock sequence to 14 bits before writing the bytes.",
    action: "generate()",
    observation: "valid",
    actual: false,
    expected: true,
    invariant: "keepsVariant",
    property:
      "Node generates a v1 UUID with `clockseq: 0x4000` and validates it. The model reads whether the UUID is valid, and `keepsVariant` requires it.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ valid = TRUE

State 2: <generate>
/\ tested = TRUE
/\ valid = FALSE`,
    states: 2,
    bundle: "node",
    record: `import { v1, validate } from "./module.js";

const id = v1({ clockseq: 0x4000, node: [0, 0, 0, 0, 0, 0] });
console.log(JSON.stringify({ id, valid: validate(id) }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let valid = true;

export const generate = () => {
  tested = true;
  valid = outputs.valid;
};

export const keepsVariant = () => !tested || valid;`,
    patch: `diff --git a/src/v1.ts b/src/v1.ts
index 821c6ea..00b5429 100644
--- a/src/v1.ts
+++ b/src/v1.ts
@@ -170,6 +170,7 @@ function v1Bytes(
   msecs ??= Date.now();
   nsecs ??= 0;
   clockseq ??= ((rnds[8] << 8) | rnds[9]) & 0x3fff;
+  clockseq &= 0x3fff;
   if (node == null) {
     node = rnds.slice(10, 16);
\x20
`,
  },
  {
    name: "effect",
    version: "4.2.1",
    slug: "effect-date-only",
    entry: "packages/effect/src/DateTime.ts",
    file: "packages/effect/src/internal/dateTime.ts",
    line: 265,
    project: "Effect",
    title: "A date-only string rolled an impossible day into the next month",
    summary: "`DateTime.make('2023-02-30')` returned `Some`, and the date was March 2.",
    example:
      "Date-only strings are parsed with `new Date`, which rolls February 30 to March 2. `make` only rejected an invalid `Date`, so an impossible calendar date passed as a valid DateTime while month 13 was rejected. A birthday or an expiry became a different day.",
    cause: "The fix compares the parsed year, month and day with the date-only string.",
    action: "parse()",
    observation: "accepted",
    actual: true,
    expected: false,
    invariant: "rejectsImpossibleDate",
    property:
      "Node parses `2023-02-30` with the real DateTime parser and records whether the result is `Some`. The model reads that flag, and `rejectsImpossibleDate` requires the impossible date to be rejected.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <parse>
/\ tested = TRUE
/\ accepted = TRUE`,
    states: 2,
    bundle: "browser",
    record: `import * as DateTime from "./module.js";

const result = DateTime.make("2023-02-30");
console.log(JSON.stringify({ accepted: result._tag === "Some" }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let accepted = false;

export const parse = () => {
  tested = true;
  accepted = outputs.accepted;
};

export const rejectsImpossibleDate = () => !tested || !accepted;`,
    patch: `diff --git a/packages/effect/src/internal/dateTime.ts b/packages/effect/src/internal/dateTime.ts
index 8394221..7dd08ab 100644
--- a/packages/effect/src/internal/dateTime.ts
+++ b/packages/effect/src/internal/dateTime.ts
@@ -262,7 +262,18 @@ export const makeUnsafe = <A extends DateTime.DateTime.Input>(input: A): DateTim
     const utc = isNaN(date.getTime()) ? new Date(input + " UTC") : date
     return fromDateUnsafe(utc) as DateTime.DateTime.PreserveZone<A>
   }
-  return fromDateUnsafe(new Date(input)) as DateTime.DateTime.PreserveZone<A>
+  const date = new Date(input)
+  if (typeof input === "string" && /^\\d{4}-\\d{2}-\\d{2}$/.test(input)) {
+    const [year, month, day] = input.split("-").map(Number)
+    if (
+      date.getUTCFullYear() !== year ||
+      date.getUTCMonth() + 1 !== month ||
+      date.getUTCDate() !== day
+    ) {
+      throw new IllegalArgumentError("Invalid date")
+    }
+  }
+  return fromDateUnsafe(date) as DateTime.DateTime.PreserveZone<A>
 }
\x20
 // ECMA-262 date-only strings already parse as UTC.
`,
  },
  {
    name: "uuid",
    version: "14.0.3",
    entry: "src/index.ts",
    slug: "uuid-timestamp",
    file: "src/v7.ts",
    line: 99,
    project: "uuid",
    title: "A timestamp beyond 48 bits wrapped into the past",
    summary: "`v7({ msecs: 2 ** 48 })` produced a UUID whose timestamp was 0.",
    example:
      "The v7 timestamp field is 48 bits. A caller that passes microseconds, or any value above 2^48 minus 1, gets a timestamp modulo 2^48, so the ID sorts in the past. The library truncated the value silently.",
    cause: "The fix rejects a timestamp outside the 48-bit range.",
    action: "generate()",
    observation: "threw",
    actual: false,
    expected: true,
    invariant: "keepsTimestamp",
    property:
      "Node generates a v7 UUID with `msecs: 2 ** 48` and records whether it throws. The model reads that flag, and `keepsTimestamp` requires the out-of-range timestamp to be rejected.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ threw = FALSE

State 2: <generate>
/\ tested = TRUE
/\ threw = FALSE`,
    states: 2,
    bundle: "node",
    record: `import { v7 } from "./module.js";

let threw = false;
let id = "";
try {
  id = v7({ msecs: 2 ** 48 });
} catch {
  threw = true;
}
console.log(JSON.stringify({ id, threw }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let threw = false;

export const generate = () => {
  tested = true;
  threw = outputs.threw;
};

export const keepsTimestamp = () => !tested || threw;`,
    patch: `diff --git a/src/v7.ts b/src/v7.ts
index 3363e8c..f6f9a92 100644
--- a/src/v7.ts
+++ b/src/v7.ts
@@ -97,6 +97,9 @@ function v7Bytes(
\x20
   // Defaults
   msecs ??= Date.now();
+  if (msecs < 0 || msecs > 0xffffffffffff) {
+    throw new RangeError("Timestamp is out of range");
+  }
   seq ??= v7Sequence(rnds);
\x20
   // byte 0-5: timestamp (48 bits)
`,
  },
  {
    name: "typescript",
    version: "7.1.0",
    slug: "typescript-empty-directory",
    file: "packages/typescript/src/api/path.ts",
    line: 200,
    project: "TypeScript",
    title: "An empty directory turned a relative child into an absolute path",
    summary:
      "`combinePaths(ensureTrailingDirectorySeparator(''), 'x')` returned `/x`, the volume root.",
    example:
      "Adding a trailing separator to the empty string produced `/`, the root of the volume. A caller that resolves a child file against an empty directory, which means a relative base, then read from the filesystem root instead of the working directory.",
    cause: "The fix does not add a separator to an empty path.",
    action: "resolveChild(true)",
    observation: "staysRelative",
    actual: false,
    expected: true,
    invariant: "keepsRelative",
    property:
      "`resolveChild` resolves `x` under an empty directory and under `dir`. `keepsRelative` requires both combined paths to stay relative.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ staysRelative = TRUE

State 2: <resolveChild(TRUE)>
/\ tested = TRUE
/\ staysRelative = FALSE`,
    states: 2,
    bundle: "node",
    model: `import {
  combinePaths,
  ensureTrailingDirectorySeparator,
  getRootLength,
} from "./module.js";

let tested = false;
let staysRelative = true;

export const resolveChild = (emptyDirectory: boolean) => {
  tested = true;
  const directory = emptyDirectory ? "" : "dir";
  const combined = combinePaths(ensureTrailingDirectorySeparator(directory), "x");
  staysRelative = getRootLength(combined) === 0;
};

export const keepsRelative = () => !tested || staysRelative;`,
    patch: `diff --git a/packages/typescript/src/api/path.ts b/packages/typescript/src/api/path.ts
index a1c7ea789..2607f1059 100644
--- a/packages/typescript/src/api/path.ts
+++ b/packages/typescript/src/api/path.ts
@@ -198,7 +198,7 @@ export function removeTrailingDirectorySeparator(path: string): string {
  * Adds a trailing directory separator to a path, if it does not already have one.
  */
 export function ensureTrailingDirectorySeparator(path: string): string {
-    if (!hasTrailingDirectorySeparator(path)) {
+    if (path.length > 0 && !hasTrailingDirectorySeparator(path)) {
         return path + directorySeparator;
     }
     return path;
`,
  },
  {
    name: "undici",
    version: "8.14.0",
    entry: "index.js",
    file: "lib/web/fetch/util.js",
    line: 156,
    project: "undici",
    title: "Headers accepted a DEL value that the request layer rejected",
    summary:
      "`new Headers({ a: 'b\u007Fc' })` succeeded, but `fetch` with the same value failed with `fetch failed`.",
    example:
      "DEL (0x7F) is allowed by the Fetch header-value check and rejected by the HTTP writer. A value from user input passed validation and then failed at request time with an opaque error. A gateway that validates with `Headers` saw a valid header while every request that carried it failed.",
    cause:
      "The fix rejects DEL when the header value is validated, so construction and the request layer agree.",
    action: "buildHeaders()",
    observation: "threw",
    actual: false,
    expected: true,
    invariant: "rejectsDel",
    property:
      "Node constructs `Headers` with a value that contains DEL and records whether it throws. The model reads that flag, and `rejectsDel` requires the constructor to reject the value.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ threw = FALSE

State 2: <buildHeaders>
/\ tested = TRUE
/\ threw = FALSE`,
    states: 2,
    bundle: "node",
    record: `import { Headers } from "./module.js";

let threw = false;
try {
  new Headers({ a: "b\\u007Fc" });
} catch {
  threw = true;
}
console.log(JSON.stringify({ threw }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let threw = false;

export const buildHeaders = () => {
  tested = true;
  threw = outputs.threw;
};

export const rejectsDel = () => !tested || threw;`,
    patch: `diff --git a/lib/web/fetch/util.js b/lib/web/fetch/util.js
index 46c50d4..bc7123c 100644
--- a/lib/web/fetch/util.js
+++ b/lib/web/fetch/util.js
@@ -153,7 +153,8 @@ function isValidHeaderValue (potentialValue) {
     potentialValue[potentialValue.length - 1] === ' ' ||
     potentialValue.includes('\\n') ||
     potentialValue.includes('\\r') ||
-    potentialValue.includes('\\0')
+    potentialValue.includes('\\0') ||
+    potentialValue.includes('\\u007F')
   ) === false
 }
\x20
`,
  },
  {
    name: "rfdc",
    version: "1.4.1",
    slug: "rfdc-proto",
    file: "index.js",
    line: 66,
    project: "rfdc",
    title: "Cloning attacker JSON replaced the prototype instead of copying a key",
    summary:
      '`clone(JSON.parse(\'{"__proto__":{"isAdmin":true}}\'))` dropped the own key and set the clone\'s prototype.',
    example:
      "`JSON.parse` creates an own enumerable `__proto__` key. The clone wrote every key with `o2[k] = value`, and assigning `__proto__` sets the prototype. The cloned object lost the data key, gained inherited properties such as `isAdmin`, and reported `Object.getPrototypeOf(cloned)` as the payload. A check like `if (user.isAdmin)` saw attacker data that was not in the input's own keys.",
    cause:
      "The fix defines an own property when the key is `__proto__`, so the assignment cannot reach the prototype.",
    action: "clonePayload()",
    observation: "isOwn",
    actual: false,
    expected: true,
    invariant: "keepsProtoKey",
    property:
      '`clonePayload` clones `{"__proto__":{"isAdmin":true}}` and records whether the clone has an own `__proto__` key and no inherited `isAdmin`. `keepsProtoKey` requires the key to survive as data.',
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ isOwn = TRUE

State 2: <clonePayload>
/\ tested = TRUE
/\ isOwn = FALSE`,
    states: 2,
    model: `import createClone from "./package/index.js";

const clone = createClone();

let tested = false;
let isOwn = true;

export const clonePayload = () => {
  tested = true;
  const cloned = clone(JSON.parse('{"__proto__":{"isAdmin":true}}'));
  isOwn = Object.hasOwn(cloned, "__proto__") && cloned.isAdmin === undefined;
};

export const keepsProtoKey = () => !tested || isOwn;`,
    patch: `diff --git a/index.js b/index.js
index a964561..660e58b 100644
--- a/index.js
+++ b/index.js
@@ -27,6 +27,14 @@ function rfdc (opts) {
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
     const a2 = new Array(keys.length)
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
  },
  {
    name: "rfdc",
    version: "1.4.1",
    slug: "rfdc-typed-array",
    file: "index.js",
    line: 50,
    project: "rfdc",
    title: "Cloning a typed array at the top level returned a plain object",
    summary:
      "`clone(new Uint8Array([1, 2, 3]))` returned an object that was not a view and had no `length`.",
    example:
      "rfdc documents that it copies Buffer and TypedArray values. A view nested in an object was copied, but a view passed on its own fell into the plain-object branch. The copy kept numeric keys but lost `length`, `Buffer.isBuffer`, and every method, so a caller that cloned a request body read `undefined` for its size.",
    cause:
      "The fix routes an ArrayBuffer view through `copyBuffer` before the plain-object branch.",
    action: "cloneTypedArray()",
    observation: "keepsType",
    actual: false,
    expected: true,
    invariant: "keepsTypedArray",
    property:
      "The model clones a `Uint8Array` and records whether the result is still a view of the same length. `keepsTypedArray` requires the copy to stay a typed array.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ keepsType = TRUE

State 2: <cloneTypedArray>
/\ tested = TRUE
/\ keepsType = FALSE`,
    states: 2,
    model: `import createClone from "./package/index.js";

let tested = false;
let keepsType = true;

export const cloneTypedArray = () => {
  tested = true;
  const copy = createClone()(new Uint8Array([1, 2, 3]));
  keepsType = copy instanceof Uint8Array && copy.length === 3;
};

export const keepsTypedArray = () => !tested || keepsType;`,
    patch: `diff --git a/index.js b/index.js
index a964561..c9e417e 100644
--- a/index.js
+++ b/index.js
@@ -48,6 +48,7 @@ function rfdc (opts) {
\x20
   function clone (o) {
     if (typeof o !== 'object' || o === null) return o
+    if (ArrayBuffer.isView(o)) return o.constructor.from ? o.constructor.from(o) : copyBuffer(o)
     if (Array.isArray(o)) return cloneArray(o, clone)
     if (o.constructor !== Object && (handler = constructorHandlers.get(o.constructor))) {
       return handler(o, clone)
@@ -71,6 +72,7 @@ function rfdc (opts) {
\x20
   function cloneProto (o) {
     if (typeof o !== 'object' || o === null) return o
+    if (ArrayBuffer.isView(o)) return o.constructor.from ? o.constructor.from(o) : copyBuffer(o)
     if (Array.isArray(o)) return cloneArray(o, cloneProto)
     if (o.constructor !== Object && (handler = constructorHandlers.get(o.constructor))) {
       return handler(o, cloneProto)
`,
  },
  {
    name: "es-toolkit",
    version: "1.54.0",
    slug: "es-toolkit-symbol-words",
    file: "src/string/words.ts",
    line: 17,
    project: "es-toolkit",
    title: "words dropped a symbol-only string",
    summary: '`words("✓")` returned an empty array, so `kebabCase("✓")` returned an empty string.',
    example:
      "`words` matches letters, digits and emoji, and it treats everything else as a separator. A check mark is a symbol with no letters, so no pattern matched it and the whole string disappeared. A label like `✓` became empty in every case conversion.",
    cause: "The fix adds other symbols (`\\p{So}`) to the split pattern.",
    action: "splitSymbol()",
    observation: "keepsWord",
    actual: false,
    expected: true,
    invariant: "keepsSymbolWord",
    property:
      "The model splits a check mark into words and records whether the result holds it. `keepsSymbolWord` requires the symbol to survive as a word.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ keepsWord = TRUE

State 2: <splitSymbol>
/\ tested = TRUE
/\ keepsWord = FALSE`,
    states: 2,
    model: `import { words } from "./package/src/string/words.ts";

let tested = false;
let keepsWord = true;

export const splitSymbol = () => {
  tested = true;
  keepsWord = words("✓").length === 1;
};

export const keepsSymbolWord = () => !tested || keepsWord;`,
    patch: `diff --git a/src/string/words.ts b/src/string/words.ts
--- a/src/string/words.ts
+++ b/src/string/words.ts
@@ -16,7 +16,7 @@
  * // matches: ['camel', 'Case', 'HTTP', 'Request', '🚀']
  */
 export const CASE_SPLIT_PATTERN =
-  /\\p{Lu}?\\p{Ll}+|[0-9]+|\\p{Lu}+(?!\\p{Ll})|\\p{Emoji_Presentation}|\\p{Extended_Pictographic}|\\p{L}+/gu;
+  /\\p{Lu}?\\p{Ll}+|[0-9]+|\\p{Lu}+(?!\\p{Ll})|\\p{Emoji_Presentation}|\\p{Extended_Pictographic}|\\p{So}+|\\p{L}+/gu;
\x20
 /**
  * Splits \`string\` into an array of its words, treating spaces and punctuation marks as separators.
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    bundle: "node",
    entry: "pkgs/core/src/index.ts",
    slug: "date-fns-signed-year",
    file: "pkgs/core/src/formatISO/index.ts",
    line: 69,
    project: "date-fns",
    title: "formatISO wrote a year that parseISO rejected",
    summary: "`parseISO(formatISO(d))` was invalid for a date in year -1 or year 10000.",
    example:
      "`formatISO` padded the year to four digits, so a date before year 0 serialized as `-0001` and a date past 9999 as `10000`. `parseISO` accepts an unsigned four-digit year or a signed six-digit one, so its own output could not be read back. A date outside that range, such as a historical birth date or a far future expiry, did not survive a save and load.",
    cause:
      "The fix writes a signed six-digit expanded year outside 0 to 9999, which is the form `parseISO` reads.",
    action: "roundTripYear()",
    observation: "keepsYear",
    actual: false,
    expected: true,
    invariant: "keepsSignedYear",
    property:
      "The model serializes year -1 with `formatISO` and parses the text back. `keepsSignedYear` requires a valid date in the same year.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ keepsYear = TRUE

State 2: <roundTripYear>
/\ tested = TRUE
/\ keepsYear = FALSE`,
    states: 2,
    model: `import { formatISO, parseISO } from "./module.js";

let tested = false;
let keepsYear = true;

export const roundTripYear = () => {
  tested = true;
  const date = new Date(0);
  date.setUTCFullYear(-1, 0, 1);
  date.setUTCHours(0, 0, 0, 0);
  const back = parseISO(formatISO(date));
  keepsYear = !Number.isNaN(back.getTime()) && back.getUTCFullYear() === -1;
};

export const keepsSignedYear = () => !tested || keepsYear;`,
    patch: `diff --git a/pkgs/core/src/formatISO/index.ts b/pkgs/core/src/formatISO/index.ts
--- a/pkgs/core/src/formatISO/index.ts
+++ b/pkgs/core/src/formatISO/index.ts
@@ -66,7 +66,11 @@
   if (representation !== "time") {
     const day = addLeadingZeros(date_.getDate(), 2);
     const month = addLeadingZeros(date_.getMonth() + 1, 2);
-    const year = addLeadingZeros(date_.getFullYear(), 4);
+    const fullYear = date_.getFullYear();
+    const year =
+      fullYear >= 0 && fullYear <= 9999
+        ? addLeadingZeros(fullYear, 4)
+        : \`\${fullYear < 0 ? "-" : "+"}\${addLeadingZeros(Math.abs(fullYear), 6)}\`;
\x20
     // yyyyMMdd or yyyy-MM-dd.
     result = \`\${year}\${dateDelimiter}\${month}\${dateDelimiter}\${day}\`;
`,
  },
  {
    name: "es-toolkit",
    version: "1.54.0",
    slug: "es-toolkit-clone-proto",
    file: "src/object/clone.ts",
    line: 89,
    project: "es-toolkit",
    title: "clone turned a __proto__ key into the copy's prototype",
    summary:
      '`clone(JSON.parse(\'{"__proto__":{"x":1}}\'))` dropped the key and set the copy\'s prototype.',
    example:
      "The copy is filled with `Object.assign`, which writes each own key through the setter. An own `__proto__` key therefore changes the copy's prototype instead of creating a key: the cloned object loses the data key and inherits `x`. A caller that checks `Object.hasOwn(copy, `__proto__`)` or passes the copy to a validation library sees a different object.",
    cause:
      "The fix restores the original prototype and defines the `__proto__` key as an own property.",
    action: "clonePayload()",
    observation: "isOwn",
    actual: false,
    expected: true,
    invariant: "keepsProtoKey",
    property:
      'Node clones `{"__proto__":{"x":1}}` and records whether the copy keeps an own `__proto__` key and an ordinary prototype. `keepsProtoKey` requires the key to survive as data.',
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ isOwn = TRUE

State 2: <clonePayload>
/\ tested = TRUE
/\ isOwn = FALSE`,
    states: 2,
    record: `import { clone } from "./package/src/object/clone.ts";

const copy = clone(JSON.parse('{"__proto__":{"x":1}}'));
console.log(
  JSON.stringify({
    isOwn: Object.hasOwn(copy, "__proto__") && Object.getPrototypeOf(copy) === Object.prototype,
  }),
);`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let isOwn = true;

export const clonePayload = () => {
  tested = true;
  isOwn = outputs.isOwn;
};

export const keepsProtoKey = () => !tested || isOwn;`,
    patch: `diff --git a/src/object/clone.ts b/src/object/clone.ts
--- a/src/object/clone.ts
+++ b/src/object/clone.ts
@@ -87,7 +87,17 @@
\x20
   if (typeof obj === 'object') {
     const newObject = Object.create(prototype);
-    return Object.assign(newObject, obj);
+    Object.assign(newObject, obj);
+    if (Object.hasOwn(obj, '__proto__')) {
+      Object.setPrototypeOf(newObject, prototype);
+      Object.defineProperty(newObject, '__proto__', {
+        value: (obj as Record<string, unknown>)['__proto__'],
+        enumerable: true,
+        configurable: true,
+        writable: true,
+      });
+    }
+    return newObject;
   }
\x20
   return obj;
`,
  },
  {
    name: "compare-versions",
    version: "6.1.1",
    bundle: "node",
    entry: "src/index.ts",
    slug: "compare-versions-not-equal",
    file: "src/satisfies.ts",
    line: 36,
    project: "compare-versions",
    title: "satisfies threw on its own != operator",
    summary: '`satisfies("1.0.0", "!=1.1.0")` threw `Invalid argument not valid semver`.',
    example:
      "`!=` is a documented operator, but the range parser only recognised `<>=~^`. It read `!=1.1.0` as an equality against the literal string `!=1.1.0`, whose leading `!` the version parser rejected. Every `!=` check threw instead of answering, so a caller that gates a version with `!=` crashed.",
    cause:
      "The fix recognises `!` as part of the operator and strips it before parsing the version.",
    action: "checkNotEqual()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsNotEqual",
    property:
      "Node asks `satisfies` whether 1.0.0 differs from 1.1.0 and records whether the call answers true. `acceptsNotEqual` requires an answer rather than a throw, and the right one.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <checkNotEqual>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    record: `import { satisfies } from "./module.js";

let accepted = false;
try {
  accepted = satisfies("1.0.0", "!=1.1.0") === true;
} catch {
  accepted = false;
}
console.log(JSON.stringify({ accepted }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let accepted = false;

export const checkNotEqual = () => {
  tested = true;
  accepted = outputs.accepted;
};

export const acceptsNotEqual = () => !tested || accepted;`,
    patch: `diff --git a/src/satisfies.ts b/src/satisfies.ts
--- a/src/satisfies.ts
+++ b/src/satisfies.ts
@@ -33,7 +33,7 @@
   }
\x20
   // if no range operator then "="
-  const m = range.match(/^([<>=~^]+)/);
+  const m = range.match(/^([<>=~^!]+)/);
   const op = m ? m[1] : '=';
\x20
   // if gt/lt/eq then operator compare
diff --git a/src/utils.ts b/src/utils.ts
--- a/src/utils.ts
+++ b/src/utils.ts
@@ -4,7 +4,7 @@
 export type CompareOperator = '>' | '>=' | '=' | '<' | '<=' | '!=';
\x20
 export const semver =
-  /^[v^~<>=]*?(\\d+)(?:\\.([x*]|\\d+)(?:\\.([x*]|\\d+)(?:\\.([x*]|\\d+))?(?:-([\\da-z\\-]+(?:\\.[\\da-z\\-]+)*))?(?:\\+[\\da-z\\-]+(?:\\.[\\da-z\\-]+)*)?)?)?$/i;
+  /^[v^~<>=!]*?(\\d+)(?:\\.([x*]|\\d+)(?:\\.([x*]|\\d+)(?:\\.([x*]|\\d+))?(?:-([\\da-z\\-]+(?:\\.[\\da-z\\-]+)*))?(?:\\+[\\da-z\\-]+(?:\\.[\\da-z\\-]+)*)?)?)?$/i;
\x20
 export const validateAndParse = (version: string) => {
   if (typeof version !== 'string') {
`,
  },
  {
    name: "compare-versions",
    version: "6.1.1",
    bundle: "node",
    entry: "src/index.ts",
    slug: "compare-versions-wildcard",
    file: "src/satisfies.ts",
    line: 22,
    project: "compare-versions",
    title: "satisfies rejected the any-version range",
    summary: '`satisfies("1.0.0", "*")` threw `Invalid argument not valid semver`.',
    example:
      "npm's semver docs list `*`, `x` and `X` as any-version ranges, and an empty range means the same. The parser required digits, so every wildcard threw instead of answering. A caller that leaves the range empty or uses `*` as a default crashed instead of gating a version.",
    cause: "The fix returns true for a bare wildcard or an empty range before parsing.",
    action: "checkWildcard()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsWildcard",
    property:
      "Node asks `satisfies` whether 1.0.0 matches `*` and records whether the call answers true. `acceptsWildcard` requires an answer rather than a throw.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <checkWildcard>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    record: `import { satisfies } from "./module.js";

let accepted = false;
try {
  accepted = satisfies("1.0.0", "*") === true;
} catch {
  accepted = false;
}
console.log(JSON.stringify({ accepted }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let accepted = false;

export const checkWildcard = () => {
  tested = true;
  accepted = outputs.accepted;
};

export const acceptsWildcard = () => !tested || accepted;`,
    patch: `diff --git a/src/satisfies.ts b/src/satisfies.ts
--- a/src/satisfies.ts
+++ b/src/satisfies.ts
@@ -18,6 +18,12 @@
   // clean input
   range = range.replace(/([><=]+)\\s+/g, '$1');
\x20
+  // npm reads a bare wildcard, or an empty range, as any version
+  const wildcard = range.trim();
+  if (wildcard === '' || wildcard === '*' || wildcard === 'x' || wildcard === 'X') {
+    return true;
+  }
+
   // handle multiple comparators
   if (range.includes('||')) {
     return range.split('||').some((r) => satisfies(version, r));
`,
  },
  {
    name: "compare-versions",
    version: "6.1.1",
    bundle: "node",
    entry: "src/index.ts",
    slug: "compare-versions-prerelease",
    file: "src/satisfies.ts",
    line: 50,
    project: "compare-versions",
    title: "A prerelease range excluded its own release",
    summary: '`satisfies("1.0.0", "^1.0.0-beta")` returned false.',
    example:
      "npm reads `^1.0.0-beta` as everything from 1.0.0-beta up to the next major, which includes 1.0.0. The library rejected every version without a prerelease, so a package at 1.0.0 was reported outside its own range. A caller that allows `^1.0.0-beta` to accept a patched build rejected the final release.",
    cause:
      "The fix accepts a release version when its core version is at or above the range's prerelease core.",
    action: "checkPrerelease()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsRelease",
    property:
      "Node asks `satisfies` whether 1.0.0 matches `^1.0.0-beta` and records whether it answers true. `acceptsRelease` requires the release to stay inside the range.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <checkPrerelease>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    record: `import { satisfies } from "./module.js";

let accepted = false;
try {
  accepted = satisfies("1.0.0", "^1.0.0-beta") === true;
} catch {
  accepted = false;
}
console.log(JSON.stringify({ accepted }));`,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let accepted = false;

export const checkPrerelease = () => {
  tested = true;
  accepted = outputs.accepted;
};

export const acceptsRelease = () => !tested || accepted;`,
    patch: `diff --git a/src/satisfies.ts b/src/satisfies.ts
--- a/src/satisfies.ts
+++ b/src/satisfies.ts
@@ -48,9 +48,12 @@
\x20
   // validate pre-release
   if (rp) {
-    if (!vp) return false;
-    if (compareSegments(v, r) !== 0) return false;
-    if (compareSegments(vp.split('.'), rp.split('.')) === -1) return false;
+    if (vp) {
+      if (compareSegments(v, r) !== 0) return false;
+      if (compareSegments(vp.split('.'), rp.split('.')) === -1) return false;
+    } else if (compareSegments(v, r) === -1) {
+      return false;
+    }
   }
\x20
   // first non-zero number
`,
  },
  {
    name: "bytes",
    version: "3.1.2",
    slug: "bytes-padded-size",
    file: "index.js",
    line: 151,
    project: "bytes",
    title: "parse read a padded size as one byte",
    summary: '`parse(" 1kb ")` returned 1 instead of 1024.',
    example:
      'The parser matched the size only when the string had no surrounding spaces; a padded value fell back to `parseInt`, which read the leading number and stopped at the space. A configuration value like `" 512mb"` became 512 bytes instead of 512 MiB, so a limit was a thousand times smaller than written.',
    cause: "The fix trims the string before matching the size.",
    action: "parsePadded()",
    observation: "bytes",
    actual: 1,
    expected: 1024,
    invariant: "keepsUnit",
    property:
      "The model parses the padded string ` 1kb ` and records the byte count. `keepsUnit` requires the kilo unit to survive the padding.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ bytes = 0

State 2: <parsePadded>
/\ tested = TRUE
/\ bytes = 1`,
    states: 2,
    model: `import parse from "./package/index.js";

let tested = false;
let bytes = 0;

export const parsePadded = () => {
  tested = true;
  bytes = parse(" 1kb ");
};

export const keepsUnit = () => !tested || bytes === 1024;`,
    patch: `diff --git a/index.js b/index.js
--- a/index.js
+++ b/index.js
@@ -147,6 +147,8 @@
     return null;
   }
\x20
+  val = val.trim();
+
   // Test if the string passed is valid
   var results = parseRegExp.exec(val);
   var floatValue;
`,
  },
  {
    name: "validator",
    version: "13.15.35",
    bundle: "node",
    entry: "src/index.js",
    slug: "validator-leap-second",
    file: "src/lib/isISO8601.js",
    line: 5,
    project: "validator",
    title: "isISO8601 rejected a leap second",
    summary: '`isISO8601("1990-12-31T23:59:60Z")` returned false.',
    example:
      "ISO 8601 allows the second value 60 for a leap second, and the same library's `isRFC3339` accepts it. `isISO8601`'s pattern stopped at 59, so a UTC timestamp at a leap second failed validation and a strict parser rejected a real time. The offset form (`1990-12-31T15:59:60-08:00`) failed the same way.",
    cause: "The fix allows 60 in the seconds field of both ISO 8601 patterns.",
    action: "isLeapSecond()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsLeapSecond",
    property:
      "The model validates `1990-12-31T23:59:60Z` and records whether the library accepts it. `acceptsLeapSecond` requires the leap second to pass.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <isLeapSecond>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    model: `import validators from "./module.js";

let tested = false;
let accepted = false;

export const isLeapSecond = () => {
  tested = true;
  accepted = validators.isISO8601("1990-12-31T23:59:60Z") === true;
};

export const acceptsLeapSecond = () => !tested || accepted;`,
    patch: `diff --git a/src/lib/isISO8601.js b/src/lib/isISO8601.js
--- a/src/lib/isISO8601.js
+++ b/src/lib/isISO8601.js
@@ -2,9 +2,9 @@
\x20
 /* eslint-disable max-len */
 // from http://goo.gl/0ejHHW
-const iso8601 = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T\\s]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
+const iso8601 = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3((?:[0-5]\\d|60)|6[1-6])))([T\\s]((([01]\\d|2[0-3])((:?)(?:[0-5]\\d|60))?|24:?00)([\\.,]\\d+(?!:))?)?(\\17(?:[0-5]\\d|60)([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?((?:[0-5]\\d|60))?)?)?)?$/;
 // same as above, except with a strict 'T' separator between date and time
-const iso8601StrictSeparator = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
+const iso8601StrictSeparator = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3((?:[0-5]\\d|60)|6[1-6])))([T]((([01]\\d|2[0-3])((:?)(?:[0-5]\\d|60))?|24:?00)([\\.,]\\d+(?!:))?)?(\\17(?:[0-5]\\d|60)([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?((?:[0-5]\\d|60))?)?)?)?$/;
 /* eslint-enable max-len */
 const isValidDate = (str) => {
   // str must have passed the ISO8601 check
`,
  },
  {
    name: "validator",
    version: "13.15.35",
    bundle: "node",
    entry: "src/index.js",
    slug: "validator-end-of-day",
    file: "src/lib/isISO8601.js",
    line: 5,
    project: "validator",
    title: "isISO8601 rejected the end-of-day time 24:00:00",
    summary: '`isISO8601("2023-06-15T24:00:00Z")` returned false.',
    example:
      "ISO 8601 allows 24:00:00 as the end of a day, with zero minutes and seconds. The pattern accepted `24:00` but not its seconds, so the canonical end-of-day timestamp failed validation while other times passed. A schedule that encoded midnight at the end of the day as `24:00:00` was rejected.",
    cause:
      "The fix allows the zero seconds after 24:00 in both ISO 8601 patterns, and still rejects 24:01.",
    action: "isEndOfDay()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsEndOfDay",
    property:
      "The model validates `2023-06-15T24:00:00Z` and records whether the library accepts it. `acceptsEndOfDay` requires the end-of-day time to pass.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <isEndOfDay>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    model: `import validators from "./module.js";

let tested = false;
let accepted = false;

export const isEndOfDay = () => {
  tested = true;
  accepted = validators.isISO8601("2023-06-15T24:00:00Z") === true;
};

export const acceptsEndOfDay = () => !tested || accepted;`,
    patch: `diff --git a/src/lib/isISO8601.js b/src/lib/isISO8601.js
--- a/src/lib/isISO8601.js
+++ b/src/lib/isISO8601.js
@@ -2,9 +2,9 @@
\x20
 /* eslint-disable max-len */
 // from http://goo.gl/0ejHHW
-const iso8601 = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T\\s]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
+const iso8601 = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T\\s]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00(?::?00)?)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
 // same as above, except with a strict 'T' separator between date and time
-const iso8601StrictSeparator = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
+const iso8601StrictSeparator = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00(?::?00)?)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
 /* eslint-enable max-len */
 const isValidDate = (str) => {
   // str must have passed the ISO8601 check
`,
  },
  {
    name: "validator",
    version: "13.15.35",
    bundle: "node",
    entry: "src/index.js",
    slug: "validator-expanded-year",
    file: "src/lib/isISO8601.js",
    line: 5,
    project: "validator",
    title: "isISO8601 rejected the expanded year form",
    summary: '`isISO8601("+002023-06-15")` and `isISO8601("-000001-01-01")` returned false.',
    example:
      "ISO 8601 represents a year outside the four-digit range with a sign and an agreed number of digits, such as `+002023` for 2023 or `-000001` for year -1. The pattern accepted four digits with an optional sign, so both expanded forms failed even though the same years were accepted in short form.",
    cause: "The fix accepts a signed year of six or more digits in both ISO 8601 patterns.",
    action: "isExpandedYear()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsExpandedYear",
    property:
      "The model validates `+002023-06-15` and records whether the library accepts it. `acceptsExpandedYear` requires the expanded year to pass.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <isExpandedYear>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    model: `import validators from "./module.js";

let tested = false;
let accepted = false;

export const isExpandedYear = () => {
  tested = true;
  accepted = validators.isISO8601("+002023-06-15") === true;
};

export const acceptsExpandedYear = () => !tested || accepted;`,
    patch: `diff --git a/src/lib/isISO8601.js b/src/lib/isISO8601.js
--- a/src/lib/isISO8601.js
+++ b/src/lib/isISO8601.js
@@ -2,9 +2,9 @@
\x20
 /* eslint-disable max-len */
 // from http://goo.gl/0ejHHW
-const iso8601 = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T\\s]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
+const iso8601 = /^((?:[\\+-]\\d{6,}|[\\+-]?\\d{4})(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T\\s]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
 // same as above, except with a strict 'T' separator between date and time
-const iso8601StrictSeparator = /^([\\+-]?\\d{4}(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
+const iso8601StrictSeparator = /^((?:[\\+-]\\d{6,}|[\\+-]?\\d{4})(?!\\d{2}\\b))((-?)((0[1-9]|1[0-2])(\\3([12]\\d|0[1-9]|3[01]))?|W([0-4]\\d|5[0-3])(-?[1-7])?|(00[1-9]|0[1-9]\\d|[12]\\d{2}|3([0-5]\\d|6[1-6])))([T]((([01]\\d|2[0-3])((:?)[0-5]\\d)?|24:?00)([\\.,]\\d+(?!:))?)?(\\17[0-5]\\d([\\.,]\\d+)?)?([zZ]|([\\+-])([01]\\d|2[0-3]):?([0-5]\\d)?)?)?)?$/;
 /* eslint-enable max-len */
 const isValidDate = (str) => {
   // str must have passed the ISO8601 check
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    bundle: "node",
    entry: "pkgs/core/src/index.ts",
    slug: "date-fns-rfc3339-year",
    file: "pkgs/core/src/formatRFC3339/index.ts",
    line: 55,
    project: "date-fns",
    title: "formatRFC3339 wrote a year that parseISO rejected",
    summary: "`parseISO(formatRFC3339(d))` was invalid for a date in year -1 or year 10000.",
    example:
      "RFC 3339 requires a four-digit year, and a date outside 0-9999 cannot use that form. `formatRFC3339` wrote the raw year anyway, so year -1 became `-1` and year 10000 became `10000`; `parseISO` accepts neither. A timestamp for a historical or far-future instant did not survive a save and load.",
    cause:
      "The fix writes a signed six-digit year outside 0 to 9999 and pads the rest, the form `parseISO` reads.",
    action: "roundTripYear()",
    observation: "keepsYear",
    actual: false,
    expected: true,
    invariant: "keepsSameYear",
    property:
      "The model serializes year -1 with `formatRFC3339` and parses the text back. `keepsSameYear` requires a valid date in the same year.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ keepsYear = TRUE

State 2: <roundTripYear>
/\ tested = TRUE
/\ keepsYear = FALSE`,
    states: 2,
    model: `import { formatRFC3339, parseISO } from "./module.js";

let tested = false;
let keepsYear = true;

export const roundTripYear = () => {
  tested = true;
  const date = new Date(0);
  date.setUTCFullYear(-1, 0, 1);
  date.setUTCHours(0, 0, 0, 0);
  const back = parseISO(formatRFC3339(date));
  keepsYear = !Number.isNaN(back.getTime()) && back.getUTCFullYear() === -1;
};

export const keepsSameYear = () => !tested || keepsYear;`,
    patch: `diff --git a/pkgs/core/src/formatRFC3339/index.ts b/pkgs/core/src/formatRFC3339/index.ts
--- a/pkgs/core/src/formatRFC3339/index.ts
+++ b/pkgs/core/src/formatRFC3339/index.ts
@@ -52,7 +52,11 @@
\x20
   const day = addLeadingZeros(date_.getDate(), 2);
   const month = addLeadingZeros(date_.getMonth() + 1, 2);
-  const year = date_.getFullYear();
+  const fullYear = date_.getFullYear();
+  const year =
+    fullYear >= 0 && fullYear <= 9999
+      ? addLeadingZeros(fullYear, 4)
+      : \`\${fullYear < 0 ? "-" : "+"}\${addLeadingZeros(Math.abs(fullYear), 6)}\`;
\x20
   const hour = addLeadingZeros(date_.getHours(), 2);
   const minute = addLeadingZeros(date_.getMinutes(), 2);
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    bundle: "node",
    entry: "pkgs/core/src/index.ts",
    slug: "date-fns-iso9075-year",
    file: "pkgs/core/src/formatISO9075/index.ts",
    line: 69,
    project: "date-fns",
    title: "formatISO9075 wrote a year that parseISO rejected",
    summary: "`parseISO(formatISO9075(d))` was invalid for a date in year -1 or year 10000.",
    example:
      "ISO 9075 uses a four-digit year. The formatter padded the raw year to four characters, so year -1 became `-0001` and year 10000 became `10000`; `parseISO` accepts only an unsigned four-digit year or a signed six-digit one, so both failed. The formatter produced text its own parser rejected.",
    cause:
      "The fix writes a signed six-digit year outside 0 to 9999 and pads the rest, the form `parseISO` reads.",
    action: "roundTripYear()",
    observation: "keepsYear",
    actual: false,
    expected: true,
    invariant: "keepsSameYear",
    property:
      "The model serializes year -1 with `formatISO9075` and parses the text back. `keepsSameYear` requires a valid date in the same year.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ keepsYear = TRUE

State 2: <roundTripYear>
/\ tested = TRUE
/\ keepsYear = FALSE`,
    states: 2,
    model: `import { formatISO9075, parseISO } from "./module.js";

let tested = false;
let keepsYear = true;

export const roundTripYear = () => {
  tested = true;
  const date = new Date(0);
  date.setUTCFullYear(-1, 0, 1);
  date.setUTCHours(0, 0, 0, 0);
  const back = parseISO(formatISO9075(date));
  keepsYear = !Number.isNaN(back.getTime()) && back.getUTCFullYear() === -1;
};

export const keepsSameYear = () => !tested || keepsYear;`,
    patch: `diff --git a/pkgs/core/src/formatISO9075/index.ts b/pkgs/core/src/formatISO9075/index.ts
--- a/pkgs/core/src/formatISO9075/index.ts
+++ b/pkgs/core/src/formatISO9075/index.ts
@@ -66,7 +66,11 @@
   if (representation !== "time") {
     const day = addLeadingZeros(date_.getDate(), 2);
     const month = addLeadingZeros(date_.getMonth() + 1, 2);
-    const year = addLeadingZeros(date_.getFullYear(), 4);
+    const fullYear = date_.getFullYear();
+  const year =
+    fullYear >= 0 && fullYear <= 9999
+      ? addLeadingZeros(fullYear, 4)
+      : \`\${fullYear < 0 ? "-" : "+"}\${addLeadingZeros(Math.abs(fullYear), 6)}\`;
\x20
     // yyyyMMdd or yyyy-MM-dd.
     result = \`\${year}\${dateDelimiter}\${month}\${dateDelimiter}\${day}\`;
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    bundle: "node",
    entry: "pkgs/core/src/index.ts",
    slug: "date-fns-extended-year-parse",
    file: "pkgs/core/src/parse/_lib/parsers/ExtendedYearParser.ts",
    line: 8,
    project: "date-fns",
    title: "parse could not read a year of more than four digits",
    summary: '`parse("10000", "uuuu", reference)` was invalid, though `format` emits that text.',
    example:
      "The extended-year token `u` stands for a year with no upper bound, and `format` writes the full number, such as `10000` or `100000`. The parser read exactly four digits, so any five-digit year failed and the text could not be read back. Only years up to 9999 survived a format and parse.",
    cause:
      "The fix reads at least as many digits as the token has letters and accepts any longer year.",
    action: "parseExtendedYear()",
    observation: "keepsYear",
    actual: false,
    expected: true,
    invariant: "keepsSameYear",
    property:
      "The model formats year 10000 with `uuuu` and parses it back. `keepsSameYear` requires the parsed date to keep that year.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ keepsYear = TRUE

State 2: <parseExtendedYear>
/\ tested = TRUE
/\ keepsYear = FALSE`,
    states: 2,
    model: `import { format, parse } from "./module.js";

let tested = false;
let keepsYear = true;

export const parseExtendedYear = () => {
  tested = true;
  const date = new Date(0);
  date.setUTCFullYear(10000, 5, 15);
  date.setUTCHours(12, 0, 0, 0);
  const reference = new Date(0);
  reference.setUTCFullYear(2000, 0, 1);
  const back = parse(format(date, "uuuu"), "uuuu", reference);
  keepsYear = Number.isFinite(back.getTime()) && back.getUTCFullYear() === 10000;
};

export const keepsSameYear = () => !tested || keepsYear;`,
    patch: `diff --git a/pkgs/core/src/parse/_lib/parsers/ExtendedYearParser.ts b/pkgs/core/src/parse/_lib/parsers/ExtendedYearParser.ts
--- a/pkgs/core/src/parse/_lib/parsers/ExtendedYearParser.ts
+++ b/pkgs/core/src/parse/_lib/parsers/ExtendedYearParser.ts
@@ -1,16 +1,13 @@
 import { Parser } from "../Parser.ts";
 import type { ParseFlags, ParseResult } from "../types.ts";
-import { parseNDigitsSigned } from "../utils.ts";
\x20
 export class ExtendedYearParser extends Parser<number> {
   priority = 130;
\x20
   parse(dateString: string, token: string): ParseResult<number> {
-    if (token === "u") {
-      return parseNDigitsSigned(4, dateString);
-    }
-
-    return parseNDigitsSigned(token.length, dateString);
+    const match = dateString.match(new RegExp(\`^[+-]?\\\\d{\${token.length},}\`));
+    if (!match) return null;
+    return { value: Number(match[0]), rest: dateString.slice(match[0].length) };
   }
\x20
   set<DateType extends Date>(
`,
  },
  {
    name: "compare-versions",
    version: "6.1.1",
    bundle: "node",
    entry: "src/index.ts",
    slug: "compare-versions-partial-range",
    file: "src/satisfies.ts",
    line: 36,
    project: "compare-versions",
    title: "A partial range only matched versions with zero segments",
    summary: '`satisfies("1.2.3", "1.2")` returned false, and `satisfies("1.2.3", "1")` too.',
    example:
      "The README documents npm-compatible ranges and wildcards for minor and patch versions, so `1.2` means every 1.2.x and `1` every 1.x. The library compared the version with the literal partial as if it were exact, so only versions whose missing segments were zero matched. A version gate that accepted `1.2` therefore rejected the current 1.2.3.",
    cause: "The fix expands a bare partial range into the interval it covers before comparing.",
    action: "checkPartialRange()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsPartialRange",
    property:
      "The model asks `satisfies` whether 1.2.3 matches `1.2` and records the answer. `acceptsPartialRange` requires the partial range to admit the version.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <checkPartialRange>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    model: `import { satisfies } from "./module.js";

let tested = false;
let accepted = false;

export const checkPartialRange = () => {
  tested = true;
  accepted = satisfies("1.2.3", "1.2") === true;
};

export const acceptsPartialRange = () => !tested || accepted;`,
    patch: `diff --git a/src/satisfies.ts b/src/satisfies.ts
--- a/src/satisfies.ts
+++ b/src/satisfies.ts
@@ -32,6 +32,20 @@
       .every((r) => satisfies(version, r));
   }
\x20
+  // npm reads a bare partial range, like 1, 1.2 or 1.2.x, as every version it covers
+  const partial = range.match(/^v?(\\d+)(?:\\.(\\d+|[x*]))?(?:\\.(\\d+|[x*]))?$/i);
+  if (partial) {
+    const major = partial[1];
+    const minor = partial[2];
+    const patch = partial[3];
+    if ((minor === undefined || /[x*]/i.test(minor)) && (patch === undefined || /[x*]/i.test(patch))) {
+      return satisfies(version, \`>=\${major}.0.0 <\${Number(major) + 1}.0.0\`);
+    }
+    if (patch === undefined || /[x*]/i.test(patch)) {
+      return satisfies(version, \`>=\${major}.\${minor}.0 <\${major}.\${Number(minor) + 1}.0\`);
+    }
+  }
+
   // if no range operator then "="
   const m = range.match(/^([<>=~^]+)/);
   const op = m ? m[1] : '=';
`,
  },
  {
    name: "compare-versions",
    version: "6.1.1",
    bundle: "node",
    entry: "src/index.ts",
    slug: "compare-versions-partial-comparator",
    file: "src/satisfies.ts",
    line: 36,
    project: "compare-versions",
    title: "A partial version after a comparator was compared exactly",
    summary: '`satisfies("1.2.3", "<=1.2")` returned false, and `>1.2` returned true.',
    example:
      "npm reads `<=1.2` as every version up to 1.2.x and `>1.2` as the versions from 1.3.0 on. The library compared the number after the operator exactly, so `<=1.2` excluded 1.2.3 and `>1.2` included it. A gate written as `<=1.2` rejected a valid release, and one written as `>1.2` accepted a version the range excludes.",
    cause:
      "The fix expands a partial version after a comparator into the interval it covers before comparing.",
    action: "checkPartialComparator()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsPartialComparator",
    property:
      "The model asks `satisfies` whether 1.2.3 is at most `1.2` and records the answer. `acceptsPartialComparator` requires the partial comparator to admit the version.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <checkPartialComparator>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    model: `import { satisfies } from "./module.js";

let tested = false;
let accepted = false;

export const checkPartialComparator = () => {
  tested = true;
  accepted = satisfies("1.2.3", "<=1.2") === true;
};

export const acceptsPartialComparator = () => !tested || accepted;`,
    patch: `diff --git a/src/satisfies.ts b/src/satisfies.ts
--- a/src/satisfies.ts
+++ b/src/satisfies.ts
@@ -32,6 +32,32 @@
       .every((r) => satisfies(version, r));
   }
\x20
+  // npm reads a partial version in a comparator as the interval it covers
+  const partial = range.match(/^([<>=]*)\\s*v?(\\d+)(?:\\.(\\d+|[x*]))?(?:\\.(\\d+|[x*]))?$/i);
+  if (partial) {
+    const comparison = partial[1] || '=';
+    const major = partial[2];
+    const minor = partial[3];
+    const patch = partial[4];
+    const hasMinor = minor !== undefined && !/[x*]/i.test(minor);
+    const hasPatch = patch !== undefined && !/[x*]/i.test(patch);
+    if (!hasPatch) {
+      if (!hasMinor) {
+        if (comparison === '=') return satisfies(version, \`>=\${major}.0.0 <\${Number(major) + 1}.0.0\`);
+        if (comparison === '>') return satisfies(version, \`>=\${Number(major) + 1}.0.0\`);
+        if (comparison === '>=') return satisfies(version, \`>=\${major}.0.0\`);
+        if (comparison === '<') return satisfies(version, \`<\${major}.0.0\`);
+        if (comparison === '<=') return satisfies(version, \`<\${Number(major) + 1}.0.0\`);
+      } else {
+        if (comparison === '=') return satisfies(version, \`>=\${major}.\${minor}.0 <\${major}.\${Number(minor) + 1}.0\`);
+        if (comparison === '>') return satisfies(version, \`>=\${major}.\${Number(minor) + 1}.0\`);
+        if (comparison === '>=') return satisfies(version, \`>=\${major}.\${minor}.0\`);
+        if (comparison === '<') return satisfies(version, \`<\${major}.\${minor}.0\`);
+        if (comparison === '<=') return satisfies(version, \`<\${major}.\${Number(minor) + 1}.0\`);
+      }
+    }
+  }
+
   // if no range operator then "="
   const m = range.match(/^([<>=~^]+)/);
   const op = m ? m[1] : '=';
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    bundle: "node",
    entry: "pkgs/core/src/index.ts",
    slug: "date-fns-iso-week-year-parse",
    file: "pkgs/core/src/parse/_lib/parsers/ISOWeekYearParser.ts",
    line: 8,
    project: "date-fns",
    title: "parse could not read a five-digit ISO week year",
    summary: '`parse("10000", "R")` was invalid, though format emits that text.',
    example:
      "The ISO week-numbering year is written with the same digits as the year, and `format with RRRR` emits `10000`. The parser read exactly four digits, so any week year past 9999 failed and its own output could not be read back.",
    cause:
      "The fix reads at least as many digits as the token has letters and accepts longer years.",
    action: "parseWeekYear()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsWeekYear",
    property:
      "The model parses the text `10000` with `R` and records whether it produced a valid date. `acceptsWeekYear` requires the five-digit year to parse.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <parseWeekYear>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    model: `import { parse } from "./module.js";

let tested = false;
let accepted = false;

export const parseWeekYear = () => {
  tested = true;
  const reference = new Date(0);
  reference.setUTCFullYear(2000, 0, 1);
  const back = parse("10000", "R", reference);
  accepted = Number.isFinite(back.getTime());
};

export const acceptsWeekYear = () => !tested || accepted;`,
    patch: `diff --git a/pkgs/core/src/parse/_lib/parsers/ISOWeekYearParser.ts b/pkgs/core/src/parse/_lib/parsers/ISOWeekYearParser.ts
--- a/pkgs/core/src/parse/_lib/parsers/ISOWeekYearParser.ts
+++ b/pkgs/core/src/parse/_lib/parsers/ISOWeekYearParser.ts
@@ -2,18 +2,15 @@
 import { constructFrom } from "../../../constructFrom/index.ts";
 import { Parser } from "../Parser.ts";
 import type { ParseFlags, ParseResult } from "../types.ts";
-import { parseNDigitsSigned } from "../utils.ts";
\x20
 // ISO week-numbering year
 export class ISOWeekYearParser extends Parser<number> {
   priority = 130;
\x20
   parse(dateString: string, token: string): ParseResult<number> {
-    if (token === "R") {
-      return parseNDigitsSigned(4, dateString);
-    }
-
-    return parseNDigitsSigned(token.length, dateString);
+    const match = dateString.match(new RegExp(\`^[+-]?\\\\d{\${token.length},}\`));
+    if (!match) return null;
+    return { value: Number(match[0]), rest: dateString.slice(match[0].length) };
   }
\x20
   set<DateType extends Date>(
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    bundle: "node",
    entry: "pkgs/core/src/index.ts",
    slug: "date-fns-local-week-year-parse",
    file: "pkgs/core/src/parse/_lib/parsers/LocalWeekYearParser.ts",
    line: 8,
    project: "date-fns",
    title: "parse could not read a five-digit local week year",
    summary: '`parse("10000", "Y")` was invalid, though format emits that text.',
    example:
      "The local week-numbering year is written with the same digits as the year, and `format with Y` emits `10000`. The parser read exactly four digits for `Y` and exactly the token length for longer forms, so a week year past 9999 failed to parse.",
    cause:
      "The fix reads at least as many digits as the token has letters and keeps `YY` as the two-digit form.",
    action: "parseLocalWeekYear()",
    observation: "accepted",
    actual: false,
    expected: true,
    invariant: "acceptsLocalWeekYear",
    property:
      "The model parses the text `10000` with `Y` and records whether it produced a valid date. `acceptsLocalWeekYear` requires the five-digit year to parse.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ accepted = FALSE

State 2: <parseLocalWeekYear>
/\ tested = TRUE
/\ accepted = FALSE`,
    states: 2,
    model: `import { parse } from "./module.js";

let tested = false;
let accepted = false;

export const parseLocalWeekYear = () => {
  tested = true;
  const reference = new Date(0);
  reference.setUTCFullYear(2000, 0, 1);
  const back = parse("10000", "Y", reference);
  accepted = Number.isFinite(back.getTime());
};

export const acceptsLocalWeekYear = () => !tested || accepted;`,
    patch: `diff --git a/pkgs/core/src/parse/_lib/parsers/LocalWeekYearParser.ts b/pkgs/core/src/parse/_lib/parsers/LocalWeekYearParser.ts
--- a/pkgs/core/src/parse/_lib/parsers/LocalWeekYearParser.ts
+++ b/pkgs/core/src/parse/_lib/parsers/LocalWeekYearParser.ts
@@ -21,8 +21,8 @@
     });
\x20
     switch (token) {
-      case "Y":
-        return mapValue(parseNDigits(4, dateString), valueCallback);
+      case "YY":
+        return mapValue(parseNDigits(2, dateString), valueCallback);
       case "Yo":
         return mapValue(
           match.ordinalNumber(dateString, {
@@ -30,8 +30,14 @@
           }),
           valueCallback,
         );
-      default:
-        return mapValue(parseNDigits(token.length, dateString), valueCallback);
+      default: {
+        const match = dateString.match(new RegExp(\`^[+-]?\\\\d{\${token.length},}\`));
+        if (!match) return null;
+        return mapValue(
+          { value: Number(match[0]), rest: dateString.slice(match[0].length) },
+          valueCallback,
+        );
+      }
     }
   }
\x20
`,
  },
  {
    name: "duration-fns",
    version: "3.0.2",
    bundle: "node",
    entry: "src/index.ts",
    slug: "duration-fns-host-time-zone",
    file: "src/lib/units.ts",
    line: 29,
    project: "duration-fns",
    title: "between and apply read calendar fields in the host time zone",
    summary: '`between("2018-02-01", "2018-01-01")` was 11 months in a western time zone.',
    example:
      "The library reads its dates from ISO strings, which JavaScript parses as UTC instants, but it compared and clamped them with the local getters and setters. West of UTC, January 1 was December 31 locally, so February minus January came out as 11 months, and January 31 local plus one month clamped to February 28 at 16:00 local, which is March 1 in UTC. The README examples and the package's own tests expect the UTC result.",
    cause: "The fix reads and writes every calendar field with the UTC methods.",
    action: "checkCalendarFields()",
    observation: "matchesDocumentedDates",
    actual: false,
    expected: true,
    invariant: "keepsDocumentedDates",
    property:
      "Node runs `between` and `apply` in `America/Los_Angeles` and records both answers. The model checks them against the documented results, and `keepsDocumentedDates` requires the answers to be independent of the host time zone.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ matchesDocumentedDates = FALSE

State 2: <checkCalendarFields>
/\ tested = TRUE
/\ matchesDocumentedDates = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let matchesDocumentedDates = false;

export const checkCalendarFields = () => {
  tested = true;
  matchesDocumentedDates =
    outputs.months === -1 &&
    outputs.days === 0 &&
    outputs.applied === "1970-02-28T00:00:00.000Z";
};

export const keepsDocumentedDates = () => !tested || matchesDocumentedDates;`,
    record: `process.env.TZ = "America/Los_Angeles";
const { apply, between } = await import("./module.js");

const difference = between("2018-02-01", "2018-01-01");
console.log(
  JSON.stringify({
    months: difference.months,
    days: difference.days,
    applied: apply("1970-01-31Z", "P1M").toISOString(),
  }),
);`,
    patch: `diff --git a/src/lib/units.ts b/src/lib/units.ts
--- a/src/lib/units.ts
+++ b/src/lib/units.ts
@@ -26,14 +26,14 @@
 	years: {
 		milliseconds: MILLISECONDS_IN_A_YEAR,
 		months: 12,
-		dateGetter: (date: Date) => date.getFullYear(),
+		dateGetter: (date: Date) => date.getUTCFullYear(),
 		ISOCharacter: 'Y',
 		ISOPrecision: 'period',
 	},
 	months: {
 		milliseconds: MILLISECONDS_IN_A_MONTH,
 		months: 1,
-		dateGetter: (date: Date) => date.getMonth(),
+		dateGetter: (date: Date) => date.getUTCMonth(),
 		ISOCharacter: 'M',
 		ISOPrecision: 'period',
 	},
@@ -46,31 +46,31 @@
 	},
 	days: {
 		milliseconds: MILLISECONDS_IN_A_DAY,
-		dateGetter: (date: Date) => date.getDate(),
+		dateGetter: (date: Date) => date.getUTCDate(),
 		ISOCharacter: 'D',
 		ISOPrecision: 'period',
 	},
 	hours: {
 		milliseconds: MILLISECONDS_IN_AN_HOUR,
-		dateGetter: (date: Date) => date.getHours(),
+		dateGetter: (date: Date) => date.getUTCHours(),
 		ISOCharacter: 'H',
 		ISOPrecision: 'time',
 	},
 	minutes: {
 		milliseconds: MILLISECONDS_IN_A_MINUTE,
-		dateGetter: (date: Date) => date.getMinutes(),
+		dateGetter: (date: Date) => date.getUTCMinutes(),
 		ISOCharacter: 'M',
 		ISOPrecision: 'time',
 	},
 	seconds: {
 		milliseconds: MILLISECONDS_IN_A_SECOND,
-		dateGetter: (date: Date) => date.getSeconds(),
+		dateGetter: (date: Date) => date.getUTCSeconds(),
 		ISOCharacter: 'S',
 		ISOPrecision: 'time',
 	},
 	milliseconds: {
 		milliseconds: 1,
-		dateGetter: (date: Date) => date.getMilliseconds(),
+		dateGetter: (date: Date) => date.getUTCMilliseconds(),
 		stringifyConvertTo: 'seconds',
 	},
 } as const;
diff --git a/src/apply.ts b/src/apply.ts
--- a/src/apply.ts
+++ b/src/apply.ts
@@ -26,12 +26,12 @@
 	} = parse(duration);
\x20
 	addMonths(parsedDate, (years * 12) + months);
-	parsedDate.setDate(parsedDate.getDate() + (weeks * 7) + days);
-	parsedDate.setHours(
-		parsedDate.getHours() + hours,
-		parsedDate.getMinutes() + minutes,
-		parsedDate.getSeconds() + seconds,
-		parsedDate.getMilliseconds() + milliseconds,
+	parsedDate.setUTCDate(parsedDate.getUTCDate() + (weeks * 7) + days);
+	parsedDate.setUTCHours(
+		parsedDate.getUTCHours() + hours,
+		parsedDate.getUTCMinutes() + minutes,
+		parsedDate.getUTCSeconds() + seconds,
+		parsedDate.getUTCMilliseconds() + milliseconds,
 	);
\x20
 	return parsedDate;
diff --git a/src/lib/dateUtils.ts b/src/lib/dateUtils.ts
--- a/src/lib/dateUtils.ts
+++ b/src/lib/dateUtils.ts
@@ -1,18 +1,18 @@
 export const getDaysInMonth = (date: Date): number => {
-	const monthIndex = date.getMonth();
+	const monthIndex = date.getUTCMonth();
 	const lastDayOfMonth = new Date(0);
-	lastDayOfMonth.setFullYear(date.getFullYear(), monthIndex + 1, 0);
-	lastDayOfMonth.setHours(0, 0, 0, 0);
-	return lastDayOfMonth.getDate();
+	lastDayOfMonth.setUTCFullYear(date.getUTCFullYear(), monthIndex + 1, 0);
+	lastDayOfMonth.setUTCHours(0, 0, 0, 0);
+	return lastDayOfMonth.getUTCDate();
 };
\x20
 export const addMonths = (date: Date, value: number): void => {
-	const desiredMonth = date.getMonth() + value;
+	const desiredMonth = date.getUTCMonth() + value;
 	const dateWithDesiredMonth = new Date(0);
-	dateWithDesiredMonth.setFullYear(date.getFullYear(), desiredMonth, 1);
-	dateWithDesiredMonth.setHours(0, 0, 0, 0);
+	dateWithDesiredMonth.setUTCFullYear(date.getUTCFullYear(), desiredMonth, 1);
+	dateWithDesiredMonth.setUTCHours(0, 0, 0, 0);
 	const daysInMonth = getDaysInMonth(dateWithDesiredMonth);
 	// Set the last day of the new month
 	// if the original date was the last day of the longer month
-	date.setMonth(desiredMonth, Math.min(daysInMonth, date.getDate()));
+	date.setUTCMonth(desiredMonth, Math.min(daysInMonth, date.getUTCDate()));
 };
`,
  },
  {
    name: "currency.js",
    version: "2.0.4",
    bundle: "node",
    entry: "src/currency.js",
    slug: "currency-js-error-on-invalid-nan",
    file: "src/currency.js",
    line: 83,
    project: "currency.js",
    title: "errorOnInvalid accepted an amount that parsed to NaN",
    summary: "`currency(NaN, { errorOnInvalid: true })` returned a NaN amount instead of throwing.",
    example:
      "The option is documented to throw for an invalid value such as `null` or `undefined`, but the parser checked only the type. A number or string went straight to scaling and `toFixed`, so `NaN`, `Infinity` and text such as `12.3.4` became NaN amounts, and every later addition, subtraction or format call silently returned NaN instead of reporting the bad input.",
    cause:
      "The fix rejects any amount that does not parse to a finite number when `errorOnInvalid` is set, and stores zero when it is not, as the parser already did for other invalid input.",
    action: "checkInvalidAmount()",
    observation: "threwOnInvalidAmount",
    actual: false,
    expected: true,
    invariant: "rejectsInvalidAmount",
    property:
      'Node asks for a `NaN` amount and for `"12.3.4"` with `errorOnInvalid` set and records whether each call throws. The model checks the recorded answers, and `rejectsInvalidAmount` requires both invalid amounts to throw.',
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ threwOnInvalidAmount = FALSE

State 2: <checkInvalidAmount>
/\ tested = TRUE
/\ threwOnInvalidAmount = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let threwOnInvalidAmount = false;

export const checkInvalidAmount = () => {
  tested = true;
  threwOnInvalidAmount = outputs.threwOnNaN && outputs.threwOnMalformedText;
};

export const rejectsInvalidAmount = () => !tested || threwOnInvalidAmount;`,
    record: `const currency = (await import("./module.js")).default;

const throws = (value: unknown) => {
  try {
    currency(value, { errorOnInvalid: true });
    return false;
  } catch {
    return true;
  }
};

console.log(
  JSON.stringify({
    threwOnNaN: throws(Number.NaN),
    threwOnMalformedText: throws("12.3.4"),
  }),
);`,
    patch: `diff --git a/src/currency.js b/src/currency.js
--- a/src/currency.js
+++ b/src/currency.js
@@ -80,6 +80,13 @@
     v = 0;
   }
\x20
+  if (!isFinite(v)) {
+    if (errorOnInvalid) {
+      throw Error('Invalid Input');
+    }
+    v = 0;
+  }
+
   if (!fromCents) {
     v *= precision;                  // scale number to integer value
     v = v.toFixed(4);                // Handle additional decimal for proper rounding.
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    bundle: "node",
    entry: "pkgs/core/src/index.ts",
    slug: "date-fns-year-token-width",
    file: "pkgs/core/src/parse/_lib/parsers/YearParser.ts",
    line: 38,
    project: "date-fns",
    title: "parse could not read a year wider than its token",
    summary:
      '`parse("2023", "yyy", reference)` was invalid, though `format` writes that text for the year.',
    example:
      "The table in this parser, copied from Unicode TR35, shows `yyy` writing `1234` for the year 1234 and `yyyy` writing `12345` for the year 12345. The parser read at most as many digits as the token had letters, so the extra digit was left over and the whole text failed. Any year wider than its token could not be read back, including `10000` with `yyyy`.",
    cause: "The fix reads every digit of the year and keeps `yy` as the two-digit form.",
    action: "parseWideYear()",
    observation: "keepsYear",
    actual: false,
    expected: true,
    invariant: "keepsSameYear",
    property:
      "The model formats the year 2023 with `yyy`, parses the text back, and `keepsSameYear` requires the result to keep that year.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ keepsYear = TRUE

State 2: <parseWideYear>
/\ tested = TRUE
/\ keepsYear = FALSE`,
    states: 2,
    model: `import { format, parse } from "./module.js";

let tested = false;
let keepsYear = true;

export const parseWideYear = () => {
  tested = true;
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(12);
  const reference = new Date(0);
  reference.setUTCFullYear(2000, 0, 1);
  const back = parse(format(date, "yyy"), "yyy", reference);
  keepsYear = Number.isFinite(back.getTime()) && back.getUTCFullYear() === 2023;
};

export const keepsSameYear = () => !tested || keepsYear;`,
    patch: `diff --git a/pkgs/core/src/parse/_lib/parsers/YearParser.ts b/pkgs/core/src/parse/_lib/parsers/YearParser.ts
--- a/pkgs/core/src/parse/_lib/parsers/YearParser.ts
+++ b/pkgs/core/src/parse/_lib/parsers/YearParser.ts
@@ -31,8 +31,8 @@
     });
\x20
     switch (token) {
-      case "y":
-        return mapValue(parseNDigits(4, dateString), valueCallback);
+      case "yy":
+        return mapValue(parseNDigits(2, dateString), valueCallback);
       case "yo":
         return mapValue(
           match.ordinalNumber(dateString, {
@@ -40,8 +40,14 @@
           }),
           valueCallback,
         );
-      default:
-        return mapValue(parseNDigits(token.length, dateString), valueCallback);
+      default: {
+        const year = dateString.match(/^\\d+/);
+        if (!year) return null;
+        return mapValue(
+          { value: Number(year[0]), rest: dateString.slice(year[0].length) },
+          valueCallback,
+        );
+      }
     }
   }
\x20
`,
  },
  {
    name: "bytes",
    version: "3.1.2",
    bundle: "node",
    entry: "index.js",
    slug: "bytes-unknown-unit",
    file: "index.js",
    line: 156,
    project: "bytes",
    title: "parse dropped a unit it did not know and returned the leading digits",
    summary: '`bytes.parse("1KiB")` returned 1 byte and `bytes.parse("12px")` returned 12.',
    example:
      "The documentation lists the units `b`, `kb`, `mb`, `gb`, `tb` and `pb`, and says the parser returns `null` on error. When the text did not match a supported unit, the parser ran `parseInt` over the leading digits and assumed bytes, so any unknown or malformed suffix was thrown away: `1KiB` (the powers-of-two spelling the same documentation describes) became one byte, `1e3kb` became one byte, and `12px` became twelve bytes. The caller had no way to tell that the unit was not understood.",
    cause:
      "The fix reads the whole string as a number when the unit-bearing pattern fails, so unknown trailing text yields `null`, while plain numbers still parse.",
    action: "checkUnknownUnit()",
    observation: "rejectedUnit",
    actual: false,
    expected: true,
    invariant: "rejectsUnknownUnit",
    property:
      'Node parses `"1KiB"` and `"12px"` and records whether each call returns `null`. The model checks the recorded answers, and `rejectsUnknownUnit` requires both to be rejected.',
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ rejectedUnit = FALSE

State 2: <checkUnknownUnit>
/\ tested = TRUE
/\ rejectedUnit = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let rejectedUnit = false;

export const checkUnknownUnit = () => {
  tested = true;
  rejectedUnit = outputs.rejectedUnsupportedUnit && outputs.rejectedJunkUnit;
};

export const rejectsUnknownUnit = () => !tested || rejectedUnit;`,
    record: `const { default: bytes } = await import("./module.js");

console.log(
  JSON.stringify({
    rejectedUnsupportedUnit: bytes.parse("1KiB") === null,
    rejectedJunkUnit: bytes.parse("12px") === null,
  }),
);`,
    patch: `diff --git a/index.js b/index.js
--- a/index.js
+++ b/index.js
@@ -154,7 +154,7 @@
\x20
   if (!results) {
     // Nothing could be extracted from the given string
-    floatValue = parseInt(val, 10);
+    floatValue = val.trim() === '' ? NaN : Number(val);
     unit = 'b'
   } else {
     // Retrieve the value and the unit
`,
  },
  {
    name: "luxon",
    version: "3.7.2",
    bundle: "node",
    entry: "src/luxon.js",
    slug: "luxon-negative-duration-iso",
    file: "src/duration.js",
    line: 547,
    project: "luxon",
    title: "toISO wrote the sign of a negative duration inside the string",
    summary:
      '`Duration.fromObject({ days: -1 }).toISO()` returned `"P-1D"`, which is not ISO 8601.',
    example:
      "`toISO` is documented as returning an ISO 8601 string, but it wrote each negative component with its own sign: a minus one day duration became `P-1D` and minus five hours thirty minutes became `PT-5H-30M`. ISO 8601 signs the whole duration, so the standard parsers that JavaScript ships, `Temporal.Duration.from`, accept `-P1D` and `-PT5H30M` and throw a `RangeError` on both of the strings luxon wrote. Only luxon's own lenient parser could read them back.",
    cause:
      "The fix writes one leading sign when every component is negative and emits the absolute values; a duration with mixed signs keeps the old per-component form, which ISO 8601 cannot express.",
    action: "checkNegativeDurationISO()",
    observation: "wroteIsoSign",
    actual: false,
    expected: true,
    invariant: "keepsIsoSign",
    property:
      "Node records the text of a negative day duration, a negative time duration and a positive duration. The model checks all three, and `keepsIsoSign` requires the negative ones to carry the ISO sign and the positive one to stay unchanged.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ wroteIsoSign = FALSE

State 2: <checkNegativeDurationISO>
/\ tested = TRUE
/\ wroteIsoSign = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let wroteIsoSign = false;

export const checkNegativeDurationISO = () => {
  tested = true;
  wroteIsoSign =
    outputs.negativeDays === "-P1D" &&
    outputs.negativeTime === "-PT5H30M" &&
    outputs.positive === "P3YT45S";
};

export const keepsIsoSign = () => !tested || wroteIsoSign;`,
    record: `const { Duration } = await import("./module.js");

console.log(
  JSON.stringify({
    negativeDays: Duration.fromObject({ days: -1 }).toISO(),
    negativeTime: Duration.fromObject({ hours: -5, minutes: -30 }).toISO(),
    positive: Duration.fromObject({ years: 3, seconds: 45 }).toISO(),
  }),
);`,
    patch: `diff --git a/src/duration.js b/src/duration.js
--- a/src/duration.js
+++ b/src/duration.js
@@ -548,19 +548,33 @@
     // we could use the formatter, but this is an easier way to get the minimum string
     if (!this.isValid) return null;
\x20
-    let s = "P";
-    if (this.years !== 0) s += this.years + "Y";
-    if (this.months !== 0 || this.quarters !== 0) s += this.months + this.quarters * 3 + "M";
-    if (this.weeks !== 0) s += this.weeks + "W";
-    if (this.days !== 0) s += this.days + "D";
+    const values = [
+      this.years,
+      this.months + this.quarters * 3,
+      this.weeks,
+      this.days,
+      this.hours,
+      this.minutes,
+      roundTo(this.seconds + this.milliseconds / 1000, 3),
+    ];
+    // ISO 8601 signs the whole duration, not each component, so an all-negative
+    // duration is written as -P1D rather than P-1D. Mixed signs have no ISO form.
+    const isNegative = values.some((value) => value < 0) && values.every((value) => value <= 0);
+    const scale = isNegative ? -1 : 1;
+
+    let s = isNegative ? "-P" : "P";
+    if (this.years !== 0) s += this.years * scale + "Y";
+    if (this.months !== 0 || this.quarters !== 0) s += (this.months + this.quarters * 3) * scale + "M";
+    if (this.weeks !== 0) s += this.weeks * scale + "W";
+    if (this.days !== 0) s += this.days * scale + "D";
     if (this.hours !== 0 || this.minutes !== 0 || this.seconds !== 0 || this.milliseconds !== 0)
       s += "T";
-    if (this.hours !== 0) s += this.hours + "H";
-    if (this.minutes !== 0) s += this.minutes + "M";
+    if (this.hours !== 0) s += this.hours * scale + "H";
+    if (this.minutes !== 0) s += this.minutes * scale + "M";
     if (this.seconds !== 0 || this.milliseconds !== 0)
       // this will handle "floating point madness" by removing extra decimal places
       // https://stackoverflow.com/questions/588004/is-floating-point-math-broken
-      s += roundTo(this.seconds + this.milliseconds / 1000, 3) + "S";
+      s += roundTo(this.seconds + this.milliseconds / 1000, 3) * scale + "S";
     if (s === "P") s += "T0S";
     return s;
   }
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hy/_lib/match/index.ts",
    line: 48,
    project: "date-fns",
    slug: "date-fns-armenian-month-parse",
    title: "parse read the Armenian June as January",
    summary: '`parse("հունիս", "MMMM", reference, { locale: hy })` returned January.',
    example:
      "The Armenian locale writes `հունիս` for June, but its pattern for January is `^հու`, which also matches the first three letters of `հունիս`. January comes first in the list, so the parser stopped there and returned January. Every Armenian date formatted with the full month name and parsed back moved to the start of the year.",
    cause: "The fix narrows January's pattern to `^հունվ`.",
    action: "checkArmenianMonth()",
    observation: "parsedMonth",
    actual: 0,
    expected: 5,
    invariant: "keepsMonth",
    property:
      "Node formats June with the Armenian locale, parses the text back and records the month. The model checks it, and `keepsMonth` requires the parsed date to stay in June.",
    trace: String.raw`
/\ tested = FALSE
/\ parsedMonth = 0

State 2: <checkArmenianMonth>
/\ tested = TRUE
/\ parsedMonth = 0`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedMonth = 0;

export const checkArmenianMonth = () => {
  tested = true;
  parsedMonth = outputs.month;
};

export const keepsMonth = () => !tested || parsedMonth === 5;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hy } = await import("./package/pkgs/core/src/locale/hy/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "MMMM", { locale: hy });
console.log(JSON.stringify({ month: parse(text, "MMMM", reference, { locale: hy }).getUTCMonth() }));`,
    patch: `diff --git a/pkgs/core/src/locale/hy/_lib/match/index.ts b/pkgs/core/src/locale/hy/_lib/match/index.ts
--- a/pkgs/core/src/locale/hy/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hy/_lib/match/index.ts
@@ -45,7 +45,7 @@
     /^դ/i,
   ] as const,
   any: [
-    /^հու/i,
+    /^հունվ/i,
     /^փ/i,
     /^մար/i,
     /^ա/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/km/_lib/match/index.ts",
    line: 71,
    project: "date-fns",
    slug: "date-fns-khmer-weekday-parse",
    title: "parse read the Khmer Thursday as Wednesday",
    summary: '`parse("ព្រហស្បតិ៍", "EEEE", reference, { locale: km })` returned Wednesday.',
    example:
      "The Khmer locale writes `ព្រហស្បតិ៍` for Thursday, but its pattern for Wednesday is `^ព`, which also matches the first letter of the Thursday name. Wednesday comes first in the list, so the parser stopped there and returned Wednesday. A weekday taken from Khmer text was one day early.",
    cause: "The fix makes Wednesday's pattern `^ព(?!្)`, so it no longer matches the Thursday name.",
    action: "checkKhmerWeekday()",
    observation: "parsedWeekday",
    actual: 3,
    expected: 4,
    invariant: "keepsWeekday",
    property:
      "Node formats a Thursday with the Khmer locale, parses the text back and records the weekday. The model checks it, and `keepsWeekday` requires the parsed date to stay on Thursday.",
    trace: String.raw`
/\ tested = FALSE
/\ parsedWeekday = 3

State 2: <checkKhmerWeekday>
/\ tested = TRUE
/\ parsedWeekday = 3`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedWeekday = 3;

export const checkKhmerWeekday = () => {
  tested = true;
  parsedWeekday = outputs.weekday;
};

export const keepsWeekday = () => !tested || parsedWeekday === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { km } = await import("./package/pkgs/core/src/locale/km/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "EEEE", { locale: km });
console.log(JSON.stringify({ weekday: parse(text, "EEEE", reference, { locale: km }).getUTCDay() }));`,
    patch: `diff --git a/pkgs/core/src/locale/km/_lib/match/index.ts b/pkgs/core/src/locale/km/_lib/match/index.ts
--- a/pkgs/core/src/locale/km/_lib/match/index.ts
+++ b/pkgs/core/src/locale/km/_lib/match/index.ts
@@ -68,7 +68,7 @@
 };
 const parseDayPatterns = {
   narrow: [/^អា/i, /^ច/i, /^អ/i, /^ព/i, /^ព្រ/i, /^សុ/i, /^ស/i] as const,
-  any: [/^អា/i, /^ច/i, /^អ/i, /^ព/i, /^ព្រ/i, /^សុ/i, /^សៅ/i] as const,
+  any: [/^អា/i, /^ច/i, /^អ/i, /^ព(?!្)/i, /^ព្រ/i, /^សុ/i, /^សៅ/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/kk/_lib/match/index.ts",
    line: 39,
    project: "date-fns",
    slug: "date-fns-kazakh-month-parse",
    title: "parse read the Kazakh June as May",
    summary: "`parse` returned May for `маусым`, the Kazakh name for June.",
    example:
      "The Kazakh pattern for May is `^м`, which also matches the first letter of `маусым`, and May comes first in the table. A June date written with its full month name and parsed back moved to May, so month arithmetic on Kazakh input was off by one.",
    cause: "The fix narrows the May pattern to `^мам`.",
    action: "checkKazakhMonth()",
    observation: "parsedValue",
    actual: 4,
    expected: 5,
    invariant: "keepsMonth",
    property:
      "Node formats June with the Kazakh locale, parses the text back and records the month. The model checks it, and `keepsMonth` requires the parsed date to stay in June.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = 4

State 2: <checkKazakhMonth>
/\ tested = TRUE
/\ parsedValue = 4`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = 4;

export const checkKazakhMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 5;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { kk } = await import("./package/pkgs/core/src/locale/kk/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "MMMM", { locale: kk });
const back = parse(text, "MMMM", reference, { locale: kk });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/kk/_lib/match/index.ts b/pkgs/core/src/locale/kk/_lib/match/index.ts
--- a/pkgs/core/src/locale/kk/_lib/match/index.ts
+++ b/pkgs/core/src/locale/kk/_lib/match/index.ts
@@ -63,8 +63,8 @@
     /^а/i,
     /^н/i,
     /^с/i,
+    /^мам/i,
     /^м/i,
-    /^м/i,
     /^ш/i,
     /^т/i,
     /^қ/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/lv/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-latvian-weekday-parse",
    title: "parse read the Latvian Friday as Monday",
    summary: "`parse` returned Monday for `piektdienā`, the Latvian form of Friday.",
    example:
      "The Latvian pattern for Monday is `^pi`, which also matches the first two letters of `piektdienā`, the form the locale writes for Friday, and Monday comes first. A Friday taken from Latvian text became Monday.",
    cause: "The fix narrows the Monday pattern to `^pir`.",
    action: "checkLatvianWeekday()",
    observation: "parsedValue",
    actual: 1,
    expected: 5,
    invariant: "keepsWeekday",
    property:
      "Node formats a Friday with the Latvian locale, parses the text back and records the weekday. The model checks it, and `keepsWeekday` requires the parsed date to stay on Friday.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = 1

State 2: <checkLatvianWeekday>
/\ tested = TRUE
/\ parsedValue = 1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = 1;

export const checkLatvianWeekday = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsWeekday = () => !tested || parsedValue === 5;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { lv } = await import("./package/pkgs/core/src/locale/lv/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 6, 12);
const text = format(date, "EEEE", { locale: lv });
const back = parse(text, "EEEE", reference, { locale: lv });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/lv/_lib/match/index.ts b/pkgs/core/src/locale/lv/_lib/match/index.ts
--- a/pkgs/core/src/locale/lv/_lib/match/index.ts
+++ b/pkgs/core/src/locale/lv/_lib/match/index.ts
@@ -71,7 +71,7 @@
 };
 const parseDayPatterns = {
   narrow: [/^s/i, /^p/i, /^o/i, /^t/i, /^c/i, /^p/i, /^s/i] as const,
-  any: [/^sv/i, /^pi/i, /^o/i, /^t/i, /^c/i, /^p/i, /^se/i] as const,
+  any: [/^sv/i, /^pir/i, /^o/i, /^t/i, /^c/i, /^p/i, /^se/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/mn/_lib/match/index.ts",
    line: 54,
    project: "date-fns",
    slug: "date-fns-mongolian-month-parse",
    title: "parse read the Mongolian December as January",
    summary: "`parse` returned January for `12-р сар`, the Mongolian abbreviation for December.",
    example:
      "The January pattern is `^(1|нэгдүгээр)`, and `12-р сар` starts with a `1`, so December matched January before its own `12` entry could run. Every abbreviated December moved to the start of the year.",
    cause:
      "The fix requires the full `1-р` for the numeric January form, which `12-р` does not match.",
    action: "checkMongolianMonth()",
    observation: "parsedValue",
    actual: 0,
    expected: 11,
    invariant: "keepsMonth",
    property:
      "Node formats December with the Mongolian locale, parses the text back and records the month. The model checks it, and `keepsMonth` requires the parsed date to stay in December.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = 0

State 2: <checkMongolianMonth>
/\ tested = TRUE
/\ parsedValue = 0`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = 0;

export const checkMongolianMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 11;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { mn } = await import("./package/pkgs/core/src/locale/mn/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 11, 15, 12);
const text = format(date, "MMM", { locale: mn });
const back = parse(text, "MMM", reference, { locale: mn });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/mn/_lib/match/index.ts b/pkgs/core/src/locale/mn/_lib/match/index.ts
--- a/pkgs/core/src/locale/mn/_lib/match/index.ts
+++ b/pkgs/core/src/locale/mn/_lib/match/index.ts
@@ -51,7 +51,7 @@
     /^xii$/i,
   ] as const,
   any: [
-    /^(1|нэгдүгээр)/i,
+    /^(1-р|нэгдүгээр)/i,
     /^(2|хоёрдугаар)/i,
     /^(3|гуравдугаар)/i,
     /^(4|дөрөвдүгээр)/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/is/_lib/match/index.ts",
    line: 30,
    project: "date-fns",
    slug: "date-fns-icelandic-month-parse",
    title: "parse could not read the Icelandic month names its formatter writes",
    summary:
      "`parse` rejected `janúar` and `des.`, which the Icelandic locale writes for January and December.",
    example:
      "The match patterns spelled wide January without its accent (`januar`) and the abbreviations with letters the locale does not use (`mars.`, `apríl.`, `águst`, `sep.`, `oct.`, `nov.`, `dec.`), while the formatter writes `mars`, `apríl`, `ágúst`, `sept.`, `okt.`, `nóv.` and `des.`. A date formatted in Icelandic and parsed back was invalid.",
    cause: "The fix spells the patterns the way the locale writes the names.",
    action: "checkIcelandicMonth()",
    observation: "parsedValue",
    actual: -1,
    expected: 0,
    invariant: "keepsMonth",
    property:
      "Node formats January with the Icelandic locale, parses the text back and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires January.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkIcelandicMonth>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkIcelandicMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { is } = await import("./package/pkgs/core/src/locale/is/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "MMMM", { locale: is });
const back = parse(text, "MMMM", reference, { locale: is });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/is/_lib/match/index.ts b/pkgs/core/src/locale/is/_lib/match/index.ts
--- a/pkgs/core/src/locale/is/_lib/match/index.ts
+++ b/pkgs/core/src/locale/is/_lib/match/index.ts
@@ -27,8 +27,8 @@
 const matchMonthPatterns = {
   narrow: /^[jfmásónd]/i,
   abbreviated:
-    /^(jan\\.|feb\\.|mars\\.|apríl\\.|maí|júní|júlí|águst|sep\\.|oct\\.|nov\\.|dec\\.)/i,
-  wide: /^(januar|febrúar|mars|apríl|maí|júní|júlí|águst|september|október|nóvember|desember)/i,
+    /^(jan\\.|feb\\.|mars|apríl|maí|júní|júlí|ágúst|sept\\.|okt\\.|nóv\\.|des\\.)/i,
+  wide: /^(janúar|febrúar|mars|apríl|maí|júní|júlí|ágúst|september|október|nóvember|desember)/i,
 };
\x20
 const parseMonthPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ro/_lib/match/index.ts",
    line: 72,
    project: "date-fns",
    slug: "date-fns-romanian-weekday-parse",
    title: "parse could not read the Romanian Sunday",
    summary: "`parse` rejected `duminică`, the Romanian name for Sunday.",
    example:
      "The wide day pattern spelled `duminica` without the final `ă` and `marţi` with the cedilla `ţ`, while the locale writes `duminică` and `marți`. Sunday, and every name with the comma-below diacritics, failed to parse.",
    cause: "The fix uses the letters the locale writes.",
    action: "checkRomanianWeekday()",
    observation: "parsedValue",
    actual: -1,
    expected: 0,
    invariant: "keepsWeekday",
    property:
      "Node formats a Sunday with the Romanian locale, parses the text back and records the weekday, or minus one when the parse fails. The model checks it, and `keepsWeekday` requires Sunday.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkRomanianWeekday>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkRomanianWeekday = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsWeekday = () => !tested || parsedValue === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ro } = await import("./package/pkgs/core/src/locale/ro/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "EEEE", { locale: ro });
const back = parse(text, "EEEE", reference, { locale: ro });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ro/_lib/match/index.ts b/pkgs/core/src/locale/ro/_lib/match/index.ts
--- a/pkgs/core/src/locale/ro/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ro/_lib/match/index.ts
@@ -69,7 +69,7 @@
   narrow: /^[dlmjvs]/i,
   short: /^(d|l|ma|mi|j|v|s)/i,
   abbreviated: /^(dum|lun|mar|mie|jo|vi|sâ)/i,
-  wide: /^(duminica|luni|marţi|miercuri|joi|vineri|sâmbătă)/i,
+  wide: /^(duminică|luni|marți|miercuri|joi|vineri|sâmbătă)/i,
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^m/i, /^j/i, /^v/i, /^s/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/mt/_lib/match/index.ts",
    line: 76,
    project: "date-fns",
    slug: "date-fns-maltese-weekday-parse",
    title: "parse could not read the Maltese Thursday",
    summary: "`parse` rejected `Il-Ħamis`, the Maltese name for Thursday.",
    example:
      "The Thursday parse pattern spelled the name with a plain `h` instead of the barred `ħ`, so the `ħ` in `Il-Ħamis` never matched and the whole text was invalid.",
    cause: "The fix spells `ħam` with the barred letter.",
    action: "checkMalteseWeekday()",
    observation: "parsedValue",
    actual: -1,
    expected: 4,
    invariant: "keepsWeekday",
    property:
      "Node formats a Thursday with the Maltese locale, parses the text back and records the weekday, or minus one when the parse fails. The model checks it, and `keepsWeekday` requires Thursday.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkMalteseWeekday>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkMalteseWeekday = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsWeekday = () => !tested || parsedValue === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { mt } = await import("./package/pkgs/core/src/locale/mt/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "EEEE", { locale: mt });
const back = parse(text, "EEEE", reference, { locale: mt });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/mt/_lib/match/index.ts b/pkgs/core/src/locale/mt/_lib/match/index.ts
--- a/pkgs/core/src/locale/mt/_lib/match/index.ts
+++ b/pkgs/core/src/locale/mt/_lib/match/index.ts
@@ -73,7 +73,7 @@
     /^(it-)?tn/i,
     /^(it-)?tl/i,
     /^(l-)?er/i,
-    /^(il-)?ham/i,
+    /^(il-)?ħam/i,
     /^(il-)?ġi/i,
     /^(is-)?si/i,
   ] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/te/_lib/match/index.ts",
    line: 30,
    project: "date-fns",
    slug: "date-fns-telugu-month-parse",
    title: "parse could not read the Telugu abbreviated December",
    summary: "`parse` rejected `డిసెం`, the Telugu abbreviation for December.",
    example:
      "The abbreviated pattern ended at `డిసె`, but the locale writes `డిసెం`, and the same held for `సెప్టెం` and `నవం`. The leftover character made the whole text invalid.",
    cause: "The fix keeps the full abbreviations.",
    action: "checkTeluguMonth()",
    observation: "parsedValue",
    actual: -1,
    expected: 11,
    invariant: "keepsMonth",
    property:
      "Node formats December with the Telugu locale, parses the text back and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires December.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkTeluguMonth>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkTeluguMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 11;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { te } = await import("./package/pkgs/core/src/locale/te/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 11, 15, 12);
const text = format(date, "MMM", { locale: te });
const back = parse(text, "MMM", reference, { locale: te });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/te/_lib/match/index.ts b/pkgs/core/src/locale/te/_lib/match/index.ts
--- a/pkgs/core/src/locale/te/_lib/match/index.ts
+++ b/pkgs/core/src/locale/te/_lib/match/index.ts
@@ -27,7 +27,7 @@
\x20
 const matchMonthPatterns = {
   narrow: /^(జూ|జు|జ|ఫి|మా|ఏ|మే|ఆ|సె|అ|న|డి)/i,
-  abbreviated: /^(జన|ఫిబ్ర|మార్చి|ఏప్రి|మే|జూన్|జులై|ఆగ|సెప్|అక్టో|నవ|డిసె)/i,
+  abbreviated: /^(జన|ఫిబ్ర|మార్చి|ఏప్రి|మే|జూన్|జులై|ఆగ|సెప్టెం|అక్టో|నవం|డిసెం)/i,
   wide: /^(జనవరి|ఫిబ్రవరి|మార్చి|ఏప్రిల్|మే|జూన్|జులై|ఆగస్టు|సెప్టెంబర్|అక్టోబర్|నవంబర్|డిసెంబర్)/i,
 };
 const parseMonthPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/bs/_lib/match/index.ts",
    line: 71,
    project: "date-fns",
    slug: "date-fns-bosnian-weekday-parse",
    title: "parse could not read the Bosnian day names",
    summary: "`parse` rejected every Bosnian day name, such as `nedjelja` for Sunday.",
    example:
      "The Bosnian day parse table held English prefixes (`su`, `m`, `tu`, `w`, `th`, `f`, `sa`) that match none of `nedjelja`, `ponedjeljak`, `utorak`, `srijeda`, `četvrtak`, `petak` or `subota`, so a weekday taken from Bosnian text was always invalid.",
    cause: "The fix uses the Bosnian prefixes (`ne`, `po`, `ut`, `sr`, `če`, `pe`, `su`).",
    action: "checkBosnianWeekday()",
    observation: "parsedValue",
    actual: -1,
    expected: 0,
    invariant: "keepsWeekday",
    property:
      "Node formats a Sunday with the Bosnian locale, parses the text back and records the weekday, or minus one when the parse fails. The model checks it, and `keepsWeekday` requires Sunday.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkBosnianWeekday>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkBosnianWeekday = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsWeekday = () => !tested || parsedValue === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { bs } = await import("./package/pkgs/core/src/locale/bs/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "EEEE", { locale: bs });
const back = parse(text, "EEEE", reference, { locale: bs });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/bs/_lib/match/index.ts b/pkgs/core/src/locale/bs/_lib/match/index.ts
--- a/pkgs/core/src/locale/bs/_lib/match/index.ts
+++ b/pkgs/core/src/locale/bs/_lib/match/index.ts
@@ -67,8 +67,8 @@
   wide: /^(nedjelja|ponedjeljak|utorak|srijeda|(četvrtak|cetvrtak)|petak|subota)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^n/i, /^p/i, /^u/i, /^s/i, /^č/i, /^p/i, /^s/i] as const,
+  any: [/^ne/i, /^po/i, /^ut/i, /^sr/i, /^če/i, /^pe/i, /^su/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gl/_lib/match/index.ts",
    line: 57,
    project: "date-fns",
    slug: "date-fns-galician-month-parse",
    title: "parse could not read the Galician June",
    summary: "`parse` rejected `xuño`, the Galician name for June.",
    example:
      "The Galician parse pattern for June was `^xun`, but the locale writes `xuño`, with `ñ` as the third letter. June could not be parsed from its full Galician name, while the surrounding months worked.",
    cause: "The fix spells the pattern `^xuñ`.",
    action: "checkGalicianMonth()",
    observation: "parsedValue",
    actual: -1,
    expected: 5,
    invariant: "keepsMonth",
    property:
      "Node formats June with the Galician locale, parses the text back and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires June.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkGalicianMonth>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkGalicianMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 5;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gl } = await import("./package/pkgs/core/src/locale/gl/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "MMMM", { locale: gl });
const back = parse(text, "MMMM", reference, { locale: gl });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gl/_lib/match/index.ts b/pkgs/core/src/locale/gl/_lib/match/index.ts
--- a/pkgs/core/src/locale/gl/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gl/_lib/match/index.ts
@@ -54,7 +54,7 @@
     /^mar/i,
     /^abr/i,
     /^mai/i,
-    /^xun/i,
+    /^xu[nñ]/i,
     /^xul/i,
     /^ago/i,
     /^set/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ckb/_lib/match/index.ts",
    line: 78,
    project: "date-fns",
    slug: "date-fns-kurdish-weekday-parse",
    title: "parse could not read the Kurdish day names",
    summary: "`parse` rejected every Central Kurdish day name, such as `پێنج شەمە` for Thursday.",
    example:
      "The day parse table held English prefixes (`su`, `m`, `tu`, `w`, `th`, `f`, `sa`) while the match table is written in the Kurdish script, so no day name could resolve and every Kurdish weekday was invalid.",
    cause:
      "The fix uses the Kurdish letters the locale writes (`ی`, `د`, `س`, `چ`, `پ`, `ه`, `ش`).",
    action: "checkKurdishWeekday()",
    observation: "parsedValue",
    actual: -1,
    expected: 4,
    invariant: "keepsWeekday",
    property:
      "Node formats a Thursday with the Central Kurdish locale, parses the text back and records the weekday, or minus one when the parse fails. The model checks it, and `keepsWeekday` requires Thursday.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkKurdishWeekday>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkKurdishWeekday = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsWeekday = () => !tested || parsedValue === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ckb } = await import("./package/pkgs/core/src/locale/ckb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "EEEE", { locale: ckb });
const back = parse(text, "EEEE", reference, { locale: ckb });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ckb/_lib/match/index.ts b/pkgs/core/src/locale/ckb/_lib/match/index.ts
--- a/pkgs/core/src/locale/ckb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ckb/_lib/match/index.ts
@@ -74,8 +74,8 @@
   wide: /^(یەک شەمە|دوو شەمە|سێ شەمە|چوار شەمە|پێنج شەمە|هەینی|شەمە)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
+  any: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hr/_lib/match/index.ts",
    line: 71,
    project: "date-fns",
    slug: "date-fns-croatian-weekday-parse",
    title: "parse could not read the Croatian day names",
    summary:
      "`parse` rejected `nedjelja`, the Croatian name for Sunday, and read `subota` as Sunday.",
    example:
      "The Croatian day parse table held English prefixes (`su`, `m`, `tu`, `w`, `th`, `f`, `sa`) that match none of `nedjelja`, `ponedjeljak`, `utorak`, `srijeda`, `četvrtak`, `petak` or `subota`, with one exception: `subota` starts with `su`, so Saturday parsed as Sunday and the other days were invalid.",
    cause: "The fix uses the Croatian prefixes (`ne`, `po`, `ut`, `sr`, `če`, `pe`, `su`).",
    action: "checkCroatianWeekday()",
    observation: "parsedValue",
    actual: -1,
    expected: 0,
    invariant: "keepsWeekday",
    property:
      "Node formats a Sunday with the Croatian locale, parses the text back and records the weekday, or minus one when the parse fails. The model checks it, and `keepsWeekday` requires Sunday.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkCroatianWeekday>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkCroatianWeekday = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsWeekday = () => !tested || parsedValue === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hr } = await import("./package/pkgs/core/src/locale/hr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "EEEE", { locale: hr });
const back = parse(text, "EEEE", reference, { locale: hr });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/hr/_lib/match/index.ts b/pkgs/core/src/locale/hr/_lib/match/index.ts
--- a/pkgs/core/src/locale/hr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hr/_lib/match/index.ts
@@ -81,8 +81,8 @@
   wide: /^(nedjelja|ponedjeljak|utorak|srijeda|(četvrtak|cetvrtak)|petak|subota)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^n/i, /^p/i, /^u/i, /^s/i, /^č/i, /^p/i, /^s/i] as const,
+  any: [/^ne/i, /^po/i, /^ut/i, /^sr/i, /^če/i, /^pe/i, /^su/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/af/_lib/match/index.ts",
    line: 30,
    project: "date-fns",
    slug: "date-fns-afrikaans-month-parse",
    title: "parse could not read the Afrikaans December",
    summary: "`parse` rejected `Desember` and `Des`, the Afrikaans forms of December.",
    example:
      "The locale writes `Desember` and `Des`, but both the abbreviated match pattern and the parse table spelled December `Dec`, and the parse table held only abbreviations, so `Maart` failed too. A December formatted in Afrikaans and parsed back was invalid.",
    cause:
      "The fix spells December `Des` in the matcher and accepts the full `Desember` and `Maart` in the parse table.",
    action: "checkAfrikaansMonth()",
    observation: "parsedValue",
    actual: -1,
    expected: 11,
    invariant: "keepsMonth",
    property:
      "Node formats December with the Afrikaans locale, parses the text back and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires December.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkAfrikaansMonth>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkAfrikaansMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 11;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { af } = await import("./package/pkgs/core/src/locale/af/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 11, 15, 12);
const text = format(date, "MMMM", { locale: af });
const back = parse(text, "MMMM", reference, { locale: af });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/af/_lib/match/index.ts b/pkgs/core/src/locale/af/_lib/match/index.ts
--- a/pkgs/core/src/locale/af/_lib/match/index.ts
+++ b/pkgs/core/src/locale/af/_lib/match/index.ts
@@ -26,7 +26,7 @@
\x20
 const matchMonthPatterns = {
   narrow: /^[jfmasond]/i,
-  abbreviated: /^(Jan|Feb|Mrt|Apr|Mei|Jun|Jul|Aug|Sep|Okt|Nov|Dec)\\.?/i,
+  abbreviated: /^(Jan|Feb|Mrt|Apr|Mei|Jun|Jul|Aug|Sep|Okt|Nov|Des)\\.?/i,
   wide: /^(Januarie|Februarie|Maart|April|Mei|Junie|Julie|Augustus|September|Oktober|November|Desember)/i,
 };
 const parseMonthPatterns = {
@@ -47,7 +47,7 @@
   any: [
     /^Jan/i,
     /^Feb/i,
-    /^Mrt/i,
+    /^(Mrt|Maart)/i,
     /^Apr/i,
     /^Mei/i,
     /^Jun/i,
@@ -56,7 +56,7 @@
     /^Sep/i,
     /^Okt/i,
     /^Nov/i,
-    /^Dec/i,
+    /^(Des|Desember)/i,
   ] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ka/_lib/match/index.ts",
    line: 31,
    project: "date-fns",
    slug: "date-fns-georgian-month-parse",
    title: "parse could not read the Georgian month names",
    summary: "`parse` rejected `იანვარი`, the Georgian name for January.",
    example:
      "The month match pattern stopped after the first two letters of the name, so `იანვარი` left `ნვარი` unread and the whole text was rejected. No full Georgian month name could be parsed.",
    cause:
      "The fix matches the whole month name, or the shorter form when that is what the text holds, and maps each form to its month.",
    action: "checkGeorgianMonth()",
    observation: "parsedValue",
    actual: -1,
    expected: 0,
    invariant: "keepsMonth",
    property:
      "Node formats January with the Georgian locale, parses the text back and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires January.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkGeorgianMonth>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkGeorgianMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ka } = await import("./package/pkgs/core/src/locale/ka/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "MMMM", { locale: ka });
const back = parse(text, "MMMM", reference, { locale: ka });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ka/_lib/match/index.ts b/pkgs/core/src/locale/ka/_lib/match/index.ts
--- a/pkgs/core/src/locale/ka/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ka/_lib/match/index.ts
@@ -28,15 +28,15 @@
 };
\x20
 const matchMonthPatterns = {
-  any: /^(ია|თე|მა|აპ|მს|ვნ|ვლ|აგ|სე|ოქ|ნო|დე)/i,
+  any: /^(იანვარი|თებერვალი|მარტი|აპრილი|მაისი|ივნისი|ივლისი|აგვისტო|სექტემბერი|ოქტომბერი|ნოემბერი|დეკემბერი|იან|თებ|მარ|აპრ|მაი|ივნ|ივლ|აგვ|სექ|ოქტ|ნოე|დეკ|ია|თე|მა|აპ|მს|ვნ|ვლ|აგ|სე|ოქ|ნო|დე)/i,
 };
 const parseMonthPatterns = {
   any: [
     /^ია/i,
     /^თ/i,
-    /^მარ/i,
+    /^მა(რ|$)/i,
     /^აპ/i,
-    /^მაი/i,
+    /^(მაი|მს)/i,
     /^ი?ვნ/i,
     /^ი?ვლ/i,
     /^აგ/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ckb/_lib/match/index.ts",
    line: 49,
    project: "date-fns",
    slug: "date-fns-kurdish-month-parse",
    title: "parse read the Kurdish January as December",
    summary: "`parse` returned December for `کانوونی دووەم`, the Central Kurdish name for January.",
    example:
      "The entry for December was written `/^|کان-یەک/`, and its empty first alternative matches any text, so every month that the earlier entries did not claim fell through to December. September, October and November also matched only their abbreviated spellings, which the formatter does not write.",
    cause:
      "The fix removes the empty alternative and accepts both the abbreviated and the full spellings.",
    action: "checkKurdishMonth()",
    observation: "parsedValue",
    actual: 11,
    expected: 0,
    invariant: "keepsMonth",
    property:
      "Node formats January with the Central Kurdish locale, parses the text back and records the month. The model checks it, and `keepsMonth` requires January.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = 11

State 2: <checkKurdishMonth>
/\ tested = TRUE
/\ parsedValue = 11`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = 11;

export const checkKurdishMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ckb } = await import("./package/pkgs/core/src/locale/ckb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "MMMM", { locale: ckb });
const back = parse(text, "MMMM", reference, { locale: ckb });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ckb/_lib/match/index.ts b/pkgs/core/src/locale/ckb/_lib/match/index.ts
--- a/pkgs/core/src/locale/ckb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ckb/_lib/match/index.ts
@@ -52,7 +52,7 @@
     /^ک-ی/i,
   ] as const,
   any: [
-    /^کان-دوو/i,
+    /^(کان-دوو|کانوونی دووەم)/i,
     /^شوب/i,
     /^ئاد/i,
     /^نیس/i,
@@ -60,10 +60,10 @@
     /^حوز/i,
     /^تەم/i,
     /^ئاب/i,
-    /^ئەل/i,
-    /^تش-یەک/i,
-    /^تش-دوو/i,
-    /^|کان-یەک/i,
+    /^(ئەل|ئەیل)/i,
+    /^(تش-یەک|تشرینی یەکەم)/i,
+    /^(تش-دوو|تشرینی دووەم)/i,
+    /^(کان-یەک|کانوونی یەکەم)/i,
   ] as const,
 };
\x20
@@ -74,8 +74,8 @@
   wide: /^(یەک شەمە|دوو شەمە|سێ شەمە|چوار شەمە|پێنج شەمە|هەینی|شەمە)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
+  any: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gd/_lib/match/index.ts",
    line: 53,
    project: "date-fns",
    slug: "date-fns-gaelic-month-parse",
    title: "parse could not read the Gaelic months as the locale writes them",
    summary:
      "`parse` rejected `Am Faoilleach`, the Gaelic name for January, and read `Dùbh` as October.",
    example:
      "The month patterns were written for the bare names (`fa`, `ge`, `mà`, …), but the locale writes every full name with its article (`Am Faoilleach`, `An Gearran`, `An t-Iuchar`), so each full name was rejected. October and December also shared the single pattern `^d`, and the abbreviated December `Dùbh` therefore became October.",
    cause: "The fix allows the article in front of each pattern and tells `dà` from `dù`.",
    action: "checkGaelicMonth()",
    observation: "parsedValue",
    actual: -1,
    expected: 0,
    invariant: "keepsMonth",
    property:
      "Node formats January with the Scottish Gaelic locale, parses the text back and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires January.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkGaelicMonth>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkGaelicMonth = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsMonth = () => !tested || parsedValue === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gd } = await import("./package/pkgs/core/src/locale/gd/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "MMMM", { locale: gd });
const back = parse(text, "MMMM", reference, { locale: gd });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gd/_lib/match/index.ts b/pkgs/core/src/locale/gd/_lib/match/index.ts
--- a/pkgs/core/src/locale/gd/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gd/_lib/match/index.ts
@@ -45,18 +45,18 @@
     /^d/i,
   ] as const,
   any: [
-    /^fa/i,
-    /^ge/i,
-    /^mà/i,
-    /^gi/i,
-    /^c/i,
-    /^ò/i,
-    /^i/i,
-    /^l/i,
-    /^su/i,
-    /^d/i,
-    /^sa/i,
-    /^d/i,
+    /^(am )?fa/i,
+    /^(an )?ge/i,
+    /^(am )?mà/i,
+    /^(an )?gi/i,
+    /^(an )?c/i,
+    /^(an t-)?ò/i,
+    /^(an t-)?i/i,
+    /^(an )?l/i,
+    /^(an t-)?su/i,
+    /^(an )?dà/i,
+    /^(an t-)?sa/i,
+    /^(an )?dù/i,
   ] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gd/_lib/match/index.ts",
    line: 70,
    project: "date-fns",
    slug: "date-fns-gaelic-weekday-parse",
    title: "parse read the Gaelic Thursday as Sunday",
    summary: "`parse` returned Sunday for `Diardaoin`, the Gaelic name for Thursday.",
    example:
      "Every Gaelic day name starts with `Di`, and the parse table held only the first letter (`d`, `l`, `m`, …). `Diardaoin` and `Dihaoine` both matched the Sunday entry, and Tuesday to Saturday were unreachable.",
    cause:
      "The fix matches the letters after `Di`, or the short form that the abbreviated and narrow widths write.",
    action: "checkGaelicWeekday()",
    observation: "parsedValue",
    actual: 0,
    expected: 4,
    invariant: "keepsWeekday",
    property:
      "Node formats a Thursday with the Scottish Gaelic locale, parses the text back and records the weekday. The model checks it, and `keepsWeekday` requires Thursday.",
    trace: String.raw`/\ tested = FALSE
/\ parsedValue = 0

State 2: <checkGaelicWeekday>
/\ tested = TRUE
/\ parsedValue = 0`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = 0;

export const checkGaelicWeekday = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsWeekday = () => !tested || parsedValue === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gd } = await import("./package/pkgs/core/src/locale/gd/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "EEEE", { locale: gd });
const back = parse(text, "EEEE", reference, { locale: gd });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gd/_lib/match/index.ts b/pkgs/core/src/locale/gd/_lib/match/index.ts
--- a/pkgs/core/src/locale/gd/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gd/_lib/match/index.ts
@@ -68,7 +68,7 @@
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^c/i, /^a/i, /^h/i, /^s/i] as const,
-  any: [/^d/i, /^l/i, /^m/i, /^c/i, /^a/i, /^h/i, /^s/i] as const,
+  any: [/^(did|dò)/i, /^(dil|lu)/i, /^(dim|mà)/i, /^(dic|ci)/i, /^(dia|ar)/i, /^(dih|ha)/i, /^(dis|sa)/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/bn/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-bengali-ordinal-parse",
    title: "parse could not read the Bengali ordinals its formatter writes",
    summary:
      '`parse("১লা", "do", reference, { locale: bn })` was invalid, and so was every other Bengali day ordinal.',
    example:
      "The formatter writes Bengali digits with the date suffixes `লা`, `রা`, `ঠা`, `ই` or `শে` (`১লা`, `২রা`, `৪ঠা`, `৫ই`, `১৯শে`), but the match pattern expected ASCII digits and listed none of `লা`, `রা` or `ঠা`. No Bengali day ordinal parsed, so a day taken from Bengali text was always invalid.",
    cause:
      "The fix matches the Bengali digits and suffixes, and converts the digits to Latin before reading the number.",
    action: "checkBengaliOrdinal()",
    observation: "parsedValue",
    actual: -1,
    expected: 1,
    invariant: "keepsDay",
    property:
      "Node formats the first of the month with the Bengali locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the first.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ parsedValue = -1

State 2: <checkBengaliOrdinal>
/\ tested = TRUE
/\ parsedValue = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedValue = -1;

export const checkBengaliOrdinal = () => {
  tested = true;
  parsedValue = outputs.value;
};

export const keepsDay = () => !tested || parsedValue === 1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { bn } = await import("./package/pkgs/core/src/locale/bn/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "do", { locale: bn });
const back = parse(text, "do", reference, { locale: bn });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDate(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/bn/_lib/match/index.ts b/pkgs/core/src/locale/bn/_lib/match/index.ts
--- a/pkgs/core/src/locale/bn/_lib/match/index.ts
+++ b/pkgs/core/src/locale/bn/_lib/match/index.ts
@@ -3,8 +3,13 @@
 import { buildMatchFn } from "../../../_lib/buildMatchFn/index.ts";
 import { buildMatchPatternFn } from "../../../_lib/buildMatchPatternFn/index.ts";
\x20
-const matchOrdinalNumberPattern = /^(\\d+)(ম|য়|র্থ|ষ্ঠ|শে|ই|তম)?/i;
-const parseOrdinalNumberPattern = /\\d+/i;
+const matchOrdinalNumberPattern = /^([০-৯]+)(লা|রা|ঠা|ম|য়|র্থ|ষ্ঠ|শে|ই|তম)?/i;
+const parseOrdinalNumberPattern = /[০-৯]+/i;
+const parseBengaliNumber = (value: string) =>
+  parseInt(
+    value.replace(/[০-৯]/g, (digit) => String("০১২৩৪৫৬৭৮৯".indexOf(digit))),
+    10,
+  );
\x20
 const matchEraPatterns = {
   narrow: /^(খ্রিঃপূঃ|খ্রিঃ)/i,
@@ -107,7 +112,7 @@
   ordinalNumber: buildMatchPatternFn({
     matchPattern: matchOrdinalNumberPattern,
     parsePattern: parseOrdinalNumberPattern,
-    valueCallback: (value) => parseInt(value, 10),
+    valueCallback: parseBengaliNumber,
   }),
\x20
   era: buildMatchFn({
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/de/_lib/match/index.ts",
    line: 77,
    project: "date-fns",
    slug: "date-fns-german-period-parse",
    title: "parse could not read the German afternoon abbreviation",
    summary:
      '`parse("nachmittags", "B", reference, { locale: de })` failed, though the German formatter writes that word for noon.',
    example:
      "The abbreviated pattern spelled the afternoon `nachm.` and stopped after the first five letters of `nachmittags`, leaving `ittags` unread, so the whole parse failed. Noon written in German and parsed back was invalid.",
    cause:
      "The fix lets the abbreviated pattern match the full `vormittags` and `nachmittags` before the shorter forms.",
    action: "checkGermanPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats noon with the German locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkGermanPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkGermanPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { de } = await import("./package/pkgs/core/src/locale/de/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(12, 0, 0, 0);
const text = format(date, "B", { locale: de });
const back = parse(text, "B", reference, { locale: de });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: de }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/de/_lib/match/index.ts b/pkgs/core/src/locale/de/_lib/match/index.ts
--- a/pkgs/core/src/locale/de/_lib/match/index.ts
+++ b/pkgs/core/src/locale/de/_lib/match/index.ts
@@ -74,7 +74,7 @@
 const matchDayPeriodPatterns = {
   narrow: /^(vm\\.?|nm\\.?|Mitternacht|Mittag|morgens|nachm\\.?|abends|nachts)/i,
   abbreviated:
-    /^(vorm\\.?|nachm\\.?|Mitternacht|Mittag|morgens|nachm\\.?|abends|nachts)/i,
+    /^(vormittags|vorm\\.?|nachmittags|nachm\\.?|Mitternacht|Mittag|morgens|abends|nachts)/i,
   wide: /^(vormittags|nachmittags|Mitternacht|Mittag|morgens|nachmittags|abends|nachts)/i,
 };
 const parseDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ro/_lib/match/index.ts",
    line: 79,
    project: "date-fns",
    slug: "date-fns-romanian-period-parse",
    title: "parse could not read the Romanian day periods its formatter writes",
    summary:
      '`parse("noapte", "B", reference, { locale: ro })` failed, though the Romanian formatter writes that word for the night.',
    example:
      "The match patterns were written with the cedilla letters and longer endings (`dimineaţa`, `după-amiaza`, `seara`, `noaptea`), while the formatter writes `dimineață`, `după-amiază`, `seară` and `noapte`. None of the five periods the locale formats could be parsed.",
    cause: "The fix spells the patterns the way the locale writes them.",
    action: "checkRomanianPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats midnight with the Romanian locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkRomanianPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkRomanianPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ro } = await import("./package/pkgs/core/src/locale/ro/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(0, 0, 0, 0);
const text = format(date, "B", { locale: ro });
const back = parse(text, "B", reference, { locale: ro });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: ro }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/ro/_lib/match/index.ts b/pkgs/core/src/locale/ro/_lib/match/index.ts
--- a/pkgs/core/src/locale/ro/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ro/_lib/match/index.ts
@@ -69,7 +69,7 @@
   narrow: /^[dlmjvs]/i,
   short: /^(d|l|ma|mi|j|v|s)/i,
   abbreviated: /^(dum|lun|mar|mie|jo|vi|sâ)/i,
-  wide: /^(duminica|luni|marţi|miercuri|joi|vineri|sâmbătă)/i,
+  wide: /^(duminică|luni|marți|miercuri|joi|vineri|sâmbătă)/i,
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^m/i, /^j/i, /^v/i, /^s/i] as const,
@@ -78,18 +78,18 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|mn|a|(dimineaţa|după-amiaza|seara|noaptea))/i,
-  any: /^([ap]\\.?\\s?m\\.?|miezul nopții|amiaza|(dimineaţa|după-amiaza|seara|noaptea))/i,
+  any: /^(miezul nopții|amiază|dimineață|după-amiază|seară|noapte|[ap]\\.?\\s?m\\.?)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
     am: /^a/i,
     pm: /^p/i,
     midnight: /^mn/i,
-    noon: /amiaza/i,
-    morning: /dimineaţa/i,
-    afternoon: /după-amiaza/i,
-    evening: /seara/i,
-    night: /noaptea/i,
+    noon: /amiaz/i,
+    morning: /diminea[țţ]/i,
+    afternoon: /după-amiaz/i,
+    evening: /sear/i,
+    night: /noapte/i,
   },
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/vi/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-vietnamese-period-parse",
    title: "parse could not read the Vietnamese day periods its formatter writes",
    summary:
      '`parse("sáng", "B", reference, { locale: vi })` failed, though the Vietnamese formatter writes that word for the morning.',
    example:
      "The match patterns accepted the period words only with a `giờ` prefix (`giờ sáng`), while the formatter writes the bare `sáng`, `chiều`, `tối` and `đêm`. Every period except midnight and noon failed to parse.",
    cause: "The fix makes the prefix optional and accepts the bare words.",
    action: "checkVietnamesePeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats five in the morning with the Vietnamese locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkVietnamesePeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkVietnamesePeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { vi } = await import("./package/pkgs/core/src/locale/vi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(5, 0, 0, 0);
const text = format(date, "B", { locale: vi });
const back = parse(text, "B", reference, { locale: vi });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: vi }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/vi/_lib/match/index.ts b/pkgs/core/src/locale/vi/_lib/match/index.ts
--- a/pkgs/core/src/locale/vi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/vi/_lib/match/index.ts
@@ -100,9 +100,9 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(a|p|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
-  abbreviated: /^(am|pm|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
-  wide: /^(ch[^i]*|sa|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
+  narrow: /^(a|p|nửa đêm|trưa|(giờ )?(sáng|chiều|tối|đêm))/i,
+  abbreviated: /^(am|pm|nửa đêm|trưa|(giờ )?(sáng|chiều|tối|đêm))/i,
+  wide: /^(ch[^i]*|sa|nửa đêm|giữa trưa|trưa|(vào buổi |vào ban |giờ )?(sáng|chiều|tối|đêm))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/mt/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-maltese-period-parse",
    title: "parse could not read the Maltese day periods its formatter writes",
    summary:
      '`parse("filgħodu", "B", reference, { locale: mt })` failed, though the Maltese formatter writes that word for the morning.',
    example:
      "The match patterns required a `ta'` prefix and the words `għodwa` and `lejl`, while the formatter writes the bare `filgħodu`, `wara nofsinhar`, `filgħaxija` and `billejl`. None of the four day periods the locale formats could be parsed.",
    cause: "The fix makes the prefix optional and accepts the words the formatter writes.",
    action: "checkMaltesePeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats five in the morning with the Maltese locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkMaltesePeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkMaltesePeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { mt } = await import("./package/pkgs/core/src/locale/mt/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(5, 0, 0, 0);
const text = format(date, "B", { locale: mt });
const back = parse(text, "B", reference, { locale: mt });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: mt }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/mt/_lib/match/index.ts b/pkgs/core/src/locale/mt/_lib/match/index.ts
--- a/pkgs/core/src/locale/mt/_lib/match/index.ts
+++ b/pkgs/core/src/locale/mt/_lib/match/index.ts
@@ -73,7 +73,7 @@
     /^(it-)?tn/i,
     /^(it-)?tl/i,
     /^(l-)?er/i,
-    /^(il-)?ham/i,
+    /^(il-)?ħam/i,
     /^(il-)?ġi/i,
     /^(is-)?si/i,
   ] as const,
@@ -81,8 +81,8 @@
\x20
 const matchDayPeriodPatterns = {
   narrow:
-    /^(a|p|f'nofsillejl|f'nofsinhar|(ta') (għodwa|wara nofsinhar|filgħaxija|lejl))/i,
-  any: /^([ap]\\.?\\s?m\\.?|f'nofsillejl|f'nofsinhar|(ta') (għodwa|wara nofsinhar|filgħaxija|lejl))/i,
+    /^(a|p|f'nofsillejl|f'nofsinhar|(ta' )?(għodwa|filgħodu|wara nofsinhar|filgħaxija|lejl|billejl))/i,
+  any: /^([ap]\\.?\\s?m\\.?|f'nofsillejl|f'nofsinhar|(ta' )?(għodwa|filgħodu|wara nofsinhar|filgħaxija|billejl|lejl))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -90,7 +90,7 @@
     pm: /^p/i,
     midnight: /^f'nofsillejl/i,
     noon: /^f'nofsinhar/i,
-    morning: /għodwa/i,
+    morning: /għod/i,
     afternoon: /wara(\\s.*)nofsinhar/i,
     evening: /filgħaxija/i,
     night: /lejl/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hi/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-hindi-period-parse",
    title: "parse could not read the Hindi day periods its formatter writes",
    summary:
      '`parse("सुबह", "B", reference, { locale: hi })` failed, though the Hindi formatter writes that word for the morning.',
    example:
      "The match pattern stopped after the first letters of the period words (`सु` of `सुबह`, `दो` of `दोपहर`, `रा` of `रात`, `शा` of `शाम`), leaving the rest of the word unread. Only the long `पूर्वाह्न` and `अपराह्न` forms were consumed whole, so the morning, noon, afternoon, evening and night periods all failed to parse.",
    cause: "The fix matches each full word the localizer writes.",
    action: "checkHindiPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats five in the morning with the Hindi locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkHindiPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkHindiPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hi } = await import("./package/pkgs/core/src/locale/hi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(5, 0, 0, 0);
const text = format(date, "B", { locale: hi });
const back = parse(text, "B", reference, { locale: hi });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: hi }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/hi/_lib/match/index.ts b/pkgs/core/src/locale/hi/_lib/match/index.ts
--- a/pkgs/core/src/locale/hi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hi/_lib/match/index.ts
@@ -85,7 +85,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(पू|अ|म|द.\\?|सु|दो|शा|रा)/i,
-  any: /^(पूर्वाह्न|अपराह्न|म|द.\\?|सु|दो|शा|रा)/i,
+  any: /^(पूर्वाह्न|अपराह्न|मध्यरात्रि|दोपहर|सुबह|शाम|रात)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/bg/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-bulgarian-period-parse",
    title: "parse could not read the Bulgarian day periods its formatter writes",
    summary:
      '`parse("през нощта", "B", reference, { locale: bg })` failed, though the Bulgarian formatter writes that phrase for the night.',
    example:
      "The match pattern listed truncated phrases (`преди о`, `след о`, `в по`, `на о`, `през`, `веч`, `сут`, `следо`) that stopped inside the words the formatter writes (`преди обяд`, `след обяд`, `в полунощ`, `на обяд`, `през нощта`, `вечерта`, `сутринта`, `следобед`). Every period failed to parse.",
    cause: "The fix lists the full phrases.",
    action: "checkBulgarianPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats midnight with the Bulgarian locale, parses the text back and records whether the result is valid and formats back to the same phrase. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkBulgarianPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkBulgarianPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { bg } = await import("./package/pkgs/core/src/locale/bg/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(0, 0, 0, 0);
const text = format(date, "B", { locale: bg });
const back = parse(text, "B", reference, { locale: bg });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: bg }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/bg/_lib/match/index.ts b/pkgs/core/src/locale/bg/_lib/match/index.ts
--- a/pkgs/core/src/locale/bg/_lib/match/index.ts
+++ b/pkgs/core/src/locale/bg/_lib/match/index.ts
@@ -68,7 +68,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^(преди о|след о|в по|на о|през|веч|сут|следо)/i,
+  any: /^(преди обяд|след обяд|в полунощ|на обяд|през нощта|вечерта|сутринта|следобед)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ka/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-georgian-period-parse",
    title: "parse could not read the Georgian day periods its formatter writes",
    summary:
      '`parse("საღამოს", "B", reference, { locale: ka })` failed, though the Georgian formatter writes that word for the evening.',
    example:
      "The match pattern knew only `შუაღ` and `დილ`, so `შუაღამით` and `დილით` were cut short, and `შუადღისას`, `ნაშუადღევს`, `საღამოს` and `ღამით` did not match at all. All five periods failed to parse.",
    cause: "The fix matches the full words the localizer writes.",
    action: "checkGeorgianPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats six in the evening with the Georgian locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkGeorgianPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkGeorgianPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ka } = await import("./package/pkgs/core/src/locale/ka/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(18, 0, 0, 0);
const text = format(date, "B", { locale: ka });
const back = parse(text, "B", reference, { locale: ka });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: ka }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/ka/_lib/match/index.ts b/pkgs/core/src/locale/ka/_lib/match/index.ts
--- a/pkgs/core/src/locale/ka/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ka/_lib/match/index.ts
@@ -28,15 +28,15 @@
 };
\x20
 const matchMonthPatterns = {
-  any: /^(ია|თე|მა|აპ|მს|ვნ|ვლ|აგ|სე|ოქ|ნო|დე)/i,
+  any: /^(იანვარი|თებერვალი|მარტი|აპრილი|მაისი|ივნისი|ივლისი|აგვისტო|სექტემბერი|ოქტომბერი|ნოემბერი|დეკემბერი|იან|თებ|მარ|აპრ|მაი|ივნ|ივლ|აგვ|სექ|ოქტ|ნოე|დეკ|ია|თე|მა|აპ|მს|ვნ|ვლ|აგ|სე|ოქ|ნო|დე)/i,
 };
 const parseMonthPatterns = {
   any: [
     /^ია/i,
     /^თ/i,
-    /^მარ/i,
+    /^მა(რ|$)/i,
     /^აპ/i,
-    /^მაი/i,
+    /^(მაი|მს)/i,
     /^ი?ვნ/i,
     /^ი?ვლ/i,
     /^აგ/i,
@@ -57,7 +57,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^([ap]\\.?\\s?m\\.?|შუაღ|დილ)/i,
+  any: /^([ap]\\.?\\s?m\\.?|შუაღამით|შუადღისას|დილით|ნაშუადღევს|საღამოს|ღამით)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sv/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-swedish-period-parse",
    title: "parse could not read the Swedish morning abbreviation",
    summary:
      '`parse("på morg.", "B", reference, { locale: sv })` failed, though the Swedish formatter writes it for the morning.',
    example:
      "The abbreviated morning is `på morg.` and the afternoon `på efterm.`, but neither the match pattern nor the morning and afternoon parse patterns knew those short forms. The parse fell through to the night entry and midnight was reported as the period.",
    cause: "The fix accepts the abbreviated forms and matches the morning and afternoon prefixes.",
    action: "checkSwedishPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Swedish locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkSwedishPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkSwedishPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sv } = await import("./package/pkgs/core/src/locale/sv/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(5, 0, 0, 0);
const text = format(date, "B", { locale: sv });
const back = parse(text, "B", reference, { locale: sv });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: sv }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/sv/_lib/match/index.ts b/pkgs/core/src/locale/sv/_lib/match/index.ts
--- a/pkgs/core/src/locale/sv/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sv/_lib/match/index.ts
@@ -72,7 +72,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^([fe]\\.?\\s?m\\.?|midn(att)?|midd(ag)?|(på) (morgonen|eftermiddagen|kvällen|natten))/i,
+  any: /^([fe]\\.?\\s?m\\.?|midn(att)?|midd(ag)?|(på )?(morgonen|morg\\.?|eftermiddagen|efterm\\.?|kvällen|kväll|natten|natt))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -80,8 +80,8 @@
     pm: /^e/i,
     midnight: /^midn/i,
     noon: /^midd/i,
-    morning: /morgon/i,
-    afternoon: /eftermiddag/i,
+    morning: /morg/i,
+    afternoon: /efterm/i,
     evening: /kväll/i,
     night: /natt/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/nn/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-nynorsk-period-parse",
    title: "parse could not read the Nynorsk morning abbreviation",
    summary:
      '`parse("på morg.", "B", reference, { locale: nn })` failed, though the Nynorsk formatter writes it for the morning.',
    example:
      "The abbreviated morning is `på morg.` and the afternoon `på etterm.`, while the match and parse patterns only listed the full `morgonen` and `ettermiddagen`. The parse produced the night period instead of the morning.",
    cause: "The fix accepts the abbreviated forms and matches the morning and afternoon prefixes.",
    action: "checkNynorskPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Nynorsk locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkNynorskPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkNynorskPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { nn } = await import("./package/pkgs/core/src/locale/nn/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(5, 0, 0, 0);
const text = format(date, "B", { locale: nn });
const back = parse(text, "B", reference, { locale: nn });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: nn }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/nn/_lib/match/index.ts b/pkgs/core/src/locale/nn/_lib/match/index.ts
--- a/pkgs/core/src/locale/nn/_lib/match/index.ts
+++ b/pkgs/core/src/locale/nn/_lib/match/index.ts
@@ -72,7 +72,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(midnatt|middag|(på) (morgonen|ettermiddagen|kvelden|natta)|[ap])/i,
-  any: /^([ap]\\.?\\s?m\\.?|midnatt|middag|(på) (morgonen|ettermiddagen|kvelden|natta))/i,
+  any: /^([ap]\\.?\\s?m\\.?|midnatt|middag|(på )?(morgonen|morg\\.?|ettermiddagen|etterm\\.?|kvelden|natta))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -80,8 +80,8 @@
     pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^midn/i,
     noon: /^midd/i,
-    morning: /morgon/i,
-    afternoon: /ettermiddag/i,
+    morning: /morg/i,
+    afternoon: /etterm/i,
     evening: /kveld/i,
     night: /natt/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/nb/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-norwegian-period-parse",
    title: "parse could not read the Norwegian morning abbreviation",
    summary:
      '`parse("på morg.", "B", reference, { locale: nb })` failed, though the Norwegian formatter writes it for the morning.',
    example:
      "The abbreviated morning is `på morg.` and the afternoon `på etterm.`, but the patterns listed only `på morgenen` and `på ettermiddagen`. The parse reported the night period instead of the morning.",
    cause: "The fix accepts the abbreviated forms and matches the morning and afternoon prefixes.",
    action: "checkNorwegianPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Norwegian locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkNorwegianPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkNorwegianPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { nb } = await import("./package/pkgs/core/src/locale/nb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(5, 0, 0, 0);
const text = format(date, "B", { locale: nb });
const back = parse(text, "B", reference, { locale: nb });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: nb }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/nb/_lib/match/index.ts b/pkgs/core/src/locale/nb/_lib/match/index.ts
--- a/pkgs/core/src/locale/nb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/nb/_lib/match/index.ts
@@ -73,7 +73,7 @@
 const matchDayPeriodPatterns = {
   narrow:
     /^(midnatt|middag|(på) (morgenen|ettermiddagen|kvelden|natten)|[ap])/i,
-  any: /^([ap]\\.?\\s?m\\.?|midnatt|middag|(på) (morgenen|ettermiddagen|kvelden|natten))/i,
+  any: /^([ap]\\.?\\s?m\\.?|midnatt|middag|(på )?(morgenen|morg\\.?|ettermiddagen|etterm\\.?|kvelden|natten))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -81,8 +81,8 @@
     pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^midn/i,
     noon: /^midd/i,
-    morning: /morgen/i,
-    afternoon: /ettermiddag/i,
+    morning: /morg/i,
+    afternoon: /etterm/i,
     evening: /kveld/i,
     night: /natt/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/fr/_lib/match/index.ts",
    line: 76,
    project: "date-fns",
    slug: "date-fns-french-period-parse",
    title: "parse could not read the French afternoon period",
    summary:
      '`parse("après-midi", "B", reference, { locale: fr })` failed, though the French formatter writes it for the afternoon.',
    example:
      "The formatter writes `matin`, `après-midi`, `soir` and `nuit`, but the match pattern only accepted them with a leading `du ` or `de l'`. The bare `matin` and `après-midi` never matched, and the afternoon was also read as AM because the AM parse pattern was the bare letter `a`.",
    cause:
      "The fix accepts the bare words, keeps the article optional, and anchors the AM and PM patterns to their whole abbreviations.",
    action: "checkFrenchPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the French locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkFrenchPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkFrenchPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { fr } = await import("./package/pkgs/core/src/locale/fr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(12, 0, 0, 0);
const text = format(date, "B", { locale: fr });
const back = parse(text, "B", reference, { locale: fr });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: fr }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/fr/_lib/match/index.ts b/pkgs/core/src/locale/fr/_lib/match/index.ts
--- a/pkgs/core/src/locale/fr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/fr/_lib/match/index.ts
@@ -74,12 +74,12 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|minuit|midi|mat\\.?|ap\\.?m\\.?|soir|nuit)/i,
-  any: /^([ap]\\.?\\s?m\\.?|du matin|de l'après[-\\s]midi|du soir|de la nuit)/i,
+  any: /^([ap]\\.?\\s?m\\.?|minuit|midi|(du )?matin|(de l['’])?après[-\\s]midi|(du )?soir|(de la )?nuit)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^a/i,
-    pm: /^p/i,
+    am: /^a(\\.?\\s?m\\.?)?$/i,
+    pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^min/i,
     noon: /^mid/i,
     morning: /mat/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/th/_lib/match/index.ts",
    line: 78,
    project: "date-fns",
    slug: "date-fns-thai-period-parse",
    title: "parse could not read the Thai midday period",
    summary:
      '`parse("ตอนกลางวัน", "B", reference, { locale: th })` failed, though the Thai formatter writes it for midday.',
    example:
      "The match pattern consumed `ตอนกลางวัน` through its `กลางวัน` keyword, but the afternoon parse pattern only knew `บ่าย`, so no period claimed the text and it fell through to the night entry.",
    cause: "The fix lets the afternoon pattern accept `กลางวัน` as well.",
    action: "checkThaiPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Thai locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkThaiPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkThaiPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { th } = await import("./package/pkgs/core/src/locale/th/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(12, 0, 0, 0);
const text = format(date, "B", { locale: th });
const back = parse(text, "B", reference, { locale: th });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: th }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/th/_lib/match/index.ts b/pkgs/core/src/locale/th/_lib/match/index.ts
--- a/pkgs/core/src/locale/th/_lib/match/index.ts
+++ b/pkgs/core/src/locale/th/_lib/match/index.ts
@@ -75,7 +75,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^(ก่อนเที่ยง|หลังเที่ยง|เที่ยงคืน|เที่ยง|(ตอน.*?)?.*(เที่ยง|เช้า|บ่าย|เย็น|กลางคืน))/i,
+  any: /^(ก่อนเที่ยง|หลังเที่ยง|เที่ยงคืน|เที่ยง|(ตอน.*?)?.*(เที่ยง|เช้า|บ่าย|เย็น|กลางวัน|กลางคืน))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -84,7 +84,7 @@
     midnight: /^เที่ยงคืน/i,
     noon: /^เที่ยง/i,
     morning: /เช้า/i,
-    afternoon: /บ่าย/i,
+    afternoon: /บ่าย|กลางวัน/i,
     evening: /เย็น/i,
     night: /กลางคืน/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gu/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-gujarati-period-parse",
    title: "parse read the Gujarati evening as morning",
    summary:
      '`parse("સાંજે", "B", reference, { locale: gu })` returned the morning, though the formatter writes it for the evening.',
    example:
      "The evening word `સાંજે` also starts with `સ`, and the morning parse pattern was that bare letter, so the evening was classified as morning. The same table cut the noon word `બપોરે` short at `બ`.",
    cause: "The fix matches the full words for the morning, noon and evening periods.",
    action: "checkGujaratiPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Gujarati locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkGujaratiPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkGujaratiPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gu } = await import("./package/pkgs/core/src/locale/gu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(18, 0, 0, 0);
const text = format(date, "B", { locale: gu });
const back = parse(text, "B", reference, { locale: gu });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: gu }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/gu/_lib/match/index.ts b/pkgs/core/src/locale/gu/_lib/match/index.ts
--- a/pkgs/core/src/locale/gu/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gu/_lib/match/index.ts
@@ -74,7 +74,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|મ\\.?|સ|બ|સાં|રા)/i,
-  any: /^(a|p|મ\\.?|સ|બ|સાં|રા)/i,
+  any: /^(a|p|‍મધ્યરાત્રિ|બપોરે|સવારે|સાંજે|રાત્રે)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -82,9 +82,9 @@
     pm: /^p/i,
     midnight: /^મ\\.?/i,
     noon: /^બ/i,
-    morning: /સ/i,
-    afternoon: /બ/i,
-    evening: /સાં/i,
+    morning: /સવારે/i,
+    afternoon: /બપોરે/i,
+    evening: /સાંજે/i,
     night: /રા/i,
   },
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ht/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-haitian-period-parse",
    title: "parse read the Haitian afternoon as AM",
    summary:
      '`parse("aprèmidi", "B", reference, { locale: ht })` returned AM, though the formatter writes it for the afternoon.',
    example:
      "The afternoon word `aprèmidi` starts with `a`, and the AM parse pattern was the bare letter `a`, so the afternoon was classified as AM. The match pattern also required a `nan ` prefix the formatter does not write.",
    cause: "The fix makes the prefix optional and anchors the AM and PM patterns.",
    action: "checkHaitianPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Haitian Creole locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkHaitianPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkHaitianPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ht } = await import("./package/pkgs/core/src/locale/ht/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(12, 0, 0, 0);
const text = format(date, "B", { locale: ht });
const back = parse(text, "B", reference, { locale: ht });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: ht }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/ht/_lib/match/index.ts b/pkgs/core/src/locale/ht/_lib/match/index.ts
--- a/pkgs/core/src/locale/ht/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ht/_lib/match/index.ts
@@ -73,12 +73,12 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|minwit|midi|mat\\.?|ap\\.?m\\.?|swa)/i,
-  any: /^([ap]\\.?\\s?m\\.?|nan maten|nan aprèmidi|nan aswè)/i,
+  any: /^([ap]\\.?\\s?m\\.?|(nan )?(maten|aprèmidi|aswè|swa))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^a/i,
-    pm: /^p/i,
+    am: /^a(\\.?\\s?m\\.?)?$/i,
+    pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^min/i,
     noon: /^mid/i,
     morning: /mat/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/eu/_lib/match/index.ts",
    line: 95,
    project: "date-fns",
    slug: "date-fns-basque-period-parse",
    title: "parse read the Basque afternoon as AM",
    summary:
      '`parse("arratsaldean", "B", reference, { locale: eu })` returned AM, though the formatter writes it for the afternoon.',
    example:
      "The afternoon word `arratsaldean` starts with `a`, and the AM parse pattern was the bare letter `a`, so the afternoon became AM. The match pattern also listed `arratsaldea` before `arratsaldean` and stopped one letter early.",
    cause: "The fix matches the longer word first and anchors the AM and PM patterns.",
    action: "checkBasquePeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Basque locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkBasquePeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkBasquePeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { eu } = await import("./package/pkgs/core/src/locale/eu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(18, 0, 0, 0);
const text = format(date, "B", { locale: eu });
const back = parse(text, "B", reference, { locale: eu });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: eu }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/eu/_lib/match/index.ts b/pkgs/core/src/locale/eu/_lib/match/index.ts
--- a/pkgs/core/src/locale/eu/_lib/match/index.ts
+++ b/pkgs/core/src/locale/eu/_lib/match/index.ts
@@ -93,12 +93,12 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|ge|eg|((goiza|goizean)|arratsaldea|(gaua|gauean)))/i,
-  any: /^([ap]\\.?\\s?m\\.?|gauerdia|eguerdia|((goiza|goizean)|arratsaldea|(gaua|gauean)))/i,
+  any: /^([ap]\\.?\\s?m\\.?|gauerdia|eguerdia|((goiza|goizean)|(arratsaldean|arratsaldea)|(gaua|gauean)))/i,
 };
 const parseDayPeriodPatterns = {
   narrow: {
-    am: /^a/i,
-    pm: /^p/i,
+    am: /^a(\\.?\\s?m\\.?)?$/i,
+    pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^ge/i,
     noon: /^eg/i,
     morning: /goiz/i,
@@ -107,8 +107,8 @@
     night: /gau/i,
   },
   any: {
-    am: /^a/i,
-    pm: /^p/i,
+    am: /^a(\\.?\\s?m\\.?)?$/i,
+    pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^gauerdia/i,
     noon: /^eguerdia/i,
     morning: /goiz/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ckb/_lib/match/index.ts",
    line: 82,
    project: "date-fns",
    slug: "date-fns-sorani-period-parse",
    title: "parse could not read the Kurdish night phrase",
    summary:
      '`parse("لە شەودا", "B", reference, { locale: ckb })` failed, though the Central Kurdish formatter writes it for the night.',
    example:
      "The formatter writes phrases such as `لە شەودا` and `لە دوای نیوەڕۆدا`, but the match table only listed the short forms (`شەو`, `دوای نیوەڕۆ`) and the afternoon pattern had no space. The phrases never matched.",
    cause:
      "The fix adds the phrases the formatter writes and keeps the space in the afternoon pattern.",
    action: "checkSoraniPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Central Kurdish locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkSoraniPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkSoraniPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ckb } = await import("./package/pkgs/core/src/locale/ckb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(0, 0, 0, 0);
const text = format(date, "B", { locale: ckb });
const back = parse(text, "B", reference, { locale: ckb });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: ckb }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/ckb/_lib/match/index.ts b/pkgs/core/src/locale/ckb/_lib/match/index.ts
--- a/pkgs/core/src/locale/ckb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ckb/_lib/match/index.ts
@@ -52,7 +52,7 @@
     /^ک-ی/i,
   ] as const,
   any: [
-    /^کان-دوو/i,
+    /^(کان-دوو|کانوونی دووەم)/i,
     /^شوب/i,
     /^ئاد/i,
     /^نیس/i,
@@ -60,10 +60,10 @@
     /^حوز/i,
     /^تەم/i,
     /^ئاب/i,
-    /^ئەل/i,
-    /^تش-یەک/i,
-    /^تش-دوو/i,
-    /^|کان-یەک/i,
+    /^(ئەل|ئەیل)/i,
+    /^(تش-یەک|تشرینی یەکەم)/i,
+    /^(تش-دوو|تشرینی دووەم)/i,
+    /^(کان-یەک|کانوونی یەکەم)/i,
   ] as const,
 };
\x20
@@ -74,13 +74,14 @@
   wide: /^(یەک شەمە|دوو شەمە|سێ شەمە|چوار شەمە|پێنج شەمە|هەینی|شەمە)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
+  any: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(پ|د|ن-ش|ن| (بەیانی|دوای نیوەڕۆ|ئێوارە|شەو))/i,
-  abbreviated: /^(پ-ن|د-ن|نیوە شەو|نیوەڕۆ|بەیانی|دوای نیوەڕۆ|ئێوارە|شەو)/,
+  abbreviated:
+    /^(پێش نیوەڕۆ|لە بەیانیدا|لە دوای نیوەڕۆدا|لە ئێوارەدا|لە شەودا|نیوە شەو|نیوەڕۆ|بەیانی|دوای نیوەڕۆ|ئێوارە|شەو|پ-ن|د-ن)/,
   wide: /^(پێش نیوەڕۆ|دوای نیوەڕۆ|نیوەڕۆ|نیوە شەو|لەبەیانیدا|لەدواینیوەڕۆدا|لە ئێوارەدا|لە شەودا)/,
   any: /^(پ|د|بەیانی|نیوەڕۆ|ئێوارە|شەو)/,
 };
@@ -91,7 +92,7 @@
     midnight: /^ن-ش/i,
     noon: /^ن/i,
     morning: /بەیانی/i,
-    afternoon: /دواینیوەڕۆ/i,
+    afternoon: /دوای نیوەڕۆ/i,
     evening: /ئێوارە/i,
     night: /شەو/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/mk/_lib/match/index.ts",
    line: 69,
    project: "date-fns",
    slug: "date-fns-macedonian-period-parse",
    title: "parse could not read the Macedonian day periods its formatter writes",
    summary:
      '`parse("наутро", "B", reference, { locale: mk })` failed, though the Macedonian formatter writes it for the morning.',
    example:
      "The match pattern listed prefixes (`претп`, `попл`, `утро`, `вечер`, `ноќ`) that stopped inside the words the formatter writes (`претпладне`, `попладне`, `наутро`, `напладне`, `навечер`, `ноќе`). Every period failed to parse.",
    cause: "The fix lists the full words.",
    action: "checkMacedonianPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Macedonian locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkMacedonianPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkMacedonianPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { mk } = await import("./package/pkgs/core/src/locale/mk/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(5, 0, 0, 0);
const text = format(date, "B", { locale: mk });
const back = parse(text, "B", reference, { locale: mk });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: mk }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/mk/_lib/match/index.ts b/pkgs/core/src/locale/mk/_lib/match/index.ts
--- a/pkgs/core/src/locale/mk/_lib/match/index.ts
+++ b/pkgs/core/src/locale/mk/_lib/match/index.ts
@@ -66,7 +66,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^(претп|попл|полноќ|утро|пладне|вечер|ноќ)/i,
+  any: /^(претпладне|попладне|полноќ|напладне|наутро|навечер|ноќе)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gl/_lib/match/index.ts",
    line: 79,
    project: "date-fns",
    slug: "date-fns-galician-period-parse",
    title: "parse could not read the Galician evening period",
    summary:
      '`parse("da tardiña", "B", reference, { locale: gl })` failed, though the Galician formatter writes it for the evening.',
    example:
      "The evening phrase `da tardiña` was missing from the match pattern, which knew only `da mañá`, `da tarde` and `da noite`. The evening never parsed.",
    cause: "The fix adds `tardiña` to the words after the article.",
    action: "checkGalicianPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Galician locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkGalicianPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkGalicianPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gl } = await import("./package/pkgs/core/src/locale/gl/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(18, 0, 0, 0);
const text = format(date, "B", { locale: gl });
const back = parse(text, "B", reference, { locale: gl });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: gl }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/gl/_lib/match/index.ts b/pkgs/core/src/locale/gl/_lib/match/index.ts
--- a/pkgs/core/src/locale/gl/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gl/_lib/match/index.ts
@@ -54,7 +54,7 @@
     /^mar/i,
     /^abr/i,
     /^mai/i,
-    /^xun/i,
+    /^xu[nñ]/i,
     /^xul/i,
     /^ago/i,
     /^set/i,
@@ -77,7 +77,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|mn|md|(da|[aá]s) (mañ[aá]|tarde|noite))/i,
-  any: /^([ap]\\.?\\s?m\\.?|medianoite|mediod[ií]a|(da|[aá]s) (mañ[aá]|tarde|noite))/i,
+  any: /^([ap]\\.?\\s?m\\.?|medianoite|mediod[ií]a|(da|[aá]s) (mañ[aá]|tarde|tardiña|noite))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gd/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-gaelic-periods-period-parse",
    title: "parse could not read the Gaelic night phrase",
    summary:
      '`parse("air an oidhche", "B", reference, { locale: gd })` failed, though the Scottish Gaelic formatter writes it for the night.',
    example:
      "The formatter writes `sa mhadainn`, `feasgar` and `air an oidhche`, but the match pattern required a `san ` or `aig ` prefix and never listed `sa` or `air an`. The night and morning phrases never parsed.",
    cause: "The fix makes the prefix optional and accepts the phrases the formatter writes.",
    action: "checkGaelicPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Scottish Gaelic locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkGaelicPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkGaelicPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gd } = await import("./package/pkgs/core/src/locale/gd/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(0, 0, 0, 0);
const text = format(date, "B", { locale: gd });
const back = parse(text, "B", reference, { locale: gd });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: gd }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/gd/_lib/match/index.ts b/pkgs/core/src/locale/gd/_lib/match/index.ts
--- a/pkgs/core/src/locale/gd/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gd/_lib/match/index.ts
@@ -45,18 +45,18 @@
     /^d/i,
   ] as const,
   any: [
-    /^fa/i,
-    /^ge/i,
-    /^mà/i,
-    /^gi/i,
-    /^c/i,
-    /^ò/i,
-    /^i/i,
-    /^l/i,
-    /^su/i,
-    /^d/i,
-    /^sa/i,
-    /^d/i,
+    /^(am )?fa/i,
+    /^(an )?ge/i,
+    /^(am )?mà/i,
+    /^(an )?gi/i,
+    /^(an )?c/i,
+    /^(an t-)?ò/i,
+    /^(an t-)?i/i,
+    /^(an )?l/i,
+    /^(an t-)?su/i,
+    /^(an )?dà/i,
+    /^(an t-)?sa/i,
+    /^(an )?dù/i,
   ] as const,
 };
\x20
@@ -68,12 +68,12 @@
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^c/i, /^a/i, /^h/i, /^s/i] as const,
-  any: [/^d/i, /^l/i, /^m/i, /^c/i, /^a/i, /^h/i, /^s/i] as const,
+  any: [/^(did|dò)/i, /^(dil|lu)/i, /^(dim|mà)/i, /^(dic|ci)/i, /^(dia|ar)/i, /^(dih|ha)/i, /^(dis|sa)/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|mi|n|(san|aig) (madainn|feasgar|feasgar|oidhche))/i,
-  any: /^([ap]\\.?\\s?m\\.?|meadhan oidhche|meadhan là|(san|aig) (madainn|feasgar|feasgar|oidhche))/i,
+  any: /^([ap]\\.?\\s?m\\.?|meadhan oidhche|meadhan là|(sa |san |aig |air an )?(mhadainn|madainn|feasgar|oidhche))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/id/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-indonesian-period-parse",
    title: "parse could not read the Indonesian morning period",
    summary:
      '`parse("pagi", "B", reference, { locale: id })` failed, though the Indonesian formatter writes it for the morning.',
    example:
      "The match pattern required a `di` or `di waktu` prefix, while the formatter writes the bare `pagi`, `siang`, `sore` and `malam`. None of the four periods parsed.",
    cause: "The fix makes the prefix optional.",
    action: "checkIndonesianPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats the day period with the Indonesian locale, parses the text back and records whether the result is valid and formats back to the same word. The model checks it, and `keepsPeriod` requires the round trip.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkIndonesianPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkIndonesianPeriod = () => {
  tested = true;
  parsesPeriod = outputs.valid;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { id } = await import("./package/pkgs/core/src/locale/id/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(5, 0, 0, 0);
const text = format(date, "B", { locale: id });
const back = parse(text, "B", reference, { locale: id });
const valid =
  !Number.isNaN(back.getTime()) && format(back, "B", { locale: id }) === text;
console.log(JSON.stringify({ valid }));`,
    patch: `diff --git a/pkgs/core/src/locale/id/_lib/match/index.ts b/pkgs/core/src/locale/id/_lib/match/index.ts
--- a/pkgs/core/src/locale/id/_lib/match/index.ts
+++ b/pkgs/core/src/locale/id/_lib/match/index.ts
@@ -73,7 +73,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|tengah m|tengah h|(di(\\swaktu)?) (pagi|siang|sore|malam))/i,
-  any: /^([ap]\\.?\\s?m\\.?|tengah malam|tengah hari|(di(\\swaktu)?) (pagi|siang|sore|malam))/i,
+  any: /^([ap]\\.?\\s?m\\.?|tengah malam|tengah hari|(di(\\swaktu)? )?(pagi|siang|sore|malam))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/uz/_lib/match/index.ts",
    line: 18,
    project: "date-fns",
    slug: "date-fns-uzbek-quarter-parse",
    title: "parse could not read the Uzbek abbreviated quarter",
    summary:
      '`parse("CH.1", "QQQ", reference, { locale: uz })` failed, though the Uzbek formatter writes it.',
    example:
      "The abbreviated values are `CH.1` to `CH.4`, but the match pattern expected `q1` to `q4`, so no abbreviated quarter matched. The wide form was also written `1-chi chorak` while the pattern allowed only `1chi chorak`.",
    cause: "The fix spells the abbreviated prefix `ch` and allows the hyphen before `chi`.",
    action: "checkUzbekQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Uzbek locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkUzbekQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkUzbekQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { uz } = await import("./package/pkgs/core/src/locale/uz/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQ", { locale: uz });
const back = parse(text, "QQQ", reference, { locale: uz });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/uz/_lib/match/index.ts b/pkgs/core/src/locale/uz/_lib/match/index.ts
--- a/pkgs/core/src/locale/uz/_lib/match/index.ts
+++ b/pkgs/core/src/locale/uz/_lib/match/index.ts
@@ -17,8 +17,8 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
-  abbreviated: /^q[1234]/i,
-  wide: /^[1234](chi)? chorak/i,
+  abbreviated: /^ch\\.?[1234]/i,
+  wide: /^[1234]-?chi chorak/i,
 };
 const parseQuarterPatterns = {
   any: [/1/i, /2/i, /3/i, /4/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ckb/_lib/match/index.ts",
    line: 18,
    project: "date-fns",
    slug: "date-fns-sorani-quarter-parse",
    title: "parse could not read the Central Kurdish quarter",
    summary:
      '`parse("چارەگی یەکەم", "QQQQ", reference, { locale: ckb })` failed, though the formatter writes it.',
    example:
      "The abbreviated values run `چ1م` to `چ4م`, but the pattern expected `م1چ`; the wide pattern expected an English `quarter` after the word and the words in reverse order; and one parse pattern spelled the third quarter with an Arabic yeh.",
    cause:
      "The fix spells the abbreviated and wide forms the way the locale writes them, and corrects the third quarter's word.",
    action: "checkSoraniQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Central Kurdish locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkSoraniQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkSoraniQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ckb } = await import("./package/pkgs/core/src/locale/ckb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQQ", { locale: ckb });
const back = parse(text, "QQQQ", reference, { locale: ckb });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ckb/_lib/match/index.ts b/pkgs/core/src/locale/ckb/_lib/match/index.ts
--- a/pkgs/core/src/locale/ckb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ckb/_lib/match/index.ts
@@ -17,14 +17,14 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
-  abbreviated: /^م[1234]چ/i,
-  wide: /^(یەکەم|دووەم|سێیەم| چوارەم) (چارەگی)? quarter/i,
+  abbreviated: /^چ[1234]م/i,
+  wide: /^(چارەگی )?(یەکەم|دووەم|سێیەم|چوارەم)/i,
 };
 const parseQuarterPatterns = {
   wide: [
     /چارەگی یەکەم/,
     /چارەگی دووەم/,
-    /چارەگی سيیەم/,
+    /چارەگی سێیەم/,
     /چارەگی چوارەم/,
   ] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
@@ -52,7 +52,7 @@
     /^ک-ی/i,
   ] as const,
   any: [
-    /^کان-دوو/i,
+    /^(کان-دوو|کانوونی دووەم)/i,
     /^شوب/i,
     /^ئاد/i,
     /^نیس/i,
@@ -60,10 +60,10 @@
     /^حوز/i,
     /^تەم/i,
     /^ئاب/i,
-    /^ئەل/i,
-    /^تش-یەک/i,
-    /^تش-دوو/i,
-    /^|کان-یەک/i,
+    /^(ئەل|ئەیل)/i,
+    /^(تش-یەک|تشرینی یەکەم)/i,
+    /^(تش-دوو|تشرینی دووەم)/i,
+    /^(کان-یەک|کانوونی یەکەم)/i,
   ] as const,
 };
\x20
@@ -74,13 +74,14 @@
   wide: /^(یەک شەمە|دوو شەمە|سێ شەمە|چوار شەمە|پێنج شەمە|هەینی|شەمە)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
+  any: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(پ|د|ن-ش|ن| (بەیانی|دوای نیوەڕۆ|ئێوارە|شەو))/i,
-  abbreviated: /^(پ-ن|د-ن|نیوە شەو|نیوەڕۆ|بەیانی|دوای نیوەڕۆ|ئێوارە|شەو)/,
+  abbreviated:
+    /^(پێش نیوەڕۆ|لە بەیانیدا|لە دوای نیوەڕۆدا|لە ئێوارەدا|لە شەودا|نیوە شەو|نیوەڕۆ|بەیانی|دوای نیوەڕۆ|ئێوارە|شەو|پ-ن|د-ن)/,
   wide: /^(پێش نیوەڕۆ|دوای نیوەڕۆ|نیوەڕۆ|نیوە شەو|لەبەیانیدا|لەدواینیوەڕۆدا|لە ئێوارەدا|لە شەودا)/,
   any: /^(پ|د|بەیانی|نیوەڕۆ|ئێوارە|شەو)/,
 };
@@ -91,7 +92,7 @@
     midnight: /^ن-ش/i,
     noon: /^ن/i,
     morning: /بەیانی/i,
-    afternoon: /دواینیوەڕۆ/i,
+    afternoon: /دوای نیوەڕۆ/i,
     evening: /ئێوارە/i,
     night: /شەو/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/lt/_lib/match/index.ts",
    line: 19,
    project: "date-fns",
    slug: "date-fns-lithuanian-quarter-parse",
    title: "parse could not read the Lithuanian abbreviated quarter",
    summary:
      '`parse("I k.", "QQQ", reference, { locale: lt })` failed, though the Lithuanian formatter writes it.',
    example:
      "The abbreviated quarters are written `I k.` to `IV k.`, but the match pattern required `ketv` after the numeral, so no abbreviated quarter matched. The parse patterns were also anchored to the end of the word (`/I$/`, `/II$/`), so even a matched result claimed no quarter.",
    cause:
      "The fix accepts the `k.` abbreviation and matches the leading roman numeral without letting a shorter numeral claim a longer one.",
    action: "checkLithuanianQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Lithuanian locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkLithuanianQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkLithuanianQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { lt } = await import("./package/pkgs/core/src/locale/lt/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQ", { locale: lt });
const back = parse(text, "QQQ", reference, { locale: lt });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/lt/_lib/match/index.ts b/pkgs/core/src/locale/lt/_lib/match/index.ts
--- a/pkgs/core/src/locale/lt/_lib/match/index.ts
+++ b/pkgs/core/src/locale/lt/_lib/match/index.ts
@@ -18,12 +18,12 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^([1234])/i,
-  abbreviated: /^(I|II|III|IV)\\s?ketv?\\.?/i,
+  abbreviated: /^(I|II|III|IV)\\.?\\s?(ketv|k)\\.?/i,
   wide: /^(I|II|III|IV)\\s?ketvirtis/i,
 };
 const parseQuarterPatterns = {
   narrow: [/1/i, /2/i, /3/i, /4/i] as const,
-  any: [/I$/i, /II$/i, /III/i, /IV/i] as const,
+  any: [/^I(?![IV])/i, /^II(?!I)/i, /^III(?!I)/i, /^IV/i] as const,
 };
\x20
 const matchMonthPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sq/_lib/localize/index.ts",
    line: 10,
    project: "date-fns",
    slug: "date-fns-albanian-quarter-parse",
    title: "the Albanian wide quarters were all labelled the fourth",
    summary: '`format(date, "QQQQ", { locale: sq })` wrote `4-mujori I` for the first quarter.',
    example:
      "All four wide values started with `4-` (`4-mujori I`, `4-mujori II`, `4-mujori III`, `4-mujori IV`), so parsing the text searched it for a digit and found the 4. Every quarter formatted and parsed back as the fourth.",
    cause: "The fix numbers each wide value with its own quarter.",
    action: "checkAlbanianQuarter()",
    observation: "parsedQuarter",
    actual: 3,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Albanian locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = 3

State 2: <checkAlbanianQuarter>
/\ tested = TRUE
/\ parsedQuarter = 3`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = 3;

export const checkAlbanianQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sq } = await import("./package/pkgs/core/src/locale/sq/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQQ", { locale: sq });
const back = parse(text, "QQQQ", reference, { locale: sq });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/sq/_lib/localize/index.ts b/pkgs/core/src/locale/sq/_lib/localize/index.ts
--- a/pkgs/core/src/locale/sq/_lib/localize/index.ts
+++ b/pkgs/core/src/locale/sq/_lib/localize/index.ts
@@ -10,7 +10,7 @@
 const quarterValues = {
   narrow: ["1", "2", "3", "4"] as const,
   abbreviated: ["Q1", "Q2", "Q3", "Q4"] as const,
-  wide: ["4-mujori I", "4-mujori II", "4-mujori III", "4-mujori IV"] as const,
+  wide: ["1-mujori I", "2-mujori II", "3-mujori III", "4-mujori IV"] as const,
 };
\x20
 // Note: in English, the names of days of the week and months are capitalized.
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ro/_lib/match/index.ts",
    line: 23,
    project: "date-fns",
    slug: "date-fns-romanian-quarter-parse",
    title: "parse could not read the Romanian quarter words",
    summary:
      '`parse("primul trimestru", "QQQQ", reference, { locale: ro })` failed, though the formatter writes it.',
    example:
      "The wide values are `primul trimestru`, `al doilea trimestru`, `al treilea trimestru` and `al patrulea trimestru`, but the match pattern expected `trimestrul 1` and the parse table only knew digits. No wide quarter matched.",
    cause: "The fix matches the ordinal words and adds parse patterns for them.",
    action: "checkRomanianQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Romanian locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkRomanianQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkRomanianQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ro } = await import("./package/pkgs/core/src/locale/ro/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQQ", { locale: ro });
const back = parse(text, "QQQQ", reference, { locale: ro });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ro/_lib/match/index.ts b/pkgs/core/src/locale/ro/_lib/match/index.ts
--- a/pkgs/core/src/locale/ro/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ro/_lib/match/index.ts
@@ -23,9 +23,10 @@
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
   abbreviated: /^T[1234]/i,
-  wide: /^trimestrul [1234]/i,
+  wide: /^(primul|al doilea|al treilea|al patrulea) trimestru/i,
 };
 const parseQuarterPatterns = {
+  wide: [/^primul/i, /^al doilea/i, /^al treilea/i, /^al patrulea/i] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
 };
\x20
@@ -69,7 +70,7 @@
   narrow: /^[dlmjvs]/i,
   short: /^(d|l|ma|mi|j|v|s)/i,
   abbreviated: /^(dum|lun|mar|mie|jo|vi|sâ)/i,
-  wide: /^(duminica|luni|marţi|miercuri|joi|vineri|sâmbătă)/i,
+  wide: /^(duminică|luni|marți|miercuri|joi|vineri|sâmbătă)/i,
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^m/i, /^j/i, /^v/i, /^s/i] as const,
@@ -78,18 +79,18 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|mn|a|(dimineaţa|după-amiaza|seara|noaptea))/i,
-  any: /^([ap]\\.?\\s?m\\.?|miezul nopții|amiaza|(dimineaţa|după-amiaza|seara|noaptea))/i,
+  any: /^(miezul nopții|amiază|dimineață|după-amiază|seară|noapte|[ap]\\.?\\s?m\\.?)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
     am: /^a/i,
     pm: /^p/i,
     midnight: /^mn/i,
-    noon: /amiaza/i,
-    morning: /dimineaţa/i,
-    afternoon: /după-amiaza/i,
-    evening: /seara/i,
-    night: /noaptea/i,
+    noon: /amiaz/i,
+    morning: /diminea[țţ]/i,
+    afternoon: /după-amiaz/i,
+    evening: /sear/i,
+    night: /noapte/i,
   },
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/th/_lib/match/index.ts",
    line: 19,
    project: "date-fns",
    slug: "date-fns-thai-quarter-parse",
    title: "parse could not read the Thai quarter words",
    summary:
      '`parse("ไตรมาสแรก", "QQQQ", reference, { locale: th })` failed, though the formatter writes it.',
    example:
      "The wide values are `ไตรมาสแรก`, `ไตรมาสที่สอง`, `ไตรมาสที่สาม` and `ไตรมาสที่สี่`, while the match pattern required a digit after `ไตรมาส`. No wide quarter matched.",
    cause: "The fix matches the words the formatter writes.",
    action: "checkThaiQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Thai locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkThaiQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkThaiQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { th } = await import("./package/pkgs/core/src/locale/th/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQQ", { locale: th });
const back = parse(text, "QQQQ", reference, { locale: th });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/th/_lib/match/index.ts b/pkgs/core/src/locale/th/_lib/match/index.ts
--- a/pkgs/core/src/locale/th/_lib/match/index.ts
+++ b/pkgs/core/src/locale/th/_lib/match/index.ts
@@ -19,7 +19,7 @@
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
   abbreviated: /^q[1234]/i,
-  wide: /^ไตรมาส(ที่)? ?[1234]/i,
+  wide: /^ไตรมาส(ที่)?(แรก|สอง|สาม|สี่)/i,
 };
 const parseQuarterPatterns = {
   any: [/(1|แรก|หนึ่ง)/i, /(2|สอง)/i, /(3|สาม)/i, /(4|สี่)/i] as const,
@@ -75,7 +75,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^(ก่อนเที่ยง|หลังเที่ยง|เที่ยงคืน|เที่ยง|(ตอน.*?)?.*(เที่ยง|เช้า|บ่าย|เย็น|กลางคืน))/i,
+  any: /^(ก่อนเที่ยง|หลังเที่ยง|เที่ยงคืน|เที่ยง|(ตอน.*?)?.*(เที่ยง|เช้า|บ่าย|เย็น|กลางวัน|กลางคืน))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -84,7 +84,7 @@
     midnight: /^เที่ยงคืน/i,
     noon: /^เที่ยง/i,
     morning: /เช้า/i,
-    afternoon: /บ่าย/i,
+    afternoon: /บ่าย|กลางวัน/i,
     evening: /เย็น/i,
     night: /กลางคืน/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/is/_lib/match/index.ts",
    line: 18,
    project: "date-fns",
    slug: "date-fns-icelandic-quarter-parse",
    title: "parse could not read the Icelandic abbreviated quarter",
    summary:
      '`parse("1F", "QQQ", reference, { locale: is })` failed, though the Icelandic formatter writes it.',
    example:
      "The abbreviated values are `1F` to `4F`, but the match pattern expected `q1` to `q4`. No abbreviated quarter matched.",
    cause: "The fix matches the digit followed by `F`.",
    action: "checkIcelandicQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Icelandic locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkIcelandicQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkIcelandicQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { is } = await import("./package/pkgs/core/src/locale/is/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQ", { locale: is });
const back = parse(text, "QQQ", reference, { locale: is });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/is/_lib/match/index.ts b/pkgs/core/src/locale/is/_lib/match/index.ts
--- a/pkgs/core/src/locale/is/_lib/match/index.ts
+++ b/pkgs/core/src/locale/is/_lib/match/index.ts
@@ -17,7 +17,7 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]\\.?/i,
-  abbreviated: /^q[1234]\\.?/i,
+  abbreviated: /^[1234]F/i,
   wide: /^[1234]\\.? fjórðungur/i,
 };
 const parseQuarterPatterns = {
@@ -27,8 +27,8 @@
 const matchMonthPatterns = {
   narrow: /^[jfmásónd]/i,
   abbreviated:
-    /^(jan\\.|feb\\.|mars\\.|apríl\\.|maí|júní|júlí|águst|sep\\.|oct\\.|nov\\.|dec\\.)/i,
-  wide: /^(januar|febrúar|mars|apríl|maí|júní|júlí|águst|september|október|nóvember|desember)/i,
+    /^(jan\\.|feb\\.|mars|apríl|maí|júní|júlí|ágúst|sept\\.|okt\\.|nóv\\.|des\\.)/i,
+  wide: /^(janúar|febrúar|mars|apríl|maí|júní|júlí|ágúst|september|október|nóvember|desember)/i,
 };
\x20
 const parseMonthPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/id/_lib/match/index.ts",
    line: 18,
    project: "date-fns",
    slug: "date-fns-indonesian-quarter-parse",
    title: "parse could not read the Indonesian abbreviated quarter",
    summary:
      '`parse("K1", "QQQ", reference, { locale: id })` failed, though the Indonesian formatter writes it.',
    example:
      "The abbreviated values are `K1` to `K4`, but the match pattern required a space or hyphen after the `K`. No abbreviated quarter matched.",
    cause: "The fix makes the separator optional.",
    action: "checkIndonesianQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Indonesian locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkIndonesianQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkIndonesianQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { id } = await import("./package/pkgs/core/src/locale/id/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQ", { locale: id });
const back = parse(text, "QQQ", reference, { locale: id });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/id/_lib/match/index.ts b/pkgs/core/src/locale/id/_lib/match/index.ts
--- a/pkgs/core/src/locale/id/_lib/match/index.ts
+++ b/pkgs/core/src/locale/id/_lib/match/index.ts
@@ -17,7 +17,7 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
-  abbreviated: /^K-?\\s[1234]/i,
+  abbreviated: /^K-?\\s?[1234]/i,
   wide: /^Kuartal ke-?\\s?[1234]/i,
 };
 const parseQuarterPatterns = {
@@ -73,7 +73,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|tengah m|tengah h|(di(\\swaktu)?) (pagi|siang|sore|malam))/i,
-  any: /^([ap]\\.?\\s?m\\.?|tengah malam|tengah hari|(di(\\swaktu)?) (pagi|siang|sore|malam))/i,
+  any: /^([ap]\\.?\\s?m\\.?|tengah malam|tengah hari|(di(\\swaktu)? )?(pagi|siang|sore|malam))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hu/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-hungarian-quarter-parse",
    title: "parse could not read the Hungarian abbreviated quarter",
    summary: "`parse` failed on `I. n.év`, the Hungarian abbreviation for the first quarter.",
    example:
      "The abbreviated match pattern only allowed a digit before `n.év`, so the roman numeral the formatter writes never matched. The parse patterns were also anchored to the end of the text, which `negyedév` never satisfies.",
    cause:
      "The fix accepts the roman numerals in the abbreviation and matches them at the start, with lookaheads so `I` cannot claim `IV`.",
    action: "checkHungarianQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Hungarian locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkHungarianQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkHungarianQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hu } = await import("./package/pkgs/core/src/locale/hu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQ", { locale: hu });
const back = parse(text, "QQQ", reference, { locale: hu });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/hu/_lib/match/index.ts b/pkgs/core/src/locale/hu/_lib/match/index.ts
--- a/pkgs/core/src/locale/hu/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hu/_lib/match/index.ts
@@ -19,11 +19,11 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]\\.?/i,
-  abbreviated: /^[1234]?\\.?\\s?n\\.év/i,
+  abbreviated: /^([1234]|I|II|III|IV)\\.?\\s?n\\.év/i,
   wide: /^([1234]|I|II|III|IV)?\\.?\\s?negyedév/i,
 };
 const parseQuarterPatterns = {
-  any: [/1|I$/i, /2|II$/i, /3|III/i, /4|IV/i] as const,
+  any: [/^(1|I(?![IV]))/i, /^(2|II(?!I))/i, /^(3|III)/i, /^(4|IV)/i] as const,
 };
\x20
 const matchMonthPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/bg/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-bulgarian-quarter-parse",
    title: "parse could not read the Bulgarian quarter ordinal",
    summary: "`parse` failed on `1-во тримес.`, the Bulgarian abbreviation for the first quarter.",
    example:
      "The pattern spelled the ordinal ending with a Latin `o` (`[врт]?o?`), while the locale writes the Cyrillic `о` in `-во`. Every abbreviated and wide quarter failed to match.",
    cause: "The fix accepts either letter.",
    action: "checkBulgarianQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Bulgarian locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkBulgarianQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkBulgarianQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { bg } = await import("./package/pkgs/core/src/locale/bg/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQ", { locale: bg });
const back = parse(text, "QQQ", reference, { locale: bg });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/bg/_lib/match/index.ts b/pkgs/core/src/locale/bg/_lib/match/index.ts
--- a/pkgs/core/src/locale/bg/_lib/match/index.ts
+++ b/pkgs/core/src/locale/bg/_lib/match/index.ts
@@ -18,8 +18,8 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
-  abbreviated: /^[1234](-?[врт]?o?)? тримес.?/i,
-  wide: /^[1234](-?[врт]?о?)? тримесечие/i,
+  abbreviated: /^[1234](-?[врт]?[оo]?)? тримес.?/i,
+  wide: /^[1234](-?[врт]?[оo]?)? тримесечие/i,
 };
 const parseQuarterPatterns = {
   any: [/1/i, /2/i, /3/i, /4/i] as const,
@@ -68,7 +68,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^(преди о|след о|в по|на о|през|веч|сут|следо)/i,
+  any: /^(преди обяд|след обяд|в полунощ|на обяд|през нощта|вечерта|сутринта|следобед)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/az/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-azerbaijani-quarter-parse",
    title: "parse could not read the Azerbaijani quarter suffix",
    summary: "`parse` failed on `3cü kvartal`, the Azerbaijani name of the third quarter.",
    example:
      "The wide pattern allowed `ci` after the digit, but the locale writes `cü` (`3cü kvartal`). The wide quarter never matched.",
    cause: "The fix accepts the `cü` suffix.",
    action: "checkAzerbaijaniQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 2,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Azerbaijani locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkAzerbaijaniQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkAzerbaijaniQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 2;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { az } = await import("./package/pkgs/core/src/locale/az/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 6, 15, 12);
const text = format(date, "QQQQ", { locale: az });
const back = parse(text, "QQQQ", reference, { locale: az });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/az/_lib/match/index.ts b/pkgs/core/src/locale/az/_lib/match/index.ts
--- a/pkgs/core/src/locale/az/_lib/match/index.ts
+++ b/pkgs/core/src/locale/az/_lib/match/index.ts
@@ -18,7 +18,7 @@
 const matchQuarterPatterns = {
   narrow: /^[1234]$/i,
   abbreviated: /^K[1234]$/i,
-  wide: /^[1234](ci)? kvartal$/i,
+  wide: /^[1234](c[üu]|ci)? kvartal$/i,
 };
 const parseQuarterPatterns = {
   any: [/1/i, /2/i, /3/i, /4/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ar/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-arabic-quarter-parse",
    title: "parse could not read the Arabic quarter words",
    summary: "`parse` failed on `الربع الرابع`, the Arabic name of the fourth quarter.",
    example:
      "The wide pattern matched the words, but the parse table only knew the digits, so the matched Arabic word claimed no quarter and the parse failed.",
    cause: "The fix adds parse patterns for the four words.",
    action: "checkArabicQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 3,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Arabic locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkArabicQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkArabicQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 3;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ar } = await import("./package/pkgs/core/src/locale/ar/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 9, 15, 12);
const text = format(date, "QQQQ", { locale: ar });
const back = parse(text, "QQQQ", reference, { locale: ar });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ar/_lib/match/index.ts b/pkgs/core/src/locale/ar/_lib/match/index.ts
--- a/pkgs/core/src/locale/ar/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ar/_lib/match/index.ts
@@ -21,6 +21,7 @@
   wide: /الربع (الأول|الثاني|الثالث|الرابع)/,
 };
 const parseQuarterPatterns = {
+  wide: [/الأول/, /الثاني/, /الثالث/, /الرابع/] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gd/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-scottish-gaelic-quarter-parse",
    title: "parse could not read the Gaelic quarter names",
    summary: "`parse` failed on `a' chiad chairteal`, the Gaelic name of the first quarter.",
    example:
      "The wide pattern expected a digit followed by `cairteal`, but the locale writes `a' chiad chairteal`, `an dàrna cairteal`, `an treas cairteal` and `an ceathramh cairteal`. No wide quarter matched.",
    cause: "The fix matches the phrases and adds parse patterns for them.",
    action: "checkGaelicQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Scottish Gaelic locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkGaelicQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkGaelicQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gd } = await import("./package/pkgs/core/src/locale/gd/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQQ", { locale: gd });
const back = parse(text, "QQQQ", reference, { locale: gd });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gd/_lib/match/index.ts b/pkgs/core/src/locale/gd/_lib/match/index.ts
--- a/pkgs/core/src/locale/gd/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gd/_lib/match/index.ts
@@ -18,9 +18,10 @@
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
   abbreviated: /^c[1234]/i,
-  wide: /^[1234](cd|na|tr|mh)? cairteal/i,
+  wide: /^(a' chiad|an dàrna|an treas|an ceathramh) (c|ch)airteal/i,
 };
 const parseQuarterPatterns = {
+  wide: [/chiad/, /dàrna/, /treas/, /ceathramh/] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
 };
\x20
@@ -45,18 +46,18 @@
     /^d/i,
   ] as const,
   any: [
-    /^fa/i,
-    /^ge/i,
-    /^mà/i,
-    /^gi/i,
-    /^c/i,
-    /^ò/i,
-    /^i/i,
-    /^l/i,
-    /^su/i,
-    /^d/i,
-    /^sa/i,
-    /^d/i,
+    /^(am )?fa/i,
+    /^(an )?ge/i,
+    /^(am )?mà/i,
+    /^(an )?gi/i,
+    /^(an )?c/i,
+    /^(an t-)?ò/i,
+    /^(an t-)?i/i,
+    /^(an )?l/i,
+    /^(an t-)?su/i,
+    /^(an )?dà/i,
+    /^(an t-)?sa/i,
+    /^(an )?dù/i,
   ] as const,
 };
\x20
@@ -68,12 +69,12 @@
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^c/i, /^a/i, /^h/i, /^s/i] as const,
-  any: [/^d/i, /^l/i, /^m/i, /^c/i, /^a/i, /^h/i, /^s/i] as const,
+  any: [/^(did|dò)/i, /^(dil|lu)/i, /^(dim|mà)/i, /^(dic|ci)/i, /^(dia|ar)/i, /^(dih|ha)/i, /^(dis|sa)/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|mi|n|(san|aig) (madainn|feasgar|feasgar|oidhche))/i,
-  any: /^([ap]\\.?\\s?m\\.?|meadhan oidhche|meadhan là|(san|aig) (madainn|feasgar|feasgar|oidhche))/i,
+  any: /^([ap]\\.?\\s?m\\.?|meadhan oidhche|meadhan là|(sa |san |aig |air an )?(mhadainn|madainn|feasgar|oidhche))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/vi/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-vietnamese-quarter-parse",
    title: "parse read the Vietnamese second quarter as the first",
    summary:
      "`parse` returned the first quarter for `quý II`, the Vietnamese name of the second quarter.",
    example:
      "The parse patterns were anchored to the end of the text (`/(1|i)$/`, `/(2|ii)$/`), so the last `i` of `II` matched the first pattern and `quý II` became the first quarter. The abbreviated `Q1` form only worked because it ends in a digit.",
    cause: "The fix matches the whole numeral, with or without the `quý` or `Q` prefix.",
    action: "checkVietnameseQuarter()",
    observation: "parsedQuarter",
    actual: 0,
    expected: 1,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Vietnamese locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = 0

State 2: <checkVietnameseQuarter>
/\ tested = TRUE
/\ parsedQuarter = 0`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = 0;

export const checkVietnameseQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { vi } = await import("./package/pkgs/core/src/locale/vi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 3, 15, 12);
const text = format(date, "QQQQ", { locale: vi });
const back = parse(text, "QQQQ", reference, { locale: vi });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/vi/_lib/match/index.ts b/pkgs/core/src/locale/vi/_lib/match/index.ts
--- a/pkgs/core/src/locale/vi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/vi/_lib/match/index.ts
@@ -21,7 +21,7 @@
   wide: /^quý ([1234]|i{1,3}v?)/i,
 };
 const parseQuarterPatterns = {
-  any: [/(1|i)$/i, /(2|ii)$/i, /(3|iii)$/i, /(4|iv)$/i] as const,
+  any: [/^(q|quý )?(1|i)$/i, /^(q|quý )?(2|ii)$/i, /^(q|quý )?(3|iii)$/i, /^(q|quý )?(4|iv)$/i] as const,
 };
\x20
 const matchMonthPatterns = {
@@ -100,9 +100,9 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(a|p|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
-  abbreviated: /^(am|pm|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
-  wide: /^(ch[^i]*|sa|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
+  narrow: /^(a|p|nửa đêm|trưa|(giờ )?(sáng|chiều|tối|đêm))/i,
+  abbreviated: /^(am|pm|nửa đêm|trưa|(giờ )?(sáng|chiều|tối|đêm))/i,
+  wide: /^(ch[^i]*|sa|nửa đêm|giữa trưa|trưa|(vào buổi |vào ban |giờ )?(sáng|chiều|tối|đêm))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ht/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-haitian-quarter-parse",
    title: "parse could not read the Haitian abbreviated quarter",
    summary: "`parse` failed on `1ye trim.`, the Haitian abbreviation for the first quarter.",
    example:
      "The abbreviated values are `1ye trim.` to `4ye trim.`, but the match pattern expected a leading `t` followed by a digit. No abbreviated quarter matched.",
    cause: "The fix matches the digit, the suffix and the abbreviation of `trimès`.",
    action: "checkHaitianQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Haitian Creole locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkHaitianQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkHaitianQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ht } = await import("./package/pkgs/core/src/locale/ht/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQ", { locale: ht });
const back = parse(text, "QQQ", reference, { locale: ht });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ht/_lib/match/index.ts b/pkgs/core/src/locale/ht/_lib/match/index.ts
--- a/pkgs/core/src/locale/ht/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ht/_lib/match/index.ts
@@ -17,7 +17,7 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
-  abbreviated: /^t[1234]/i,
+  abbreviated: /^[1234](ye|yèm)? trim\\.?/i,
   wide: /^[1234](ye|yèm)? trimès/i,
 };
 const parseQuarterPatterns = {
@@ -73,12 +73,12 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|minwit|midi|mat\\.?|ap\\.?m\\.?|swa)/i,
-  any: /^([ap]\\.?\\s?m\\.?|nan maten|nan aprèmidi|nan aswè)/i,
+  any: /^([ap]\\.?\\s?m\\.?|(nan )?(maten|aprèmidi|aswè|swa))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^a/i,
-    pm: /^p/i,
+    am: /^a(\\.?\\s?m\\.?)?$/i,
+    pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^min/i,
     noon: /^mid/i,
     morning: /mat/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hi/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-hindi-quarter-parse",
    title: "parse could not read the Hindi quarter words",
    summary: "`parse` failed on `पहली तिमाही`, the Hindi name of the first quarter.",
    example:
      "The wide values are `पहली तिमाही`, `दूसरी तिमाही`, `तीसरी तिमाही` and `चौथी तिमाही`, but the pattern required a digit in front of the word and the parse table only knew digits. No wide quarter matched.",
    cause: "The fix matches the words and adds parse patterns for them.",
    action: "checkHindiQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 0,
    invariant: "keepsQuarter",
    property:
      "Node formats the quarter with the Hindi locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the same quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkHindiQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkHindiQuarter = () => {
  tested = true;
  parsedQuarter = outputs.quarter;
};

export const keepsQuarter = () => !tested || parsedQuarter === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hi } = await import("./package/pkgs/core/src/locale/hi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15, 12);
const text = format(date, "QQQQ", { locale: hi });
const back = parse(text, "QQQQ", reference, { locale: hi });
console.log(
  JSON.stringify({
    quarter: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/hi/_lib/match/index.ts b/pkgs/core/src/locale/hi/_lib/match/index.ts
--- a/pkgs/core/src/locale/hi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hi/_lib/match/index.ts
@@ -20,9 +20,10 @@
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
   abbreviated: /^ति[1234]/i,
-  wide: /^[1234](पहली|दूसरी|तीसरी|चौथी)? तिमाही/i,
+  wide: /^(पहली|दूसरी|तीसरी|चौथी) तिमाही/i,
 };
 const parseQuarterPatterns = {
+  wide: [/पहली/, /दूसरी/, /तीसरी/, /चौथी/] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
 };
\x20
@@ -85,7 +86,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(पू|अ|म|द.\\?|सु|दो|शा|रा)/i,
-  any: /^(पूर्वाह्न|अपराह्न|म|द.\\?|सु|दो|शा|रा)/i,
+  any: /^(पूर्वाह्न|अपराह्न|मध्यरात्रि|दोपहर|सुबह|शाम|रात)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/fr/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-french-era-parse",
    title: "parse could not read the French era",
    summary: "`parse` failed on `ap. J.-C 2023`, the French way to write the current era.",
    example:
      "The abbreviated matcher expected `ap.J-C` or `apr.J-C`, without the space and the dot that the formatter writes in `ap. J.-C`. Any French date written with its era failed to parse.",
    cause: "The fix matches the form the formatter writes.",
    action: "checkFrenchEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in French, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkFrenchEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkFrenchEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { fr } = await import("./package/pkgs/core/src/locale/fr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: fr });
const back = parse(text, "G y", reference, { locale: fr });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/fr/_lib/match/index.ts b/pkgs/core/src/locale/fr/_lib/match/index.ts
--- a/pkgs/core/src/locale/fr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/fr/_lib/match/index.ts
@@ -8,7 +8,7 @@
\x20
 const matchEraPatterns = {
   narrow: /^(av\\.J\\.C|ap\\.J\\.C|ap\\.J\\.-C)/i,
-  abbreviated: /^(av\\.J\\.-C|av\\.J-C|apr\\.J\\.-C|apr\\.J-C|ap\\.J-C)/i,
+  abbreviated: /^(av\\.? J\\.-C|ap\\.? J\\.-C)/i,
   wide: /^(avant Jésus-Christ|après Jésus-Christ)/i,
 };
 const parseEraPatterns = {
@@ -74,12 +74,12 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|minuit|midi|mat\\.?|ap\\.?m\\.?|soir|nuit)/i,
-  any: /^([ap]\\.?\\s?m\\.?|du matin|de l'après[-\\s]midi|du soir|de la nuit)/i,
+  any: /^([ap]\\.?\\s?m\\.?|minuit|midi|(du )?matin|(de l['’])?après[-\\s]midi|(du )?soir|(de la )?nuit)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^a/i,
-    pm: /^p/i,
+    am: /^a(\\.?\\s?m\\.?)?$/i,
+    pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^min/i,
     noon: /^mid/i,
     morning: /mat/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ckb/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-sorani-era-parse",
    title: "parse could not read the Central Kurdish era",
    summary: "`parse` failed on `دوای زاین 2023`, the Sorani way to write the current era.",
    example:
      "The wide pattern began with a space before `دوای زاین`, so the text without one never matched, and the parse patterns listed the era letters in the opposite order with a stateful `g` flag.",
    cause: "The fix removes the leading space and maps each era to its own letter.",
    action: "checkSoraniEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in Central Kurdish, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkSoraniEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkSoraniEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ckb } = await import("./package/pkgs/core/src/locale/ckb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "GGGG y", { locale: ckb });
const back = parse(text, "GGGG y", reference, { locale: ckb });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ckb/_lib/match/index.ts b/pkgs/core/src/locale/ckb/_lib/match/index.ts
--- a/pkgs/core/src/locale/ckb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ckb/_lib/match/index.ts
@@ -9,22 +9,22 @@
 const matchEraPatterns = {
   narrow: /^(پ|د)/i,
   abbreviated: /^(پ-ز|د.ز)/i,
-  wide: /^(پێش زاین| دوای زاین)/i,
+  wide: /^(پێش زاین|دوای زاین)/i,
 };
 const parseEraPatterns = {
-  any: [/^د/g, /^پ/g] as const,
+  any: [/^پ/, /^د/] as const,
 };
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
-  abbreviated: /^م[1234]چ/i,
-  wide: /^(یەکەم|دووەم|سێیەم| چوارەم) (چارەگی)? quarter/i,
+  abbreviated: /^چ[1234]م/i,
+  wide: /^(چارەگی )?(یەکەم|دووەم|سێیەم|چوارەم)/i,
 };
 const parseQuarterPatterns = {
   wide: [
     /چارەگی یەکەم/,
     /چارەگی دووەم/,
-    /چارەگی سيیەم/,
+    /چارەگی سێیەم/,
     /چارەگی چوارەم/,
   ] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
@@ -52,7 +52,7 @@
     /^ک-ی/i,
   ] as const,
   any: [
-    /^کان-دوو/i,
+    /^(کان-دوو|کانوونی دووەم)/i,
     /^شوب/i,
     /^ئاد/i,
     /^نیس/i,
@@ -60,10 +60,10 @@
     /^حوز/i,
     /^تەم/i,
     /^ئاب/i,
-    /^ئەل/i,
-    /^تش-یەک/i,
-    /^تش-دوو/i,
-    /^|کان-یەک/i,
+    /^(ئەل|ئەیل)/i,
+    /^(تش-یەک|تشرینی یەکەم)/i,
+    /^(تش-دوو|تشرینی دووەم)/i,
+    /^(کان-یەک|کانوونی یەکەم)/i,
   ] as const,
 };
\x20
@@ -74,13 +74,14 @@
   wide: /^(یەک شەمە|دوو شەمە|سێ شەمە|چوار شەمە|پێنج شەمە|هەینی|شەمە)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
+  any: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(پ|د|ن-ش|ن| (بەیانی|دوای نیوەڕۆ|ئێوارە|شەو))/i,
-  abbreviated: /^(پ-ن|د-ن|نیوە شەو|نیوەڕۆ|بەیانی|دوای نیوەڕۆ|ئێوارە|شەو)/,
+  abbreviated:
+    /^(پێش نیوەڕۆ|لە بەیانیدا|لە دوای نیوەڕۆدا|لە ئێوارەدا|لە شەودا|نیوە شەو|نیوەڕۆ|بەیانی|دوای نیوەڕۆ|ئێوارە|شەو|پ-ن|د-ن)/,
   wide: /^(پێش نیوەڕۆ|دوای نیوەڕۆ|نیوەڕۆ|نیوە شەو|لەبەیانیدا|لەدواینیوەڕۆدا|لە ئێوارەدا|لە شەودا)/,
   any: /^(پ|د|بەیانی|نیوەڕۆ|ئێوارە|شەو)/,
 };
@@ -91,7 +92,7 @@
     midnight: /^ن-ش/i,
     noon: /^ن/i,
     morning: /بەیانی/i,
-    afternoon: /دواینیوەڕۆ/i,
+    afternoon: /دوای نیوەڕۆ/i,
     evening: /ئێوارە/i,
     night: /شەو/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ug/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-uyghur-era-parse",
    title: "parse read the Uyghur current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `ك 2023`, the Uyghur way to write 2023 in the current era.",
    example:
      "The era table had no abbreviated pattern, and its parse patterns knew only the wide phrases (`مىيلادىدىن بۇرۇن`, `مىيلادىدىن كىيىن`), so the abbreviated letter `ك` was not recognised and the year was turned into its BC counterpart.",
    cause: "The fix adds the abbreviated letter and parses both the letters and the phrases.",
    action: "checkUyghurEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in Uyghur, parses the text back and records the year. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkUyghurEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkUyghurEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ug } = await import("./package/pkgs/core/src/locale/ug/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: ug });
const back = parse(text, "G y", reference, { locale: ug });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ug/_lib/match/index.ts b/pkgs/core/src/locale/ug/_lib/match/index.ts
--- a/pkgs/core/src/locale/ug/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ug/_lib/match/index.ts
@@ -8,10 +8,11 @@
\x20
 const matchEraPatterns = {
   narrow: /^(ب|ك)/i,
+  abbreviated: /^(ب|ك)/i,
   wide: /^(مىيلادىدىن بۇرۇن|مىيلادىدىن كىيىن)/i,
 };
 const parseEraPatterns = {
-  any: [/^بۇرۇن/i, /^كىيىن/i] as const,
+  any: [/بۇرۇن|^ب/i, /كىيىن|^ك/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/az/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-azerbaijani-era-parse",
    title: "parse could not read the Azerbaijani era",
    summary: "`parse` failed on `bizim era 2023`, the Azerbaijani way to write the current era.",
    example:
      "The matcher expected English `b.c.` and `a.d.` spellings while the locale writes `e.ə` and `b.e` and the wide phrases `eramızdan əvvəl` and `bizim era`. The wide pattern also anchored at the end of the whole text, so the year after it could never follow.",
    cause: "The fix matches the letters and phrases the locale writes and drops the end anchor.",
    action: "checkAzerbaijaniEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in Azerbaijani, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkAzerbaijaniEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkAzerbaijaniEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { az } = await import("./package/pkgs/core/src/locale/az/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "GGGG y", { locale: az });
const back = parse(text, "GGGG y", reference, { locale: az });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/az/_lib/match/index.ts b/pkgs/core/src/locale/az/_lib/match/index.ts
--- a/pkgs/core/src/locale/az/_lib/match/index.ts
+++ b/pkgs/core/src/locale/az/_lib/match/index.ts
@@ -7,18 +7,18 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^(b|a)$/i,
-  abbreviated: /^(b\\.?\\s?c\\.?|b\\.?\\s?c\\.?\\s?e\\.?|a\\.?\\s?d\\.?|c\\.?\\s?e\\.?)$/i,
-  wide: /^(bizim eradan əvvəl|bizim era)$/i,
+  narrow: /^(e\\.?ə|b\\.?e)/i,
+  abbreviated: /^(e\\.?ə|b\\.?e)/i,
+  wide: /^(eramızdan əvvəl|bizim era)/i,
 };
 const parseEraPatterns = {
-  any: [/^b$/i, /^(a|c)$/i] as const,
+  any: [/^e/i, /^b/i] as const,
 };
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]$/i,
   abbreviated: /^K[1234]$/i,
-  wide: /^[1234](ci)? kvartal$/i,
+  wide: /^[1234](c[üu]|ci)? kvartal$/i,
 };
 const parseQuarterPatterns = {
   any: [/1/i, /2/i, /3/i, /4/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hi/_lib/match/index.ts",
    line: 10,
    project: "date-fns",
    slug: "date-fns-hindi-era-parse",
    title: "parse could not read the Hindi era",
    summary: "`parse` failed on `ईसा-पूर्व` and `ईस्वी`, the Hindi era names.",
    example:
      "The abbreviated pattern allowed an optional dot and space between `ईसा` and `पूर्व`, but not the hyphen the locale writes, and the parse patterns were the ASCII letters `b` and `a`.",
    cause:
      "The fix matches the hyphenated and current-era words and maps them by their own letters.",
    action: "checkHindiEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in Hindi, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkHindiEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkHindiEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hi } = await import("./package/pkgs/core/src/locale/hi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: hi });
const back = parse(text, "G y", reference, { locale: hi });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/hi/_lib/match/index.ts b/pkgs/core/src/locale/hi/_lib/match/index.ts
--- a/pkgs/core/src/locale/hi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hi/_lib/match/index.ts
@@ -9,20 +9,21 @@
\x20
 const matchEraPatterns = {
   narrow: /^(ईसा-पूर्व|ईस्वी)/i,
-  abbreviated: /^(ईसा\\.?\\s?पूर्व\\.?|ईसा\\.?)/i,
+  abbreviated: /^(ईसा-?पूर्व|ईस्वी|ईसा)/i,
   wide: /^(ईसा-पूर्व|ईसवी पूर्व|ईसवी सन|ईसवी)/i,
 };
\x20
 const parseEraPatterns = {
-  any: [/^b/i, /^(a|c)/i] as const,
+  any: [/^ईसा-?पूर्व/i, /^ई/i] as const,
 };
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
   abbreviated: /^ति[1234]/i,
-  wide: /^[1234](पहली|दूसरी|तीसरी|चौथी)? तिमाही/i,
+  wide: /^(पहली|दूसरी|तीसरी|चौथी) तिमाही/i,
 };
 const parseQuarterPatterns = {
+  wide: [/पहली/, /दूसरी/, /तीसरी/, /चौथी/] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
 };
\x20
@@ -85,7 +86,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(पू|अ|म|द.\\?|सु|दो|शा|रा)/i,
-  any: /^(पूर्वाह्न|अपराह्न|म|द.\\?|सु|दो|शा|रा)/i,
+  any: /^(पूर्वाह्न|अपराह्न|मध्यरात्रि|दोपहर|सुबह|शाम|रात)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/kk/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-kazakh-era-parse",
    title: "parse read the Kazakh current era as the earlier one",
    summary: "`parse` failed on `б.з. 2023`, the Kazakh way to write 2023 in the current era.",
    example:
      "Both the narrow and abbreviated patterns required the BC suffix `д`, so the current era `б.з.` never matched, and the parse patterns began with the letter both eras share (`б`), which turned current-era years into BC.",
    cause:
      "The fix matches both forms and tells them apart by the trailing `д` or by the word that follows.",
    action: "checkKazakhEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in Kazakh, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkKazakhEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkKazakhEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { kk } = await import("./package/pkgs/core/src/locale/kk/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: kk });
const back = parse(text, "G y", reference, { locale: kk });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/kk/_lib/match/index.ts b/pkgs/core/src/locale/kk/_lib/match/index.ts
--- a/pkgs/core/src/locale/kk/_lib/match/index.ts
+++ b/pkgs/core/src/locale/kk/_lib/match/index.ts
@@ -7,12 +7,12 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^((б )?з\\.?\\s?д\\.?)/i,
-  abbreviated: /^((б )?з\\.?\\s?д\\.?)/i,
+  narrow: /^(б\\.?\\s?з\\.?\\s?д\\.?|б\\.?\\s?з\\.?)/i,
+  abbreviated: /^(б\\.?\\s?з\\.?\\s?д\\.?|б\\.?\\s?з\\.?)/i,
   wide: /^(біздің заманымызға дейін|біздің заманымыз|біздің заманымыздан)/i,
 };
 const parseEraPatterns = {
-  any: [/^б/i, /^з/i] as const,
+  any: [/д\\.?$|дейін/, /заманымыз|з\\.?$/] as const,
 };
\x20
 const matchQuarterPatterns = {
@@ -63,8 +63,8 @@
     /^а/i,
     /^н/i,
     /^с/i,
+    /^мам/i,
     /^м/i,
-    /^м/i,
     /^ш/i,
     /^т/i,
     /^қ/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ug/_lib/match/index.ts",
    line: 17,
    project: "date-fns",
    slug: "date-fns-uyghur-quarter-parse",
    title: "parse could not read the Uyghur quarter words",
    summary: "`parse` failed on `تۆتىنجى چارەك`, the Uyghur name of the fourth quarter.",
    example:
      "The wide values put the ordinal word first (`بىرىنجى چارەك`), while the match pattern expected `چارەك 1`, and the parse table only knew digits. No wide quarter matched.",
    cause: "The fix matches the words and adds parse patterns for them.",
    action: "checkUyghurQuarter()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 3,
    invariant: "keepsQuarter",
    property:
      "Node formats the fourth quarter with the Uyghur locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the fourth.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkUyghurQuarter>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkUyghurQuarter = () => {
  tested = true;
  parsedQuarter = outputs.value;
};

export const keepsQuarter = () => !tested || parsedQuarter === 3;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ug } = await import("./package/pkgs/core/src/locale/ug/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 9, 15, 12);
const text = format(date, "QQQQ", { locale: ug });
const back = parse(text, "QQQQ", reference, { locale: ug });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ug/_lib/match/index.ts b/pkgs/core/src/locale/ug/_lib/match/index.ts
--- a/pkgs/core/src/locale/ug/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ug/_lib/match/index.ts
@@ -17,9 +17,10 @@
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
   abbreviated: /^چ[1234]/i,
-  wide: /^چارەك [1234]/i,
+  wide: /^(بىرىنجى|ئىككىنجى|ئۈچىنجى|تۆتىنجى) چارەك/i,
 };
 const parseQuarterPatterns = {
+  wide: [/بىرىنجى/, /ئىككىنجى/, /ئۈچىنجى/, /تۆتىنجى/] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/pl/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-polish-era-parse",
    title: "parse could not read the Polish era followed by a year",
    summary: "`parse` failed on `n.e. 2023`, the Polish way to write 2023 in the current era.",
    example:
      "The era pattern ended with `s*`, so it swallowed the space that the format's separator needed, and the year after it could not be read. The era alone parsed, but `G y` did not.",
    cause: "The fix stops the era pattern at the last letter of the abbreviation.",
    action: "checkPolishEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkPolishEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkPolishEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { pl } = await import("./package/pkgs/core/src/locale/pl/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: pl });
const back = parse(text, "G y", reference, { locale: pl });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/pl/_lib/match/index.ts b/pkgs/core/src/locale/pl/_lib/match/index.ts
--- a/pkgs/core/src/locale/pl/_lib/match/index.ts
+++ b/pkgs/core/src/locale/pl/_lib/match/index.ts
@@ -7,8 +7,8 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^(p\\.?\\s*n\\.?\\s*e\\.?\\s*|n\\.?\\s*e\\.?\\s*)/i,
-  abbreviated: /^(p\\.?\\s*n\\.?\\s*e\\.?\\s*|n\\.?\\s*e\\.?\\s*)/i,
+  narrow: /^(p\\.?\\s*n\\.?\\s*e\\.?|n\\.?\\s*e\\.?)/i,
+  abbreviated: /^(p\\.?\\s*n\\.?\\s*e\\.?|n\\.?\\s*e\\.?)/i,
   wide: /^(przed\\s*nasz(ą|a)\\s*er(ą|a)|naszej\\s*ery)/i,
 };
 const parseEraPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/uz/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-uzbek-era-parse",
    title: "parse read the Uzbek current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `M. 2023`, the Uzbek way to write 2023 in the current era.",
    example:
      "The abbreviated pattern required the BC form `M.A` and never accepted the current era `M.`, while the parse patterns were the English letters `b` and `a`. Wide dates were also spelled `Milodiy`, which the pattern did not list.",
    cause:
      "The fix matches both abbreviations and both wide words and maps each era to its own form.",
    action: "checkUzbekEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkUzbekEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkUzbekEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { uz } = await import("./package/pkgs/core/src/locale/uz/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: uz });
const back = parse(text, "G y", reference, { locale: uz });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/uz/_lib/match/index.ts b/pkgs/core/src/locale/uz/_lib/match/index.ts
--- a/pkgs/core/src/locale/uz/_lib/match/index.ts
+++ b/pkgs/core/src/locale/uz/_lib/match/index.ts
@@ -8,17 +8,17 @@
\x20
 const matchEraPatterns = {
   narrow: /^(m\\.a|m\\.)/i,
-  abbreviated: /^(m\\.a\\.?\\s?m\\.?)/i,
-  wide: /^(miloddan avval|miloddan keyin)/i,
+  abbreviated: /^(m\\.a|m\\.)/i,
+  wide: /^(miloddan avvalgi|milodiy)/i,
 };
 const parseEraPatterns = {
-  any: [/^b/i, /^(a|c)/i] as const,
+  any: [/^(m\\.a|miloddan avvalgi)/i, /^(m\\.?$|milodiy)/i] as const,
 };
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
-  abbreviated: /^q[1234]/i,
-  wide: /^[1234](chi)? chorak/i,
+  abbreviated: /^ch\\.?[1234]/i,
+  wide: /^[1234]-?chi chorak/i,
 };
 const parseQuarterPatterns = {
   any: [/1/i, /2/i, /3/i, /4/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sq/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-albanian-era-parse",
    title: "parse could not read the Albanian era",
    summary: "`parse` failed on `MK 2023`, the Albanian abbreviation for the current era.",
    example:
      "The abbreviated pattern expected English `b.c.` and `a.d.`, while the locale writes `PK` and `MK`. The narrow pattern matched only the first letter of `MK`, leaving the rest to break the year.",
    cause: "The fix matches the two abbreviations the locale writes.",
    action: "checkAlbanianEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkAlbanianEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkAlbanianEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sq } = await import("./package/pkgs/core/src/locale/sq/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: sq });
const back = parse(text, "G y", reference, { locale: sq });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/sq/_lib/match/index.ts b/pkgs/core/src/locale/sq/_lib/match/index.ts
--- a/pkgs/core/src/locale/sq/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sq/_lib/match/index.ts
@@ -8,17 +8,17 @@
\x20
 const matchEraPatterns = {
   narrow: /^(p|m)/i,
-  abbreviated: /^(b\\.?\\s?c\\.?|b\\.?\\s?c\\.?\\s?e\\.?|a\\.?\\s?d\\.?|c\\.?\\s?e\\.?)/i,
+  abbreviated: /^(pk|mk)/i,
   wide: /^(para krishtit|mbas krishtit)/i,
 };
 const parseEraPatterns = {
-  any: [/^b/i, /^(p|m)/i] as const,
+  any: [/^p/i, /^m/i] as const,
 };
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
   abbreviated: /^q[1234]/i,
-  wide: /^[1234]-mujori (i{1,3}|iv)/i,
+  wide: /^[1234]-mujori (iv|i{1,3})/i,
 };
 const parseQuarterPatterns = {
   any: [/1/i, /2/i, /3/i, /4/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ht/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-haitian-era-parse",
    title: "parse could not read the Haitian narrow era",
    summary: "`parse` failed on `ap. J.-K 2023`, the Haitian way to write 2023 in the current era.",
    example:
      "The abbreviated pattern expected `ap.J-K`, without the space and dot the formatter writes, and the wide pattern said `avan Jezi Kris` where the locale writes `anvan Jezi Kris`.",
    cause: "The fix matches the form the formatter writes and corrects the wide word.",
    action: "checkHaitianEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkHaitianEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkHaitianEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ht } = await import("./package/pkgs/core/src/locale/ht/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: ht });
const back = parse(text, "G y", reference, { locale: ht });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ht/_lib/match/index.ts b/pkgs/core/src/locale/ht/_lib/match/index.ts
--- a/pkgs/core/src/locale/ht/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ht/_lib/match/index.ts
@@ -8,8 +8,8 @@
\x20
 const matchEraPatterns = {
   narrow: /^(av\\.J\\.K|ap\\.J\\.K|ap\\.J\\.-K)/i,
-  abbreviated: /^(av\\.J\\.-K|av\\.J-K|apr\\.J\\.-K|apr\\.J-K|ap\\.J-K)/i,
-  wide: /^(avan Jezi Kris|apre Jezi Kris)/i,
+  abbreviated: /^(av\\.? J\\.-K|ap\\.? J\\.-K)/i,
+  wide: /^(anvan Jezi Kris|apre Jezi Kris)/i,
 };
 const parseEraPatterns = {
   any: [/^av/i, /^ap/i] as const,
@@ -17,7 +17,7 @@
\x20
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
-  abbreviated: /^t[1234]/i,
+  abbreviated: /^[1234](ye|yèm)? trim\\.?/i,
   wide: /^[1234](ye|yèm)? trimès/i,
 };
 const parseQuarterPatterns = {
@@ -73,12 +73,12 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|minwit|midi|mat\\.?|ap\\.?m\\.?|swa)/i,
-  any: /^([ap]\\.?\\s?m\\.?|nan maten|nan aprèmidi|nan aswè)/i,
+  any: /^([ap]\\.?\\s?m\\.?|(nan )?(maten|aprèmidi|aswè|swa))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^a/i,
-    pm: /^p/i,
+    am: /^a(\\.?\\s?m\\.?)?$/i,
+    pm: /^p(\\.?\\s?m\\.?)?$/i,
     midnight: /^min/i,
     noon: /^mid/i,
     morning: /mat/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gu/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-gujarati-era-parse",
    title: "parse read the Gujarati current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `ઈ.સ. 2023`, the Gujarati abbreviation for the current era.",
    example:
      "The era was matched, but the parse patterns expected the letters `ઈસપૂ` and `ઈસ` without the dots that the abbreviation contains, so no era was claimed and the year became its BC counterpart.",
    cause:
      "The fix matches the abbreviation by its `પૂર્વે` marker and otherwise by the leading letter.",
    action: "checkGujaratiEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkGujaratiEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkGujaratiEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gu } = await import("./package/pkgs/core/src/locale/gu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: gu });
const back = parse(text, "G y", reference, { locale: gu });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gu/_lib/match/index.ts b/pkgs/core/src/locale/gu/_lib/match/index.ts
--- a/pkgs/core/src/locale/gu/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gu/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(ઈસવીસન\\sપૂર્વે|ઈસવીસન)/i,
 };
 const parseEraPatterns = {
-  any: [/^ઈસપૂ/i, /^ઈસ/i] as const,
+  any: [/પૂર્વે/i, /^ઈ/i] as const,
 };
\x20
 const matchQuarterPatterns = {
@@ -74,7 +74,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|મ\\.?|સ|બ|સાં|રા)/i,
-  any: /^(a|p|મ\\.?|સ|બ|સાં|રા)/i,
+  any: /^(a|p|‍મધ્યરાત્રિ|બપોરે|સવારે|સાંજે|રાત્રે)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -82,9 +82,9 @@
     pm: /^p/i,
     midnight: /^મ\\.?/i,
     noon: /^બ/i,
-    morning: /સ/i,
-    afternoon: /બ/i,
-    evening: /સાં/i,
+    morning: /સવારે/i,
+    afternoon: /બપોરે/i,
+    evening: /સાંજે/i,
     night: /રા/i,
   },
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ro/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-romanian-era-parse",
    title: "parse read the Romanian current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `D.C. 2023`, the Romanian abbreviation for the current era.",
    example:
      "The era was matched, but the parse patterns expected `ÎC` and `DC` without the dots that the abbreviations contain, so no era was claimed and the year became its BC counterpart.",
    cause: "The fix identifies each era by its leading letter.",
    action: "checkRomanianEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkRomanianEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkRomanianEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ro } = await import("./package/pkgs/core/src/locale/ro/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: ro });
const back = parse(text, "G y", reference, { locale: ro });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ro/_lib/match/index.ts b/pkgs/core/src/locale/ro/_lib/match/index.ts
--- a/pkgs/core/src/locale/ro/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ro/_lib/match/index.ts
@@ -13,7 +13,7 @@
   wide: /^(Înainte de Cristos|Înaintea erei noastre|După Cristos|Era noastră)/i,
 };
 const parseEraPatterns = {
-  any: [/^ÎC/i, /^DC/i] as const,
+  any: [/^Î/i, /^D/i] as const,
   wide: [
     /^(Înainte de Cristos|Înaintea erei noastre)/i,
     /^(După Cristos|Era noastră)/i,
@@ -23,9 +23,10 @@
 const matchQuarterPatterns = {
   narrow: /^[1234]/i,
   abbreviated: /^T[1234]/i,
-  wide: /^trimestrul [1234]/i,
+  wide: /^(primul|al doilea|al treilea|al patrulea) trimestru/i,
 };
 const parseQuarterPatterns = {
+  wide: [/^primul/i, /^al doilea/i, /^al treilea/i, /^al patrulea/i] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
 };
\x20
@@ -69,7 +70,7 @@
   narrow: /^[dlmjvs]/i,
   short: /^(d|l|ma|mi|j|v|s)/i,
   abbreviated: /^(dum|lun|mar|mie|jo|vi|sâ)/i,
-  wide: /^(duminica|luni|marţi|miercuri|joi|vineri|sâmbătă)/i,
+  wide: /^(duminică|luni|marți|miercuri|joi|vineri|sâmbătă)/i,
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^m/i, /^j/i, /^v/i, /^s/i] as const,
@@ -78,18 +79,18 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|mn|a|(dimineaţa|după-amiaza|seara|noaptea))/i,
-  any: /^([ap]\\.?\\s?m\\.?|miezul nopții|amiaza|(dimineaţa|după-amiaza|seara|noaptea))/i,
+  any: /^(miezul nopții|amiază|dimineață|după-amiază|seară|noapte|[ap]\\.?\\s?m\\.?)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
     am: /^a/i,
     pm: /^p/i,
     midnight: /^mn/i,
-    noon: /amiaza/i,
-    morning: /dimineaţa/i,
-    afternoon: /după-amiaza/i,
-    evening: /seara/i,
-    night: /noaptea/i,
+    noon: /amiaz/i,
+    morning: /diminea[țţ]/i,
+    afternoon: /după-amiaz/i,
+    evening: /sear/i,
+    night: /noapte/i,
   },
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/te/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-telugu-era-parse",
    title: "parse read the Telugu current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `క్రీ.శ. 2023`, the Telugu abbreviation for the current era.",
    example:
      "The era matched, but the parse patterns expected the text to begin with `పూ` or `సా`, while the abbreviation begins with `క్రీ`. No era was claimed and the year became its BC counterpart.",
    cause: "The fix looks for the era markers anywhere in the matched text.",
    action: "checkTeluguEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkTeluguEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkTeluguEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { te } = await import("./package/pkgs/core/src/locale/te/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: te });
const back = parse(text, "G y", reference, { locale: te });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/te/_lib/match/index.ts b/pkgs/core/src/locale/te/_lib/match/index.ts
--- a/pkgs/core/src/locale/te/_lib/match/index.ts
+++ b/pkgs/core/src/locale/te/_lib/match/index.ts
@@ -10,10 +10,10 @@
   narrow: /^(క్రీ\\.పూ\\.|క్రీ\\.శ\\.)/i,
   abbreviated:
     /^(క్రీ\\.?\\s?పూ\\.?|ప్ర\\.?\\s?శ\\.?\\s?పూ\\.?|క్రీ\\.?\\s?శ\\.?|సా\\.?\\s?శ\\.?)/i,
-  wide: /^(క్రీస్తు పూర్వం|ప్రస్తుత శకానికి పూర్వం|క్రీస్తు శకం|ప్రస్తుత శకం)/i,
+  wide: /^(క్రీస్తు పూర్వం|ప్రస్తుత శకానికి పూర్వం|క్రీస్తుశకం|క్రీస్తు శకం|ప్రస్తుత శకం)/i,
 };
 const parseEraPatterns = {
-  any: [/^(పూ|శ)/i, /^సా/i] as const,
+  any: [/పూ/i, /శ/i] as const,
 };
\x20
 const matchQuarterPatterns = {
@@ -27,7 +27,7 @@
\x20
 const matchMonthPatterns = {
   narrow: /^(జూ|జు|జ|ఫి|మా|ఏ|మే|ఆ|సె|అ|న|డి)/i,
-  abbreviated: /^(జన|ఫిబ్ర|మార్చి|ఏప్రి|మే|జూన్|జులై|ఆగ|సెప్|అక్టో|నవ|డిసె)/i,
+  abbreviated: /^(జన|ఫిబ్ర|మార్చి|ఏప్రి|మే|జూన్|జులై|ఆగ|సెప్టెం|అక్టో|నవం|డిసెం)/i,
   wide: /^(జనవరి|ఫిబ్రవరి|మార్చి|ఏప్రిల్|మే|జూన్|జులై|ఆగస్టు|సెప్టెంబర్|అక్టోబర్|నవంబర్|డిసెంబర్)/i,
 };
 const parseMonthPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/oc/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-occitan-era-parse",
    title: "parse could not read the Occitan era",
    summary:
      "`parse` failed on `apr. J.C. 2023`, the Occitan way to write 2023 in the current era.",
    example:
      "The patterns expected `apr.J-C` without the spaces and final dot the formatter writes in `apr. J.C.`, so no era matched and the whole parse failed.",
    cause: "The fix matches the form the formatter writes.",
    action: "checkOccitanEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkOccitanEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkOccitanEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { oc } = await import("./package/pkgs/core/src/locale/oc/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: oc });
const back = parse(text, "G y", reference, { locale: oc });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/oc/_lib/match/index.ts b/pkgs/core/src/locale/oc/_lib/match/index.ts
--- a/pkgs/core/src/locale/oc/_lib/match/index.ts
+++ b/pkgs/core/src/locale/oc/_lib/match/index.ts
@@ -7,8 +7,8 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^(ab\\.J\\.C|apr\\.J\\.C|apr\\.J\\.-C)/i,
-  abbreviated: /^(ab\\.J\\.-C|ab\\.J-C|apr\\.J\\.-C|apr\\.J-C|ap\\.J-C)/i,
+  narrow: /^(ab\\.? J\\.C\\.?|apr\\.? J\\.C\\.?)/i,
+  abbreviated: /^(ab\\.? J\\.C\\.?|apr\\.? J\\.C\\.?)/i,
   wide: /^(abans Jèsus-Crist|après Jèsus-Crist)/i,
 };
 const parseEraPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/kn/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-kannada-era-parse",
    title: "parse read the Kannada current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `ಕ್ರಿ.ಶ 2023`, the Kannada abbreviation for the current era.",
    example:
      "The era matched, but the parse patterns expected the text to begin with `ಪೂ` or `ಪ್ರ`, while the abbreviation begins with `ಕ್ರಿ`. The era was not claimed and the year became its BC counterpart.",
    cause: "The fix looks for the era markers anywhere in the matched text.",
    action: "checkKannadaEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkKannadaEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkKannadaEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { kn } = await import("./package/pkgs/core/src/locale/kn/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: kn });
const back = parse(text, "G y", reference, { locale: kn });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/kn/_lib/match/index.ts b/pkgs/core/src/locale/kn/_lib/match/index.ts
--- a/pkgs/core/src/locale/kn/_lib/match/index.ts
+++ b/pkgs/core/src/locale/kn/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(ಕ್ರಿಸ್ತ ಪೂರ್ವ|ಕ್ರಿಸ್ತ ಶಕ|ಪ್ರಸಕ್ತ ಶಕ)/i,
 };
 const parseEraPatterns = {
-  any: [/^ಪೂ/i, /^(ಶ|ಪ್ರ)/i] as const,
+  any: [/ಪೂ/i, /ಶ/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ka/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-georgian-era-parse",
    title: "parse read the Georgian current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `ჩვ.წ 2023`, the Georgian abbreviation for the current era.",
    example:
      "The abbreviated form `ჩვ.წ-მდე` was cut short at `ჩვ.წ`, and the parse patterns knew only the full phrases, so the abbreviation claimed no era and the year became its BC counterpart.",
    cause: "The fix matches the whole abbreviation and maps the letters as well as the phrases.",
    action: "checkGeorgianEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkGeorgianEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkGeorgianEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ka } = await import("./package/pkgs/core/src/locale/ka/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: ka });
const back = parse(text, "G y", reference, { locale: ka });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ka/_lib/match/index.ts b/pkgs/core/src/locale/ka/_lib/match/index.ts
--- a/pkgs/core/src/locale/ka/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ka/_lib/match/index.ts
@@ -7,15 +7,12 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^(ჩვ?\\.წ)/i,
-  abbreviated: /^(ჩვ?\\.წ)/i,
+  narrow: /^(ჩვ?\\.წ-მდე|ჩვ?\\.წ)/i,
+  abbreviated: /^(ჩვ?\\.წ-მდე|ჩვ?\\.წ)/i,
   wide: /^(ჩვენს წელთაღრიცხვამდე|ქრისტეშობამდე|ჩვენი წელთაღრიცხვით|ქრისტეშობიდან)/i,
 };
 const parseEraPatterns = {
-  any: [
-    /^(ჩვენს წელთაღრიცხვამდე|ქრისტეშობამდე)/i,
-    /^(ჩვენი წელთაღრიცხვით|ქრისტეშობიდან)/i,
-  ] as const,
+  any: [/მდე|^ჩვენს|^ქრისტეშობამდე/i, /^ჩვ|^ქრისტეშობიდან/i] as const,
 };
\x20
 const matchQuarterPatterns = {
@@ -28,15 +25,15 @@
 };
\x20
 const matchMonthPatterns = {
-  any: /^(ია|თე|მა|აპ|მს|ვნ|ვლ|აგ|სე|ოქ|ნო|დე)/i,
+  any: /^(იანვარი|თებერვალი|მარტი|აპრილი|მაისი|ივნისი|ივლისი|აგვისტო|სექტემბერი|ოქტომბერი|ნოემბერი|დეკემბერი|იან|თებ|მარ|აპრ|მაი|ივნ|ივლ|აგვ|სექ|ოქტ|ნოე|დეკ|ია|თე|მა|აპ|მს|ვნ|ვლ|აგ|სე|ოქ|ნო|დე)/i,
 };
 const parseMonthPatterns = {
   any: [
     /^ია/i,
     /^თ/i,
-    /^მარ/i,
+    /^მა(რ|$)/i,
     /^აპ/i,
-    /^მაი/i,
+    /^(მაი|მს)/i,
     /^ი?ვნ/i,
     /^ი?ვლ/i,
     /^აგ/i,
@@ -57,7 +54,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^([ap]\\.?\\s?m\\.?|შუაღ|დილ)/i,
+  any: /^([ap]\\.?\\s?m\\.?|შუაღამით|შუადღისას|დილით|ნაშუადღევს|საღამოს|ღამით)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/pt/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-portuguese-era-parse",
    title: "parse read the Portuguese current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `d.C. 2023`, the Portuguese abbreviation for the current era.",
    example:
      "The era matched, but the parse patterns expected `ac` and `dc` without the dots the abbreviations contain, so no era was claimed and the year became its BC counterpart.",
    cause: "The fix identifies each era by its leading letter.",
    action: "checkPortugueseEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkPortugueseEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkPortugueseEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { pt } = await import("./package/pkgs/core/src/locale/pt/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: pt });
const back = parse(text, "G y", reference, { locale: pt });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/pt/_lib/match/index.ts b/pkgs/core/src/locale/pt/_lib/match/index.ts
--- a/pkgs/core/src/locale/pt/_lib/match/index.ts
+++ b/pkgs/core/src/locale/pt/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(antes de cristo|antes da era comum|depois de cristo|era comum)/i,
 };
 const parseEraPatterns = {
-  any: [/^ac/i, /^dc/i] as const,
+  any: [/^a/i, /^d/i] as const,
   wide: [
     /^(antes de cristo|antes da era comum)/i,
     /^(depois de cristo|era comum)/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ar/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-arabic-era-parse",
    title: "parse read the Arabic current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `ب.م. 2023`, the Arabic abbreviation for the current era.",
    example:
      "The era matched, but the parse patterns expected the words `قبل` and `بعد`, while the abbreviation contains only their first letters `ق` and `ب`. The era was not claimed and the year became its BC counterpart.",
    cause: "The fix matches the letters the abbreviation contains.",
    action: "checkArabicEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkArabicEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkArabicEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ar } = await import("./package/pkgs/core/src/locale/ar/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "G y", { locale: ar });
const back = parse(text, "G y", reference, { locale: ar });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ar/_lib/match/index.ts b/pkgs/core/src/locale/ar/_lib/match/index.ts
--- a/pkgs/core/src/locale/ar/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ar/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /(قبل|بعد) الميلاد/,
 };
 const parseEraPatterns = {
-  any: [/قبل/, /بعد/] as const,
+  any: [/ق/, /ب/] as const,
 };
\x20
 const matchQuarterPatterns = {
@@ -21,6 +21,7 @@
   wide: /الربع (الأول|الثاني|الثالث|الرابع)/,
 };
 const parseQuarterPatterns = {
+  wide: [/الأول/, /الثاني/, /الثالث/, /الرابع/] as const,
   any: [/1/i, /2/i, /3/i, /4/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ta/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-tamil-era-parse",
    title: "parse read the Tamil current era as the earlier one",
    summary:
      "`parse` returned year -2022 for `அன்னோ டோமினி 2023`, the Tamil name of the current era.",
    example:
      "The wide phrase was matched, but the parse patterns only knew the abbreviations `கி.மு.` and `கி.பி.`, so the wide era claimed no year sign and the year became its BC counterpart.",
    cause: "The fix also accepts the wide words.",
    action: "checkTamilEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkTamilEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkTamilEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ta } = await import("./package/pkgs/core/src/locale/ta/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "GGGG y", { locale: ta });
const back = parse(text, "GGGG y", reference, { locale: ta });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ta/_lib/match/index.ts b/pkgs/core/src/locale/ta/_lib/match/index.ts
--- a/pkgs/core/src/locale/ta/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ta/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(கிறிஸ்துவுக்கு\\sமுன்|அன்னோ\\sடோமினி)/i,
 };
 const parseEraPatterns = {
-  any: [/கி\\.?\\s?மு\\.?/, /கி\\.?\\s?பி\\.?/] as const,
+  any: [/மு|முன்/, /பி|அன்னோ/] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/mk/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-macedonian-era-parse",
    title: "parse could not read the Macedonian era",
    summary:
      "`parse` failed on `пред н. е. 2023`, the Macedonian abbreviation for the earlier era.",
    example:
      "The pattern required the letters `пр` to run straight into `н`, while the abbreviated form writes `пред н. е.`. The era never matched and the whole parse failed.",
    cause: "The fix accepts the full `пред` as well as the short forms.",
    action: "checkMacedonianEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: -1,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in the locale, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkMacedonianEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkMacedonianEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === -1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { mk } = await import("./package/pkgs/core/src/locale/mk/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(-1, 5, 15, 12);
const text = format(date, "G y", { locale: mk });
const back = parse(text, "G y", reference, { locale: mk });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/mk/_lib/match/index.ts b/pkgs/core/src/locale/mk/_lib/match/index.ts
--- a/pkgs/core/src/locale/mk/_lib/match/index.ts
+++ b/pkgs/core/src/locale/mk/_lib/match/index.ts
@@ -7,8 +7,8 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^((пр)?н\\.?\\s?е\\.?)/i,
-  abbreviated: /^((пр)?н\\.?\\s?е\\.?)/i,
+  narrow: /^(пр\\.?\\s?н\\.?\\s?е\\.?|н\\.?\\s?е\\.?)/i,
+  abbreviated: /^(пред\\.?\\s?н\\.?\\s?е\\.?|пр\\.?\\s?н\\.?\\s?е\\.?|н\\.?\\s?е\\.?)/i,
   wide: /^(пред нашата ера|нашата ера)/i,
 };
 const parseEraPatterns = {
@@ -66,7 +66,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^(претп|попл|полноќ|утро|пладне|вечер|ноќ)/i,
+  any: /^(претпладне|попладне|полноќ|напладне|наутро|навечер|ноќе)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/km/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-khmer-era-parse",
    title: "parse read the Khmer current era as the earlier one",
    summary: "`parse` returned −2022 for `នៃគ្រិស្តសករាជ 2023`, the Khmer name of the current era.",
    example:
      "The era matched, but the parse patterns expected the letters `ម` or `នៃ` followed by `គ.ស`, while the wide name continues with `គ្រិស្តសករាជ`. No era was claimed and the year became its BC counterpart.",
    cause: "The fix matches the short letters of both eras and the start of the wide names.",
    action: "checkKhmerEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in Khmer, parses the text back and records the year. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkKhmerEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkKhmerEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { km } = await import("./package/pkgs/core/src/locale/km/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "GGGG y", { locale: km });
const back = parse(text, "GGGG y", reference, { locale: km });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/km/_lib/match/index.ts b/pkgs/core/src/locale/km/_lib/match/index.ts
--- a/pkgs/core/src/locale/km/_lib/match/index.ts
+++ b/pkgs/core/src/locale/km/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(មុន|នៃ)គ្រិស្តសករាជ/i,
 };
 const parseEraPatterns = {
-  any: [/^(ម|មុន)គ\\.?ស/i, /^(នៃ)?គ\\.?ស/i] as const,
+  any: [/^(ម|មុន)/i, /^(នៃ|គ)/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/is/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-icelandic-era-parse",
    title: "parse read the Icelandic current era as the earlier one",
    summary:
      "`parse` returned −2022 for `eftir Krist 2023`, the Icelandic name of the current era.",
    example:
      "The wide era matched, but the parse patterns only knew the abbreviations `f.Kr.` and `e.Kr.`, so the wide words claimed no era and the year became its BC counterpart.",
    cause: "The fix also accepts the wide words.",
    action: "checkIcelandicEra()",
    observation: "parsedYear",
    actual: -2022,
    expected: 2023,
    invariant: "keepsYear",
    property:
      "Node formats 2023 with its era in Icelandic, parses the text back and records the year. The model checks it, and `keepsYear` requires 2023.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -2022

State 2: <checkIcelandicEra>
/\ tested = TRUE
/\ parsedYear = -2022`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -2022;

export const checkIcelandicEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === 2023;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { is } = await import("./package/pkgs/core/src/locale/is/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "GGGG y", { locale: is });
const back = parse(text, "GGGG y", reference, { locale: is });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/is/_lib/match/index.ts b/pkgs/core/src/locale/is/_lib/match/index.ts
--- a/pkgs/core/src/locale/is/_lib/match/index.ts
+++ b/pkgs/core/src/locale/is/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(fyrir Krist|eftir Krist)/i,
 };
 const parseEraPatterns = {
-  any: [/^(f\\.Kr\\.)/i, /^(e\\.Kr\\.)/i] as const,
+  any: [/^f|^fyrir/i, /^e|^eftir/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/mn/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-mongolian-era-parse",
    title: "parse could not read the Mongolian earlier era",
    summary: "`parse` failed on `нийтийн тооллын өмнөх 2`, the Mongolian name of the earlier era.",
    example:
      "The wide pattern stopped at `өмнө`, while the locale writes `өмнөх` with its final letter, so the era never matched and the whole parse failed.",
    cause: "The fix matches the full `өмнөх` form.",
    action: "checkMongolianEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: -1,
    invariant: "keepsYear",
    property:
      "Node formats the year 2 BC with its era in Mongolian, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires −1.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkMongolianEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkMongolianEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === -1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { mn } = await import("./package/pkgs/core/src/locale/mn/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(-1, 5, 15, 12);
const text = format(date, "GGGG y", { locale: mn });
const back = parse(text, "GGGG y", reference, { locale: mn });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/mn/_lib/match/index.ts b/pkgs/core/src/locale/mn/_lib/match/index.ts
--- a/pkgs/core/src/locale/mn/_lib/match/index.ts
+++ b/pkgs/core/src/locale/mn/_lib/match/index.ts
@@ -9,7 +9,7 @@
 const matchEraPatterns = {
   narrow: /^(нтө|нт)/i,
   abbreviated: /^(нтө|нт)/i,
-  wide: /^(нийтийн тооллын өмнө|нийтийн тооллын)/i,
+  wide: /^(нийтийн тооллын өмнөх|нийтийн тооллын өмнө|нийтийн тооллын)/i,
 };
 const parseEraPatterns = {
   any: [/^(нтө|нийтийн тооллын өмнө)/i, /^(нт|нийтийн тооллын)/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/bg/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-bulgarian-era-parse",
    title: "parse could not read the Bulgarian earlier era",
    summary: "`parse` failed on `преди н. е. 2`, the Bulgarian abbreviation for the earlier era.",
    example:
      "The pattern required `пр` to run straight into `н`, while the abbreviated form writes `преди н. е.`. The era never matched and the whole parse failed.",
    cause: "The fix accepts the full `преди` as well as the short form.",
    action: "checkBulgarianEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: -1,
    invariant: "keepsYear",
    property:
      "Node formats the year 2 BC with its era in Bulgarian, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires −1.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkBulgarianEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkBulgarianEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === -1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { bg } = await import("./package/pkgs/core/src/locale/bg/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(-1, 5, 15, 12);
const text = format(date, "G y", { locale: bg });
const back = parse(text, "G y", reference, { locale: bg });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/bg/_lib/match/index.ts b/pkgs/core/src/locale/bg/_lib/match/index.ts
--- a/pkgs/core/src/locale/bg/_lib/match/index.ts
+++ b/pkgs/core/src/locale/bg/_lib/match/index.ts
@@ -8,8 +8,8 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^((пр)?н\\.?\\s?е\\.?)/i,
-  abbreviated: /^((пр)?н\\.?\\s?е\\.?)/i,
+  narrow: /^(преди н\\.?\\s?е\\.?|пр\\.?\\s?н\\.?\\s?е\\.?|н\\.?\\s?е\\.?)/i,
+  abbreviated: /^(преди н\\.?\\s?е\\.?|пр\\.?\\s?н\\.?\\s?е\\.?|н\\.?\\s?е\\.?)/i,
   wide: /^(преди новата ера|новата ера|нова ера)/i,
 };
 const parseEraPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/eo/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-esperanto-era-parse",
    title: "parse could not read the Esperanto earlier era",
    summary: "`parse` failed on `antaŭ Komuna Erao 2`, the Esperanto name of the earlier era.",
    example:
      "The pattern spelled the prefix `antaǔ` with a breve on the u, while the locale writes `antaŭ` with a breve on the u as a different letter, so the prefix never matched.",
    cause: "The fix spells the prefix the way the locale writes it.",
    action: "checkEsperantoEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: -1,
    invariant: "keepsYear",
    property:
      "Node formats the year 2 BC with its era in Esperanto, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires −1.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkEsperantoEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkEsperantoEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === -1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { eo } = await import("./package/pkgs/core/src/locale/eo/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(-1, 5, 15, 12);
const text = format(date, "GGGG y", { locale: eo });
const back = parse(text, "GGGG y", reference, { locale: eo });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/eo/_lib/match/index.ts b/pkgs/core/src/locale/eo/_lib/match/index.ts
--- a/pkgs/core/src/locale/eo/_lib/match/index.ts
+++ b/pkgs/core/src/locale/eo/_lib/match/index.ts
@@ -9,7 +9,7 @@
 const matchEraPatterns = {
   narrow: /^([ap]k)/i,
   abbreviated: /^([ap]\\.?\\s?k\\.?\\s?e\\.?)/i,
-  wide: /^((antaǔ |post )?komuna erao)/i,
+  wide: /^((antaŭ |post )?komuna erao)/i,
 };
 const parseEraPatterns = {
   any: [/^a/i, /^[kp]/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/cy/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-welsh-era-parse",
    title: "parse could not read the Welsh earlier era",
    summary: "`parse` failed on `Cyn Crist 2`, the Welsh name of the earlier era.",
    example:
      "The wide pattern spelled the name `cyn christ` with an h, while the locale writes `Cyn Crist`. The era never matched.",
    cause: "The fix spells the name the way the locale writes it.",
    action: "checkWelshEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: -1,
    invariant: "keepsYear",
    property:
      "Node formats the year 2 BC with its era in Welsh, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires −1.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkWelshEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkWelshEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === -1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { cy } = await import("./package/pkgs/core/src/locale/cy/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(-1, 5, 15, 12);
const text = format(date, "GGGG y", { locale: cy });
const back = parse(text, "GGGG y", reference, { locale: cy });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/cy/_lib/match/index.ts b/pkgs/core/src/locale/cy/_lib/match/index.ts
--- a/pkgs/core/src/locale/cy/_lib/match/index.ts
+++ b/pkgs/core/src/locale/cy/_lib/match/index.ts
@@ -9,7 +9,7 @@
 const matchEraPatterns = {
   narrow: /^(c|o)/i,
   abbreviated: /^(c\\.?\\s?c\\.?|o\\.?\\s?c\\.?)/i,
-  wide: /^(cyn christ|ar ôl crist|ar ol crist)/i,
+  wide: /^(cyn crist|ar ôl crist|ar ol crist)/i,
 };
 const parseEraPatterns = {
   wide: [/^c/i, /^(ar ôl crist|ar ol crist)/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/th/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-thai-era-parse",
    title: "parse could not read the Thai earlier era",
    summary: "`parse` failed on `ปีก่อนคริสตกาล 2`, the Thai name of the earlier era.",
    example:
      "The wide pattern listed `ก่อนคริสตกาล` without the leading `ปี`, and the parse patterns were the ASCII letters `b` and `a`. No wide era matched.",
    cause: "The fix includes the leading `ปี` and parses the Thai words and letters.",
    action: "checkThaiEra()",
    observation: "parsedYear",
    actual: -9999,
    expected: -1,
    invariant: "keepsYear",
    property:
      "Node formats the year 2 BC with its era in Thai, parses the text back and records the year, or minus 9999 when the parse fails. The model checks it, and `keepsYear` requires −1.",
    trace: String.raw`/\ tested = FALSE
/\ parsedYear = -9999

State 2: <checkThaiEra>
/\ tested = TRUE
/\ parsedYear = -9999`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedYear = -9999;

export const checkThaiEra = () => {
  tested = true;
  parsedYear = outputs.value;
};

export const keepsYear = () => !tested || parsedYear === -1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { th } = await import("./package/pkgs/core/src/locale/th/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(-1, 5, 15, 12);
const text = format(date, "GGGG y", { locale: th });
const back = parse(text, "GGGG y", reference, { locale: th });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -9999 : back.getUTCFullYear(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/th/_lib/match/index.ts b/pkgs/core/src/locale/th/_lib/match/index.ts
--- a/pkgs/core/src/locale/th/_lib/match/index.ts
+++ b/pkgs/core/src/locale/th/_lib/match/index.ts
@@ -10,10 +10,10 @@
   narrow: /^([bB]|[aA]|คศ)/i,
   abbreviated:
     /^([bB]\\.?\\s?[cC]\\.?|b\\.?\\s?c\\.?\\s?e\\.?|a\\.?\\s?d\\.?|c\\.?\\s?e\\.?|ค\\.?ศ\\.?)/i,
-  wide: /^(ก่อนคริสตกาล|คริสต์ศักราช|คริสตกาล)/i,
+  wide: /^(ปีก่อนคริสตกาล|คริสต์ศักราช|ก่อนคริสตกาล|คริสตกาล)/i,
 };
 const parseEraPatterns = {
-  any: [/^[bB]/i, /^(^[aA]|ค\\.?ศ\\.?|คริสตกาล|คริสต์ศักราช|)/i] as const,
+  any: [/^(ปีก่อน|[bB])/i, /^(คริสต์|[aA]|ค)/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gu/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-gujarati-ampm-parse",
    title: "parse could not read the Gujarati AM marker",
    summary: "`parse` failed on `12:30 AM`, the Gujarati formatter's morning marker.",
    example:
      "The match pattern allowed only the bare letters `a` and `p`, so `AM` was cut after `A` and the remaining `M` broke the parse. Every morning and afternoon time failed.",
    cause: "The fix matches the whole `AM` and `PM` markers.",
    action: "checkGujaratiAmPm()",
    observation: "parsedHour",
    actual: -1,
    expected: 0,
    invariant: "keepsHour",
    property:
      "Node formats 00:30 with its Gujarati marker, parses the text back and records the hour, or minus one when the parse fails. The model checks it, and `keepsHour` requires 0.",
    trace: String.raw`/\ tested = FALSE
/\ parsedHour = -1

State 2: <checkGujaratiAmPm>
/\ tested = TRUE
/\ parsedHour = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedHour = -1;

export const checkGujaratiAmPm = () => {
  tested = true;
  parsedHour = outputs.value;
};

export const keepsHour = () => !tested || parsedHour === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gu } = await import("./package/pkgs/core/src/locale/gu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(0, 30, 0, 0);
const text = format(date, "h:mm a", { locale: gu });
const back = parse(text, "h:mm a", reference, { locale: gu });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCHours(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gu/_lib/match/index.ts b/pkgs/core/src/locale/gu/_lib/match/index.ts
--- a/pkgs/core/src/locale/gu/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gu/_lib/match/index.ts
@@ -73,8 +73,8 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(a|p|મ\\.?|સ|બ|સાં|રા)/i,
-  any: /^(a|p|મ\\.?|સ|બ|સાં|રા)/i,
+  narrow: /^([ap]\\.?\\s?m\\.?|મ\\.?|સ|બ|સાં|રા)/i,
+  any: /^([ap]\\.?\\s?m\\.?|મ\\.?|સ|બ|સાં|રા)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gd/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-gaelic-ampm-parse",
    title: "parse could not read the Gaelic AM marker",
    summary: "`parse` failed on `12:30 M.`, the Gaelic formatter's morning marker.",
    example:
      "The match pattern knew only the `a`/`p` markers and the long phrases, while the locale writes the bare `M.` and `F.`. Neither marker matched.",
    cause: "The fix accepts the two letter markers.",
    action: "checkGaelicAmPm()",
    observation: "parsedHour",
    actual: -1,
    expected: 0,
    invariant: "keepsHour",
    property:
      "Node formats 00:30 with its Gaelic marker, parses the text back and records the hour, or minus one when the parse fails. The model checks it, and `keepsHour` requires 0.",
    trace: String.raw`/\ tested = FALSE
/\ parsedHour = -1

State 2: <checkGaelicAmPm>
/\ tested = TRUE
/\ parsedHour = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedHour = -1;

export const checkGaelicAmPm = () => {
  tested = true;
  parsedHour = outputs.value;
};

export const keepsHour = () => !tested || parsedHour === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gd } = await import("./package/pkgs/core/src/locale/gd/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(0, 30, 0, 0);
const text = format(date, "h:mm a", { locale: gd });
const back = parse(text, "h:mm a", reference, { locale: gd });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCHours(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gd/_lib/match/index.ts b/pkgs/core/src/locale/gd/_lib/match/index.ts
--- a/pkgs/core/src/locale/gd/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gd/_lib/match/index.ts
@@ -73,7 +73,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow: /^(a|p|mi|n|(san|aig) (madainn|feasgar|feasgar|oidhche))/i,
-  any: /^([ap]\\.?\\s?m\\.?|meadhan oidhche|meadhan là|(san|aig) (madainn|feasgar|feasgar|oidhche))/i,
+  any: /^([ap]\\.?\\s?m\\.?|meadhan oidhche|meadhan là|(san|aig) (madainn|feasgar|feasgar|oidhche)|m\\.?|f\\.?)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ckb/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-sorani-ampm-parse",
    title: "parse read the Sorani morning marker as the afternoon",
    summary: "`parse` returned noon for `12:30 پ-ن`, the Sorani morning marker.",
    example:
      "The parse patterns for the morning and afternoon markers were swapped, so every morning time became an afternoon time and the reverse.",
    cause: "The fix maps `پ` to the morning and `د` to the afternoon.",
    action: "checkSoraniAmPm()",
    observation: "parsedHour",
    actual: 12,
    expected: 0,
    invariant: "keepsHour",
    property:
      "Node formats 00:30 with its Sorani marker, parses the text back and records the hour. The model checks it, and `keepsHour` requires 0.",
    trace: String.raw`/\ tested = FALSE
/\ parsedHour = 12

State 2: <checkSoraniAmPm>
/\ tested = TRUE
/\ parsedHour = 12`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedHour = 12;

export const checkSoraniAmPm = () => {
  tested = true;
  parsedHour = outputs.value;
};

export const keepsHour = () => !tested || parsedHour === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ckb } = await import("./package/pkgs/core/src/locale/ckb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(0, 30, 0, 0);
const text = format(date, "h:mm a", { locale: ckb });
const back = parse(text, "h:mm a", reference, { locale: ckb });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCHours(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ckb/_lib/match/index.ts b/pkgs/core/src/locale/ckb/_lib/match/index.ts
--- a/pkgs/core/src/locale/ckb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ckb/_lib/match/index.ts
@@ -86,8 +86,8 @@
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^د/i,
-    pm: /^پ/i,
+    am: /^پ/i,
+    pm: /^د/i,
     midnight: /^ن-ش/i,
     noon: /^ن/i,
     morning: /بەیانی/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sr/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-serbian-ampm-parse",
    title: "parse read the Serbian afternoon marker as the morning",
    summary: "`parse` returned midnight for `12:30 ПМ`, the Serbian afternoon marker.",
    example:
      "The match pattern listed the Cyrillic `ам` and `пм` but not the Latin `AM` and `PM`, and the parse patterns were the Latin letters `a` and `p`, which do not fold to the Cyrillic `П`. The afternoon marker was never recognised.",
    cause: "The fix accepts both scripts in the matcher and the parse patterns.",
    action: "checkSerbianAmPm()",
    observation: "parsedHour",
    actual: 0,
    expected: 12,
    invariant: "keepsHour",
    property:
      "Node formats 12:30 with its Serbian marker, parses the text back and records the hour. The model checks it, and `keepsHour` requires 12.",
    trace: String.raw`/\ tested = FALSE
/\ parsedHour = 0

State 2: <checkSerbianAmPm>
/\ tested = TRUE
/\ parsedHour = 0`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedHour = 0;

export const checkSerbianAmPm = () => {
  tested = true;
  parsedHour = outputs.value;
};

export const keepsHour = () => !tested || parsedHour === 12;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sr } = await import("./package/pkgs/core/src/locale/sr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(12, 30, 0, 0);
const text = format(date, "h:mm a", { locale: sr });
const back = parse(text, "h:mm a", reference, { locale: sr });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCHours(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/sr/_lib/match/index.ts b/pkgs/core/src/locale/sr/_lib/match/index.ts
--- a/pkgs/core/src/locale/sr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sr/_lib/match/index.ts
@@ -72,12 +72,12 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /^(ам|пм|поноћ|(по)?подне|увече|ноћу|после подне|ујутру)/i,
+  any: /^(ам|пм|am|pm)|поноћ|(по)?подне|увече|ноћу|после подне|ујутру/i,
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^a/i,
-    pm: /^p/i,
+    am: /^([aа])/i,
+    pm: /^([pп])/i,
     midnight: /^поно/i,
     noon: /^под/i,
     morning: /ујутру/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/az/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-azerbaijani-ampm-parse",
    title: "parse read the Azerbaijani afternoon marker as the morning",
    summary: "`parse` returned 03:30 for `3:30 PM`, the Azerbaijani afternoon marker.",
    example:
      "Both the matcher and the parse patterns anchored the markers with `$`, so `PM` followed by nothing but the parse position still failed, and the PM flag was never set.",
    cause: "The fix drops the end anchors.",
    action: "checkAzerbaijaniAmPm()",
    observation: "parsedHour",
    actual: 3,
    expected: 15,
    invariant: "keepsHour",
    property:
      "Node formats 15:30 with its Azerbaijani marker, parses the text back and records the hour. The model checks it, and `keepsHour` requires 15.",
    trace: String.raw`/\ tested = FALSE
/\ parsedHour = 3

State 2: <checkAzerbaijaniAmPm>
/\ tested = TRUE
/\ parsedHour = 3`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedHour = 3;

export const checkAzerbaijaniAmPm = () => {
  tested = true;
  parsedHour = outputs.value;
};

export const keepsHour = () => !tested || parsedHour === 15;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { az } = await import("./package/pkgs/core/src/locale/az/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(15, 30, 0, 0);
const text = format(date, "h:mm a", { locale: az });
const back = parse(text, "h:mm a", reference, { locale: az });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCHours(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/az/_lib/match/index.ts b/pkgs/core/src/locale/az/_lib/match/index.ts
--- a/pkgs/core/src/locale/az/_lib/match/index.ts
+++ b/pkgs/core/src/locale/az/_lib/match/index.ts
@@ -120,13 +120,13 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(a|p|gecəyarı|gün|səhər|gündüz|axşam|gecə)$/i,
-  any: /^(am|pm|a\\.m\\.|p\\.m\\.|AM|PM|gecəyarı|gün|səhər|gündüz|axşam|gecə)$/i,
+  narrow: /^(a|p|gecəyarı|gün|səhər|gündüz|axşam|gecə)/i,
+  any: /^(am|pm|a\\.m\\.|p\\.m\\.|gecəyarı|gün|səhər|gündüz|axşam|gecə)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^a$/i,
-    pm: /^p$/i,
+    am: /^a/i,
+    pm: /^p/i,
     midnight: /^gecəyarı$/i,
     noon: /^gün$/i,
     morning: /səhər$/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ms/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-malay-ampm-parse",
    title: "parse read the Malay afternoon marker as the morning",
    summary: "`parse` returned 03:30 for `03:30 p.m.`, the Malay afternoon marker.",
    example:
      "The afternoon parse pattern expected the letters `pm` run together, while the marker is written `p.m.` with dots, so the PM flag was never set.",
    cause: "The fix identifies the afternoon marker by its first letter.",
    action: "checkMalayAmPm()",
    observation: "parsedHour",
    actual: 3,
    expected: 15,
    invariant: "keepsHour",
    property:
      "Node formats 15:30 with its Malay marker, parses the text back and records the hour. The model checks it, and `keepsHour` requires 15.",
    trace: String.raw`/\ tested = FALSE
/\ parsedHour = 3

State 2: <checkMalayAmPm>
/\ tested = TRUE
/\ parsedHour = 3`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedHour = 3;

export const checkMalayAmPm = () => {
  tested = true;
  parsedHour = outputs.value;
};

export const keepsHour = () => !tested || parsedHour === 15;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ms } = await import("./package/pkgs/core/src/locale/ms/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 5, 15, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 15);
date.setUTCHours(15, 30, 0, 0);
const text = format(date, "hh:mm aaaa", { locale: ms });
const back = parse(text, "hh:mm aaaa", reference, { locale: ms });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCHours(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ms/_lib/match/index.ts b/pkgs/core/src/locale/ms/_lib/match/index.ts
--- a/pkgs/core/src/locale/ms/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ms/_lib/match/index.ts
@@ -78,7 +78,7 @@
 const parseDayPeriodPatterns = {
   any: {
     am: /^a/i,
-    pm: /^pm/i,
+    pm: /^p/i,
     midnight: /^tengah m/i,
     noon: /^tengah h/i,
     morning: /pa/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/da/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-danish-weekday-parse",
    title: "parse could not read the Danish abbreviated weekday",
    summary: "`parse` failed on `søn.`, the Danish abbreviation for Sunday.",
    example:
      "The abbreviated values end with a dot (`søn.`, `man.`), but the abbreviated pattern stopped before it, so the leftover dot broke the parse. The two-letter short values (`sø`, `ma`) did not match the short pattern at all.",
    cause: "The fix matches the dotted abbreviations and the two-letter short forms.",
    action: "checkDanishWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 0,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Danish locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkDanishWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkDanishWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { da } = await import("./package/pkgs/core/src/locale/da/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "EEE", { locale: da });
const back = parse(text, "EEE", reference, { locale: da });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/da/_lib/match/index.ts b/pkgs/core/src/locale/da/_lib/match/index.ts
--- a/pkgs/core/src/locale/da/_lib/match/index.ts
+++ b/pkgs/core/src/locale/da/_lib/match/index.ts
@@ -62,8 +62,8 @@
\x20
 const matchDayPatterns = {
   narrow: /^[smtofl]/i,
-  short: /^(søn.|man.|tir.|ons.|tor.|fre.|lør.)/i,
-  abbreviated: /^(søn|man|tir|ons|tor|fre|lør)/i,
+  short: /^(sø|ma|ti|on|to|fr|lø)/i,
+  abbreviated: /^(søn\\.|man\\.|tir\\.|ons\\.|tor\\.|fre\\.|lør\\.)/i,
   wide: /^(søndag|mandag|tirsdag|onsdag|torsdag|fredag|lørdag)/i,
 };
 const parseDayPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/vi/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-vietnamese-weekday-parse",
    title: "parse could not read the Vietnamese abbreviated weekday",
    summary: "`parse` failed on `Thứ 2`, the Vietnamese abbreviation for Monday.",
    example:
      "The abbreviated pattern spelled the prefix `Th` and skipped the `ứ` that the locale writes, so no abbreviated weekday matched.",
    cause: "The fix matches the full `Thứ` prefix.",
    action: "checkVietnameseWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 1,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Vietnamese locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkVietnameseWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkVietnameseWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { vi } = await import("./package/pkgs/core/src/locale/vi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 2, 12);
const text = format(date, "EEE", { locale: vi });
const back = parse(text, "EEE", reference, { locale: vi });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/vi/_lib/match/index.ts b/pkgs/core/src/locale/vi/_lib/match/index.ts
--- a/pkgs/core/src/locale/vi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/vi/_lib/match/index.ts
@@ -80,8 +80,8 @@
\x20
 const matchDayPatterns = {
   narrow: /^(CN|T2|T3|T4|T5|T6|T7)/i,
-  short: /^(CN|Th ?2|Th ?3|Th ?4|Th ?5|Th ?6|Th ?7)/i,
-  abbreviated: /^(CN|Th ?2|Th ?3|Th ?4|Th ?5|Th ?6|Th ?7)/i,
+  short: /^(CN|Th(ứ)? ?[2-7])/i,
+  abbreviated: /^(CN|Thứ ?[2-7])/i,
   wide: /^(Chủ ?Nhật|Chúa ?Nhật|thứ ?Hai|thứ ?Ba|thứ ?Tư|thứ ?Năm|thứ ?Sáu|thứ ?Bảy)/i,
 };
 const parseDayPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ug/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-uyghur-weekday-parse",
    title: "parse could not read the Uyghur abbreviated weekday",
    summary: "`parse` failed on `يەكشەنبە`, the Uyghur abbreviation for Sunday.",
    example:
      "The abbreviated values are the full weekday names, while the abbreviated pattern only accepted their first two letters. Every abbreviated weekday was cut short and failed.",
    cause: "The fix matches the full names at that width.",
    action: "checkUyghurWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 0,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Uyghur locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkUyghurWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkUyghurWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ug } = await import("./package/pkgs/core/src/locale/ug/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "EEE", { locale: ug });
const back = parse(text, "EEE", reference, { locale: ug });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ug/_lib/match/index.ts b/pkgs/core/src/locale/ug/_lib/match/index.ts
--- a/pkgs/core/src/locale/ug/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ug/_lib/match/index.ts
@@ -64,7 +64,7 @@
 const matchDayPatterns = {
   narrow: /^[دسچپجشي]/i,
   short: /^(يە|دۈ|سە|چا|پە|جۈ|شە)/i,
-  abbreviated: /^(يە|دۈ|سە|چا|پە|جۈ|شە)/i,
+  abbreviated: /^(يەكشەنبە|دۈشەنبە|سەيشەنبە|چارشەنبە|پەيشەنبە|جۈمە|شەنبە)/i,
   wide: /^(يەكشەنبە|دۈشەنبە|سەيشەنبە|چارشەنبە|پەيشەنبە|جۈمە|شەنبە)/i,
 };
 const parseDayPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/it/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-italian-weekday-parse",
    title: "parse could not read the Italian short weekday",
    summary: "`parse` failed on `dom`, the Italian short form of Sunday.",
    example:
      "The short values are the three-letter `dom`, `lun` and so on, while the short pattern accepted only two letters, so `dom` was cut to `do` and the leftover `m` broke the parse.",
    cause: "The fix matches the three-letter forms.",
    action: "checkItalianWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 0,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Italian locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkItalianWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkItalianWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { it } = await import("./package/pkgs/core/src/locale/it/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "cccccc", { locale: it });
const back = parse(text, "cccccc", reference, { locale: it });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/it/_lib/match/index.ts b/pkgs/core/src/locale/it/_lib/match/index.ts
--- a/pkgs/core/src/locale/it/_lib/match/index.ts
+++ b/pkgs/core/src/locale/it/_lib/match/index.ts
@@ -62,7 +62,7 @@
\x20
 const matchDayPatterns = {
   narrow: /^[dlmgvs]/i,
-  short: /^(do|lu|ma|me|gi|ve|sa)/i,
+  short: /^(dom|lun|mar|mer|gio|ven|sab)/i,
   abbreviated: /^(dom|lun|mar|mer|gio|ven|sab)/i,
   wide: /^(domenica|luned[i|ì]|marted[i|ì]|mercoled[i|ì]|gioved[i|ì]|venerd[i|ì]|sabato)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ro/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-romanian-weekday-width-parse",
    title: "parse could not read the Romanian abbreviated Thursday",
    summary: "`parse` failed on `joi`, the Romanian abbreviation for Thursday.",
    example:
      "The abbreviated pattern stopped after `jo`, but the abbreviated value is the full `joi`, so the leftover `i` broke the parse. The short values (`du`, `lu`) did not match the short pattern either, which knew only single letters.",
    cause: "The fix keeps the full abbreviations and accepts the two-letter short forms.",
    action: "checkRomanianWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 4,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Romanian locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkRomanianWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkRomanianWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ro } = await import("./package/pkgs/core/src/locale/ro/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "EEE", { locale: ro });
const back = parse(text, "EEE", reference, { locale: ro });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ro/_lib/match/index.ts b/pkgs/core/src/locale/ro/_lib/match/index.ts
--- a/pkgs/core/src/locale/ro/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ro/_lib/match/index.ts
@@ -67,8 +67,8 @@
\x20
 const matchDayPatterns = {
   narrow: /^[dlmjvs]/i,
-  short: /^(d|l|ma|mi|j|v|s)/i,
-  abbreviated: /^(dum|lun|mar|mie|jo|vi|sâ)/i,
+  short: /^(du|lu|ma|mi|jo|vi|sâ)/i,
+  abbreviated: /^(dum|lun|mar|mie|joi|vin|sâm)/i,
   wide: /^(duminica|luni|marţi|miercuri|joi|vineri|sâmbătă)/i,
 };
 const parseDayPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ca/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-catalan-weekday-parse",
    title: "parse could not read the Catalan short weekday",
    summary: "`parse` failed on `dg.`, the Catalan short form of Sunday.",
    example:
      "The short formatter writes `dg.` and the matcher accepted it, but the parse table had no short entries and fell back to the wide names, so no short weekday claimed a day. The wide Saturday was also spelled `disssabte` with three s.",
    cause: "The fix adds the short parse entries and corrects the Saturday spelling.",
    action: "checkCatalanWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 0,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Catalan locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkCatalanWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkCatalanWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ca } = await import("./package/pkgs/core/src/locale/ca/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "cccccc", { locale: ca });
const back = parse(text, "cccccc", reference, { locale: ca });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ca/_lib/match/index.ts b/pkgs/core/src/locale/ca/_lib/match/index.ts
--- a/pkgs/core/src/locale/ca/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ca/_lib/match/index.ts
@@ -84,6 +84,15 @@
   wide: /^(diumenge|dilluns|dimarts|dimecres|dijous|divendres|dissabte)/i,
 };
 const parseDayPatterns = {
+  short: [
+    /^dg./i,
+    /^dl./i,
+    /^dt./i,
+    /^dm./i,
+    /^dj./i,
+    /^dv./i,
+    /^ds./i,
+  ] as const,
   narrow: [
     /^dg./i,
     /^dl./i,
@@ -109,7 +118,7 @@
     /^dimecres/i,
     /^dijous/i,
     /^divendres/i,
-    /^disssabte/i,
+    /^dissabte/i,
   ] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hi/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-hindi-weekday-parse",
    title: "parse could not read the Hindi short weekday",
    summary: "`parse` failed on `बु`, the Hindi short form of Wednesday.",
    example:
      "The short values are one or two letters (`र`, `सो`, `मं`, `बु`, `गु`, `शु`, `श`), while the matcher and the parse table listed the full words (`रवि`, `सोम`, …). No short weekday matched.",
    cause: "The fix matches and parses the short forms, keeping `शु` ahead of `श`.",
    action: "checkHindiWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 3,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Hindi locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkHindiWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkHindiWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 3;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hi } = await import("./package/pkgs/core/src/locale/hi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 4, 12);
const text = format(date, "cccccc", { locale: hi });
const back = parse(text, "cccccc", reference, { locale: hi });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/hi/_lib/match/index.ts b/pkgs/core/src/locale/hi/_lib/match/index.ts
--- a/pkgs/core/src/locale/hi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hi/_lib/match/index.ts
@@ -65,22 +65,22 @@
\x20
 const matchDayPatterns = {
   // eslint-disable-next-line no-misleading-character-class
-  narrow: /^[रविसोममंगलबुधगुरुशुक्रशनि]/i,
-  short: /^(रवि|सोम|मंगल|बुध|गुरु|शुक्र|शनि)/i,
+  narrow: /^(र|सो|मं|बु|गु|शु|श)/i,
+  short: /^(र|सो|मं|बु|गु|शु|श)/i,
   abbreviated: /^(रवि|सोम|मंगल|बुध|गुरु|शुक्र|शनि)/i,
   wide: /^(रविवार|सोमवार|मंगलवार|बुधवार|गुरुवार|शुक्रवार|शनिवार)/i,
 };
 const parseDayPatterns = {
   narrow: [
-    /^रवि/i,
-    /^सोम/i,
-    /^मंगल/i,
-    /^बुध/i,
-    /^गुरु/i,
-    /^शुक्र/i,
-    /^शनि/i,
+    /^र/i,
+    /^सो/i,
+    /^मं/i,
+    /^बु/i,
+    /^गु/i,
+    /^शु/i,
+    /^श/i,
   ] as const,
-  any: [/^रवि/i, /^सोम/i, /^मंगल/i, /^बुध/i, /^गुरु/i, /^शुक्र/i, /^शनि/i] as const,
+  any: [/^र/i, /^सो/i, /^मं/i, /^बु/i, /^गु/i, /^शु/i, /^श/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/et/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-estonian-weekday-parse",
    title: "parse could not read the Estonian abbreviated weekday",
    summary: "`parse` failed on `pühap.`, the Estonian abbreviation for Sunday.",
    example:
      "The abbreviated pattern allowed only `püh` of `pühap.`, so the rest of the word broke the parse. Every abbreviated weekday failed.",
    cause: "The fix lists the full abbreviations.",
    action: "checkEstonianWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 0,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Estonian locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkEstonianWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkEstonianWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { et } = await import("./package/pkgs/core/src/locale/et/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "EEE", { locale: et });
const back = parse(text, "EEE", reference, { locale: et });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/et/_lib/match/index.ts b/pkgs/core/src/locale/et/_lib/match/index.ts
--- a/pkgs/core/src/locale/et/_lib/match/index.ts
+++ b/pkgs/core/src/locale/et/_lib/match/index.ts
@@ -63,7 +63,7 @@
 const matchDayPatterns = {
   narrow: /^[petknrl]/i,
   short: /^[petknrl]/i,
-  abbreviated: /^(püh?|esm?|tei?|kolm?|nel?|ree?|laup?)\\.?/i,
+  abbreviated: /^(pühap\\.|esmasp\\.|teisip\\.|kolmap\\.|neljap\\.|reede\\.|laup\\.)/i,
   wide: /^(pühapäev|esmaspäev|teisipäev|kolmapäev|neljapäev|reede|laupäev)/i,
 };
 const parseDayPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/km/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-khmer-weekday-width-parse",
    title: "parse could not read the Khmer abbreviated Saturday",
    summary: "`parse` failed on `ស`, the Khmer abbreviation for Saturday.",
    example:
      "The parse table expected `សៅ` for Saturday, while the abbreviated formatter writes the single letter `ស`. The match pattern for Thursday also tried `ព` before `ព្រ`, so that abbreviation was cut short.",
    cause: "The fix matches the longer abbreviation first and accepts the single-letter Saturday.",
    action: "checkKhmerWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 6,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Khmer locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkKhmerWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkKhmerWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 6;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { km } = await import("./package/pkgs/core/src/locale/km/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 7, 12);
const text = format(date, "EEE", { locale: km });
const back = parse(text, "EEE", reference, { locale: km });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/km/_lib/match/index.ts b/pkgs/core/src/locale/km/_lib/match/index.ts
--- a/pkgs/core/src/locale/km/_lib/match/index.ts
+++ b/pkgs/core/src/locale/km/_lib/match/index.ts
@@ -62,13 +62,13 @@
\x20
 const matchDayPatterns = {
   narrow: /^(អា|ច|អ|ព|ព្រ|សុ|ស)/i,
-  short: /^(អា|ច|អ|ព|ព្រ|សុ|ស)/i,
-  abbreviated: /^(អា|ច|អ|ព|ព្រ|សុ|ស)/i,
+  short: /^(ព្រ|សុ|អា|ច|អ|ព|ស)/i,
+  abbreviated: /^(ព្រ|សុ|អា|ច|អ|ព|ស)/i,
   wide: /^(អាទិត្យ|ចន្ទ|អង្គារ|ពុធ|ព្រហស្បតិ៍|សុក្រ|សៅរ៍)/i,
 };
 const parseDayPatterns = {
   narrow: [/^អា/i, /^ច/i, /^អ/i, /^ព/i, /^ព្រ/i, /^សុ/i, /^ស/i] as const,
-  any: [/^អា/i, /^ច/i, /^អ/i, /^ព/i, /^ព្រ/i, /^សុ/i, /^សៅ/i] as const,
+  any: [/^អា/i, /^ច/i, /^អ/i, /^ព(?!្)/i, /^ព្រ/i, /^សុ/i, /^ស/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/fy/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-frisian-weekday-parse",
    title: "parse read the Frisian Saturday as Sunday",
    summary: "`parse` returned Sunday for `sneon`, the Frisian name of Saturday.",
    example:
      "Sunday and Saturday both begin `sn`, and the parse table matched `sn` for Sunday first. Every Saturday took Sunday's day, and the two-letter short `so` was not matched at all.",
    cause: "The fix tells `snein`/`si` from `sneon`/`so`.",
    action: "checkFrisianWeekday()",
    observation: "parsedDay",
    actual: 0,
    expected: 6,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Frisian locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = 0

State 2: <checkFrisianWeekday>
/\ tested = TRUE
/\ parsedDay = 0`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = 0;

export const checkFrisianWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 6;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { fy } = await import("./package/pkgs/core/src/locale/fy/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 7, 12);
const text = format(date, "EEE", { locale: fy });
const back = parse(text, "EEE", reference, { locale: fy });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/fy/_lib/match/index.ts b/pkgs/core/src/locale/fy/_lib/match/index.ts
--- a/pkgs/core/src/locale/fy/_lib/match/index.ts
+++ b/pkgs/core/src/locale/fy/_lib/match/index.ts
@@ -70,7 +70,7 @@
 };
 const parseDayPatterns = {
   narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^sn/i, /^mo/i, /^ti/i, /^wo/i, /^to/i, /^fr/i, /^sn/i] as const,
+  any: [/^(snein|si)/i, /^mo/i, /^ti/i, /^wo/i, /^to/i, /^fr/i, /^(sneon|so)/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/lv/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-latvian-weekday-width-parse",
    title: "parse could not read the Latvian abbreviated weekday",
    summary: "`parse` failed on `otrd.`, the Latvian abbreviation for Tuesday.",
    example:
      "The abbreviated pattern joined Tuesday and Wednesday with a literal `|` instead of an alternation (`otrd.|trešd.`), so neither abbreviation matched. The single-letter Saturday `S` also had no parse entry.",
    cause: "The fix replaces the literal bar with an alternation and accepts `s` for Saturday.",
    action: "checkLatvianWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 2,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Latvian locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkLatvianWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkLatvianWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 2;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { lv } = await import("./package/pkgs/core/src/locale/lv/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 3, 12);
const text = format(date, "EEE", { locale: lv });
const back = parse(text, "EEE", reference, { locale: lv });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/lv/_lib/match/index.ts b/pkgs/core/src/locale/lv/_lib/match/index.ts
--- a/pkgs/core/src/locale/lv/_lib/match/index.ts
+++ b/pkgs/core/src/locale/lv/_lib/match/index.ts
@@ -66,12 +66,12 @@
 const matchDayPatterns = {
   narrow: /^[spotc]/i,
   short: /^(sv|pi|o|t|c|pk|s)/i,
-  abbreviated: /^(svētd\\.|pirmd\\.|otrd.\\|trešd\\.|ceturtd\\.|piektd\\.|sestd\\.)/i,
+  abbreviated: /^(svētd\\.|pirmd\\.|otrd\\.|trešd\\.|ceturtd\\.|piektd\\.|sestd\\.)/i,
   wide: /^(svētdien(a|ā)|pirmdien(a|ā)|otrdien(a|ā)|trešdien(a|ā)|ceturtdien(a|ā)|piektdien(a|ā)|sestdien(a|ā))/i,
 };
 const parseDayPatterns = {
   narrow: [/^s/i, /^p/i, /^o/i, /^t/i, /^c/i, /^p/i, /^s/i] as const,
-  any: [/^sv/i, /^pi/i, /^o/i, /^t/i, /^c/i, /^p/i, /^se/i] as const,
+  any: [/^sv/i, /^pi/i, /^o/i, /^t/i, /^c/i, /^p/i, /^s/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/tr/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-turkish-weekday-parse",
    title: "parse read the Turkish Monday as Sunday",
    summary: "`parse` returned Sunday for `Pzt`, the Turkish abbreviation for Monday.",
    example:
      "Sunday's parse pattern was `pz`, a prefix of both `paz` and `pzt`, so `Pzt` matched Sunday first. Sunday's own `Paz` did not start with `pz` and was not matched at all.",
    cause: "The fix anchors Sunday's `paz`/`pz` and leaves `pzt`/`pt` for Monday.",
    action: "checkTurkishWeekday()",
    observation: "parsedDay",
    actual: 0,
    expected: 1,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Turkish locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = 0

State 2: <checkTurkishWeekday>
/\ tested = TRUE
/\ parsedDay = 0`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = 0;

export const checkTurkishWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { tr } = await import("./package/pkgs/core/src/locale/tr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 2, 12);
const text = format(date, "EEE", { locale: tr });
const back = parse(text, "EEE", reference, { locale: tr });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/tr/_lib/match/index.ts b/pkgs/core/src/locale/tr/_lib/match/index.ts
--- a/pkgs/core/src/locale/tr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/tr/_lib/match/index.ts
@@ -75,7 +75,7 @@
 };
 const parseDayPatterns = {
   narrow: [/^p/i, /^p/i, /^s/i, /^ç/i, /^p/i, /^c/i, /^c/i] as const,
-  any: [/^pz/i, /^pt/i, /^sa/i, /^ça/i, /^pe/i, /^cu/i, /^ct/i] as const,
+  any: [/^(paz|pz)$/i, /^(pzt|pt)/i, /^sa/i, /^ça/i, /^pe/i, /^cu/i, /^ct/i] as const,
   wide: [
     /^pazar(?!tesi)/i,
     /^pazartesi/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sk/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-slovak-weekday-parse",
    title: "parse could not read the Slovak wide Saturday",
    summary: "`parse` failed on `sobota`, the Slovak name of Saturday.",
    example:
      "The wide pattern ended with a stray bracket (`sobota])`), so it required a `]` after the word. Saturday never matched, while the other days did.",
    cause: "The fix drops the stray bracket.",
    action: "checkSlovakWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 6,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Slovak locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkSlovakWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkSlovakWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 6;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sk } = await import("./package/pkgs/core/src/locale/sk/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 7, 12);
const text = format(date, "cccc", { locale: sk });
const back = parse(text, "cccc", reference, { locale: sk });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/sk/_lib/match/index.ts b/pkgs/core/src/locale/sk/_lib/match/index.ts
--- a/pkgs/core/src/locale/sk/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sk/_lib/match/index.ts
@@ -64,7 +64,7 @@
   narrow: /^[npusšp]/i,
   short: /^(ne|po|ut|st|št|pi|so)/i,
   abbreviated: /^(ne|po|ut|st|št|pi|so)/i,
-  wide: /^(nede[ľl]a|pondelok|utorok|streda|[šs]tvrtok|piatok|sobota])/i,
+  wide: /^(nede[ľl]a|pondelok|utorok|streda|[šs]tvrtok|piatok|sobota)/i,
 };
 const parseDayPatterns = {
   narrow: [/^n/i, /^p/i, /^u/i, /^s/i, /^š/i, /^p/i, /^s/i] as const,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/nn/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-nynorsk-weekday-parse",
    title: "parse could not read the Nynorsk short Saturday",
    summary: "`parse` failed on `lau`, the Nynorsk short form of Saturday.",
    example:
      "The short values include `lau`, but the short pattern stopped at `la`, so the leftover `u` broke the parse.",
    cause: "The fix matches the full `lau`.",
    action: "checkNynorskWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 6,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Nynorsk locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkNynorskWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkNynorskWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 6;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { nn } = await import("./package/pkgs/core/src/locale/nn/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 7, 12);
const text = format(date, "cccccc", { locale: nn });
const back = parse(text, "cccccc", reference, { locale: nn });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/nn/_lib/match/index.ts b/pkgs/core/src/locale/nn/_lib/match/index.ts
--- a/pkgs/core/src/locale/nn/_lib/match/index.ts
+++ b/pkgs/core/src/locale/nn/_lib/match/index.ts
@@ -62,7 +62,7 @@
\x20
 const matchDayPatterns = {
   narrow: /^[smtofl]/i,
-  short: /^(su|må|ty|on|to|fr|la)/i,
+  short: /^(su|må|ty|on|to|fr|lau)/i,
   abbreviated: /^(sun|mån|tys|ons|tor|fre|laur)/i,
   wide: /^(sundag|måndag|tysdag|onsdag|torsdag|fredag|laurdag)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/el/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-greek-weekday-parse",
    title: "parse could not read the accented Greek weekday",
    summary: "`parse` failed on `Τρί`, the Greek abbreviation for Tuesday.",
    example:
      "The abbreviated values carry the accent (`Τρί`, `Πέμ`, `Σάβ`), while the pattern spelled them without it (`τρι`, `πεμ`, `σαβ`). Those three days never matched.",
    cause: "The fix matches the accented forms.",
    action: "checkGreekWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 2,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Greek locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkGreekWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkGreekWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 2;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { el } = await import("./package/pkgs/core/src/locale/el/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 3, 12);
const text = format(date, "EEE", { locale: el });
const back = parse(text, "EEE", reference, { locale: el });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/el/_lib/match/index.ts b/pkgs/core/src/locale/el/_lib/match/index.ts
--- a/pkgs/core/src/locale/el/_lib/match/index.ts
+++ b/pkgs/core/src/locale/el/_lib/match/index.ts
@@ -64,7 +64,7 @@
 const matchDayPatterns = {
   narrow: /^[κδτπσ]/i,
   short: /^(κυ|δε|τρ|τε|π[εέ]|π[αά]|σ[αά])/i,
-  abbreviated: /^(κυρ|δευ|τρι|τετ|πεμ|παρ|σαβ)/i,
+  abbreviated: /^(κυρ|δευ|τρί|τετ|πέμ|παρ|σάβ)/i,
   wide: /^(κυριακ(ή|η)|δευτ(έ|ε)ρα|τρ(ί|ι)τη|τετ(ά|α)ρτη|π(έ|ε)μπτη|παρασκευ(ή|η)|σ(ά|α)ββατο)/i,
 };
 const parseDayPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/te/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-telugu-weekday-parse",
    title: "parse could not read the Telugu Tuesday",
    summary: "`parse` failed on `మంగళ`, the Telugu abbreviation for Tuesday.",
    example:
      "The abbreviated value is `మంగళ`, but the pattern stopped at `మం`, so the rest of the word broke the parse.",
    cause: "The fix matches the full `మంగళ`.",
    action: "checkTeluguWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 2,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Telugu locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkTeluguWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkTeluguWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 2;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { te } = await import("./package/pkgs/core/src/locale/te/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 3, 12);
const text = format(date, "EEE", { locale: te });
const back = parse(text, "EEE", reference, { locale: te });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/te/_lib/match/index.ts b/pkgs/core/src/locale/te/_lib/match/index.ts
--- a/pkgs/core/src/locale/te/_lib/match/index.ts
+++ b/pkgs/core/src/locale/te/_lib/match/index.ts
@@ -63,8 +63,8 @@
\x20
 const matchDayPatterns = {
   narrow: /^(ఆ|సో|మ|బు|గు|శు|శ)/i,
-  short: /^(ఆది|సోమ|మం|బుధ|గురు|శుక్ర|శని)/i,
-  abbreviated: /^(ఆది|సోమ|మం|బుధ|గురు|శుక్ర|శని)/i,
+  short: /^(ఆది|సోమ|మంగళ|బుధ|గురు|శుక్ర|శని)/i,
+  abbreviated: /^(ఆది|సోమ|మంగళ|బుధ|గురు|శుక్ర|శని)/i,
   wide: /^(ఆదివారం|సోమవారం|మంగళవారం|బుధవారం|గురువారం|శుక్రవారం|శనివారం)/i,
 };
 const parseDayPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/kk/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-kazakh-weekday-parse",
    title: "parse could not read the Kazakh Tuesday",
    summary: "`parse` failed on `сейсенбі`, the Kazakh name of Tuesday.",
    example:
      "The parse pattern for Tuesday was written `сe[й]` with a Latin `e`, while the name has the Cyrillic `е`. The pattern never matched.",
    cause: "The fix uses the Cyrillic letter.",
    action: "checkKazakhWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 2,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Kazakh locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkKazakhWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkKazakhWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 2;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { kk } = await import("./package/pkgs/core/src/locale/kk/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 3, 12);
const text = format(date, "cccc", { locale: kk });
const back = parse(text, "cccc", reference, { locale: kk });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/kk/_lib/match/index.ts b/pkgs/core/src/locale/kk/_lib/match/index.ts
--- a/pkgs/core/src/locale/kk/_lib/match/index.ts
+++ b/pkgs/core/src/locale/kk/_lib/match/index.ts
@@ -85,7 +85,7 @@
   any: [
     /^ж[ек]/i,
     /^д[үй]/i,
-    /^сe[й]/i,
+    /^се[й]/i,
     /^сә[р]/i,
     /^б[ей]/i,
     /^ж[ұм]/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ckb/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-sorani-weekday-width-parse",
    title: "parse could not read the Central Kurdish Thursday",
    summary: "`parse` failed on `پێنج-شەم`, the Kurdish abbreviation for Thursday.",
    example:
      "The abbreviated pattern spelled Thursday with `خ` (`پێنخ-شەم`) while the locale writes `ج`, and the Friday short form `هەی` was missing from the short pattern.",
    cause: "The fix corrects the letter and adds the short form.",
    action: "checkSoraniWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 4,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Central Kurdish locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkSoraniWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkSoraniWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ckb } = await import("./package/pkgs/core/src/locale/ckb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "EEE", { locale: ckb });
const back = parse(text, "EEE", reference, { locale: ckb });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ckb/_lib/match/index.ts b/pkgs/core/src/locale/ckb/_lib/match/index.ts
--- a/pkgs/core/src/locale/ckb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ckb/_lib/match/index.ts
@@ -69,13 +69,13 @@
\x20
 const matchDayPatterns = {
   narrow: /^(ش|ی|د|س|چ|پ|هە)/i,
-  short: /^(یە-شە|دوو-شە|سێ-شە|چو-شە|پێ-شە|هە|شە)/i,
-  abbreviated: /^(یەک-شەم|دوو-شەم|سێ-شەم|چوار-شەم|پێنخ-شەم|هەینی|شەمە)/i,
+  short: /^(یە-شە|دوو-شە|سێ-شە|چو-شە|پێ-شە|هەی|شە)/i,
+  abbreviated: /^(یەک-شەم|دوو-شەم|سێ-شەم|چوار-شەم|پێنج-شەم|هەینی|شەمە)/i,
   wide: /^(یەک شەمە|دوو شەمە|سێ شەمە|چوار شەمە|پێنج شەمە|هەینی|شەمە)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
+  any: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ht/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-haitian-weekday-parse",
    title: "parse could not read the Haitian short Wednesday",
    summary: "`parse` failed on `mè`, the Haitian short form of Wednesday.",
    example:
      "The short value is `mè` with an accent, while the short pattern listed `me` without it. Wednesday never matched.",
    cause: "The fix uses the accented letter.",
    action: "checkHaitianWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 3,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Haitian Creole locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkHaitianWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkHaitianWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 3;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ht } = await import("./package/pkgs/core/src/locale/ht/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 4, 12);
const text = format(date, "cccccc", { locale: ht });
const back = parse(text, "cccccc", reference, { locale: ht });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ht/_lib/match/index.ts b/pkgs/core/src/locale/ht/_lib/match/index.ts
--- a/pkgs/core/src/locale/ht/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ht/_lib/match/index.ts
@@ -62,7 +62,7 @@
\x20
 const matchDayPatterns = {
   narrow: /^[lmjvsd]/i,
-  short: /^(di|le|ma|me|je|va|sa)/i,
+  short: /^(di|le|ma|mè|je|va|sa)/i,
   abbreviated: /^(dim|len|mad|mèk|jed|van|sam)\\.?/i,
   wide: /^(dimanch|lendi|madi|mèkredi|jedi|vandredi|samdi)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gl/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-galician-weekday-parse",
    title: "parse could not read the accented Galician weekday",
    summary: "`parse` failed on `mércores`, the Galician name of Wednesday.",
    example:
      "The wide names carry accents (`mércores`, `sábado`), while the parse patterns expected `me` and `sa` without them. Wednesday and Saturday never matched.",
    cause: "The fix accepts the accented letters.",
    action: "checkGalicianWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 3,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Galician locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkGalicianWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkGalicianWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 3;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gl } = await import("./package/pkgs/core/src/locale/gl/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 4, 12);
const text = format(date, "EEEE", { locale: gl });
const back = parse(text, "EEEE", reference, { locale: gl });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gl/_lib/match/index.ts b/pkgs/core/src/locale/gl/_lib/match/index.ts
--- a/pkgs/core/src/locale/gl/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gl/_lib/match/index.ts
@@ -72,7 +72,7 @@
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^m/i, /^x/i, /^v/i, /^s/i] as const,
-  any: [/^do/i, /^lu/i, /^ma/i, /^me/i, /^xo/i, /^ve/i, /^sa/i] as const,
+  any: [/^do/i, /^lu/i, /^ma/i, /^m[ée]/i, /^xo/i, /^ve/i, /^s[áa]/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/az/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-azerbaijani-weekday-parse",
    title: "parse could not read the Azerbaijani Sunday abbreviation",
    summary: "`parse` failed on `Baz`, the Azerbaijani abbreviation for Sunday.",
    example:
      "The abbreviated values contain `Baz`, but the pattern listed only `Baz.e`, so Sunday's own abbreviation never matched.",
    cause: "The fix adds the bare `Baz`.",
    action: "checkAzerbaijaniWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 0,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Azerbaijani locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkAzerbaijaniWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkAzerbaijaniWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { az } = await import("./package/pkgs/core/src/locale/az/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "EEE", { locale: az });
const back = parse(text, "EEE", reference, { locale: az });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/az/_lib/match/index.ts b/pkgs/core/src/locale/az/_lib/match/index.ts
--- a/pkgs/core/src/locale/az/_lib/match/index.ts
+++ b/pkgs/core/src/locale/az/_lib/match/index.ts
@@ -77,7 +77,7 @@
 const matchDayPatterns = {
   narrow: /^(B\\.|B\\.e|Ç\\.a|Ç\\.|C\\.a|C\\.|Ş\\.)$/i,
   short: /^(B\\.|B\\.e|Ç\\.a|Ç\\.|C\\.a|C\\.|Ş\\.)$/i,
-  abbreviated: /^(Baz\\.e|Çər|Çər\\.a|Cüm|Cüm\\.a|Şə)$/i,
+  abbreviated: /^(Baz\\.e|Baz|Çər\\.a|Çər|Cüm\\.a|Cüm|Şə)$/i,
   wide: /^(Bazar|Bazar ertəsi|Çərşənbə axşamı|Çərşənbə|Cümə axşamı|Cümə|Şənbə)$/i,
 };
 const parseDayPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/es/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-spanish-weekday-parse",
    title: "parse could not read the accented Spanish Saturday",
    summary: "`parse` failed on `sáb`, the Spanish abbreviation for Saturday.",
    example:
      "The abbreviation carries the accent (`sáb`), while the parse pattern expected `sa` without it, so Saturday never matched at any width.",
    cause: "The fix accepts the accented letter.",
    action: "checkSpanishWeekday()",
    observation: "parsedDay",
    actual: -1,
    expected: 6,
    invariant: "keepsDay",
    property:
      "Node formats the day with the Spanish locale, parses the text back and records the day, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same day.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkSpanishWeekday>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkSpanishWeekday = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 6;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { es } = await import("./package/pkgs/core/src/locale/es/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 7, 12);
const text = format(date, "EEE", { locale: es });
const back = parse(text, "EEE", reference, { locale: es });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/es/_lib/match/index.ts b/pkgs/core/src/locale/es/_lib/match/index.ts
--- a/pkgs/core/src/locale/es/_lib/match/index.ts
+++ b/pkgs/core/src/locale/es/_lib/match/index.ts
@@ -72,7 +72,7 @@
 };
 const parseDayPatterns = {
   narrow: [/^d/i, /^l/i, /^m/i, /^m/i, /^j/i, /^v/i, /^s/i] as const,
-  any: [/^do/i, /^lu/i, /^ma/i, /^mi/i, /^ju/i, /^vi/i, /^sa/i] as const,
+  any: [/^do/i, /^lu/i, /^ma/i, /^mi/i, /^ju/i, /^vi/i, /^s[áa]/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/vi/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-vietnamese-ordinal-parse",
    title: "parse could not read the Vietnamese quarter or week ordinals",
    summary:
      "`parse` failed on `II`, the Vietnamese ordinal for the second quarter, and on `thứ 25` for the twenty-fifth week.",
    example:
      "The ordinal matcher accepted only ASCII digits, while the locale writes roman numerals for quarters (`I`–`IV`) and the word `thứ` before week and day-of-year numbers (`thứ 25`, `thứ nhất`). Every non-day ordinal failed to parse.",
    cause:
      "The fix matches the roman numerals and the `thứ` forms and converts each to its number.",
    action: "checkVietnameseOrdinal()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 1,
    invariant: "keepsQuarter",
    property:
      "Node formats the second quarter with its ordinal in the Vietnamese locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the second quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkVietnameseOrdinal>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkVietnameseOrdinal = () => {
  tested = true;
  parsedQuarter = outputs.value;
};

export const keepsQuarter = () => !tested || parsedQuarter === 1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { vi } = await import("./package/pkgs/core/src/locale/vi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "Qo", { locale: vi });
const back = parse(text, "Qo", reference, { locale: vi });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/vi/_lib/match/index.ts b/pkgs/core/src/locale/vi/_lib/match/index.ts
--- a/pkgs/core/src/locale/vi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/vi/_lib/match/index.ts
@@ -3,8 +3,17 @@
 import { buildMatchFn } from "../../../_lib/buildMatchFn/index.ts";
 import { buildMatchPatternFn } from "../../../_lib/buildMatchPatternFn/index.ts";
\x20
-const matchOrdinalNumberPattern = /^(\\d+)/i;
-const parseOrdinalNumberPattern = /\\d+/i;
+const matchOrdinalNumberPattern =
+  /^(IV|III|II|I|thứ nhất|thứ \\d+|đầu tiên|\\d+)/i;
+const parseOrdinalNumberPattern =
+  /^(IV|III|II|I|thứ nhất|thứ \\d+|đầu tiên|\\d+)/i;
+const parseOrdinalValue = (value: string) => {
+  const roman: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4 };
+  if (value in roman) return roman[value];
+  if (value === "thứ nhất" || value === "đầu tiên") return 1;
+  const digits = value.match(/\\d+/);
+  return digits ? parseInt(digits[0], 10) : NaN;
+};
\x20
 const matchEraPatterns = {
   narrow: /^(tcn|scn)/i,
@@ -121,7 +130,7 @@
   ordinalNumber: buildMatchPatternFn({
     matchPattern: matchOrdinalNumberPattern,
     parsePattern: parseOrdinalNumberPattern,
-    valueCallback: (value) => parseInt(value, 10),
+    valueCallback: parseOrdinalValue,
   }),
\x20
   era: buildMatchFn({
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/bg/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-bulgarian-ordinal-parse",
    title: "parse could not read the Bulgarian ordinal suffix",
    summary: "`parse` failed on `2-ро`, the Bulgarian ordinal for the second quarter.",
    example:
      "The ordinal matcher allowed the suffix letters `а` and `и` but not the `о` that ends `-ро` and the other neuter forms (`-во`, `-то`). The suffix was left unread, so the whole parse failed.",
    cause: "The fix allows the neuter ending as well.",
    action: "checkBulgarianOrdinal()",
    observation: "parsedQuarter",
    actual: -1,
    expected: 1,
    invariant: "keepsQuarter",
    property:
      "Node formats the second quarter with its ordinal in the Bulgarian locale, parses the text back and records the quarter, or minus one when the parse fails. The model checks it, and `keepsQuarter` requires the second quarter.",
    trace: String.raw`/\ tested = FALSE
/\ parsedQuarter = -1

State 2: <checkBulgarianOrdinal>
/\ tested = TRUE
/\ parsedQuarter = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedQuarter = -1;

export const checkBulgarianOrdinal = () => {
  tested = true;
  parsedQuarter = outputs.value;
};

export const keepsQuarter = () => !tested || parsedQuarter === 1;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { bg } = await import("./package/pkgs/core/src/locale/bg/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "Qo", { locale: bg });
const back = parse(text, "Qo", reference, { locale: bg });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : Math.floor(back.getUTCMonth() / 3),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/bg/_lib/match/index.ts b/pkgs/core/src/locale/bg/_lib/match/index.ts
--- a/pkgs/core/src/locale/bg/_lib/match/index.ts
+++ b/pkgs/core/src/locale/bg/_lib/match/index.ts
@@ -4,7 +4,7 @@
 import { buildMatchPatternFn } from "../../../_lib/buildMatchPatternFn/index.ts";
\x20
 const matchOrdinalNumberPattern =
-  /^(\\d+)(-?[врмт][аи]|-?т?(ен|на)|-?(ев|ева))?/i;
+  /^(\\d+)(-?[врмт][аио]|-?т?(ен|на)|-?(ев|ева))?/i;
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/vi/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-vietnamese-standalone-month-parse",
    title: "parse could not read the Vietnamese standalone December",
    summary: "`parse` failed on `Tháng Mười Hai`, the Vietnamese standalone name for December.",
    example:
      "The wide month pattern listed the bare `Mười` before the longer `Mười Một` and `Mười Hai`, so December matched only `Tháng Mười` and left ` Hai` unread. November failed the same way.",
    cause: "The fix tries the longer names first.",
    action: "checkVietnameseMonth()",
    observation: "parsedMonth",
    actual: -1,
    expected: 11,
    invariant: "keepsMonth",
    property:
      "Node formats with the standalone form in the Vietnamese locale, parses the text back and records the field, or minus one when the parse fails. The model checks it, and `keepsMonth` requires the same value.",
    trace: String.raw`/\ tested = FALSE
/\ parsedMonth = -1

State 2: <checkVietnameseMonth>
/\ tested = TRUE
/\ parsedMonth = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedMonth = -1;

export const checkVietnameseMonth = () => {
  tested = true;
  parsedMonth = outputs.value;
};

export const keepsMonth = () => !tested || parsedMonth === 11;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { vi } = await import("./package/pkgs/core/src/locale/vi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 11, 15, 12);
const text = format(date, "LLLL", { locale: vi });
const back = parse(text, "LLLL", reference, { locale: vi });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/vi/_lib/match/index.ts b/pkgs/core/src/locale/vi/_lib/match/index.ts
--- a/pkgs/core/src/locale/vi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/vi/_lib/match/index.ts
@@ -31,7 +31,7 @@
   // note the order of 'thg 1' since it is sub-string of 'thg 10', so must be lower priority
   abbreviated: /^thg[ _]?(0?[1-9](?!\\d)|10|11|12)/i,
   // note the order of 'Mười' since it is sub-string of Mười Một, so must be lower priority
-  wide: /^tháng ?(Một|Hai|Ba|Tư|Năm|Sáu|Bảy|Tám|Chín|Mười|Mười ?Một|Mười ?Hai|0?[1-9](?!\\d)|10|11|12)/i,
+  wide: /^tháng ?(Mười ?Một|Mười ?Hai|Một|Hai|Ba|Tư|Năm|Sáu|Bảy|Tám|Chín|Mười|0?[1-9](?!\\d)|10|11|12)/i,
 };
 const parseMonthPatterns = {
   narrow: [
@@ -72,9 +72,9 @@
     /^tháng ?(Bảy|0?7)/i,
     /^tháng ?(Tám|0?8)/i,
     /^tháng ?(Chín|0?9)/i,
-    /^tháng ?(Mười|10)/i,
-    /^tháng ?(Mười ?Một|11)/i,
-    /^tháng ?(Mười ?Hai|12)/i,
+    /^tháng ?(Mười|10)$/i,
+    /^tháng ?(Mười ?Một|11)$/i,
+    /^tháng ?(Mười ?Hai|12)$/i,
   ] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/de/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-german-narrow-weekday-parse",
    title: "parse could not read the German narrow weekday",
    summary: "`parse` failed on `S`, the German narrow form of Sunday.",
    example:
      "The parse table had no narrow patterns and fell back to the abbreviations (`so`, `mo`, `di`, …), none of which match a single letter. Every narrow weekday failed.",
    cause: "The fix adds narrow patterns for the single letters.",
    action: "checkGermanNarrowDay()",
    observation: "parsedDay",
    actual: -1,
    expected: 0,
    invariant: "keepsDay",
    property:
      "Node formats with the standalone form in the German locale, parses the text back and records the field, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same value.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkGermanNarrowDay>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkGermanNarrowDay = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { de } = await import("./package/pkgs/core/src/locale/de/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "ccccc", { locale: de });
const back = parse(text, "ccccc", reference, { locale: de });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/de/_lib/match/index.ts b/pkgs/core/src/locale/de/_lib/match/index.ts
--- a/pkgs/core/src/locale/de/_lib/match/index.ts
+++ b/pkgs/core/src/locale/de/_lib/match/index.ts
@@ -68,6 +68,7 @@
   wide: /^(sonntag|montag|dienstag|mittwoch|donnerstag|freitag|samstag)/i,
 };
 const parseDayPatterns = {
+  narrow: [/^s/i, /^m/i, /^d/i, /^m/i, /^d/i, /^f/i, /^s/i] as const,
   any: [/^so/i, /^mo/i, /^di/i, /^mi/i, /^do/i, /^f/i, /^sa/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sr/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-serbian-narrow-weekday-parse",
    title: "parse read the Serbian narrow Sunday as Saturday",
    summary: "`parse` returned Saturday for `Н`, the Serbian narrow form of Sunday.",
    example:
      "The narrow parse patterns were shifted by one: `н` was last instead of first, so `Н` (Sunday) fell through to the final entry `с` (Saturday), and the other letters were off by one as well.",
    cause: "The fix puts each letter in its own place.",
    action: "checkSerbianNarrowDay()",
    observation: "parsedDay",
    actual: 6,
    expected: 0,
    invariant: "keepsDay",
    property:
      "Node formats with the standalone form in the Serbian locale, parses the text back and records the field, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same value.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = 6

State 2: <checkSerbianNarrowDay>
/\ tested = TRUE
/\ parsedDay = 6`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = 6;

export const checkSerbianNarrowDay = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 0;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sr } = await import("./package/pkgs/core/src/locale/sr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 1, 12);
const text = format(date, "ccccc", { locale: sr });
const back = parse(text, "ccccc", reference, { locale: sr });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/sr/_lib/match/index.ts b/pkgs/core/src/locale/sr/_lib/match/index.ts
--- a/pkgs/core/src/locale/sr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sr/_lib/match/index.ts
@@ -67,7 +67,7 @@
   wide: /^(недеља|понедељак|уторак|среда|четвртак|петак|субота)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^п/i, /^у/i, /^с/i, /^ч/i, /^п/i, /^с/i, /^н/i] as const,
+  narrow: [/^н/i, /^п/i, /^у/i, /^с/i, /^ч/i, /^п/i, /^с/i] as const,
   any: [/^нед/i, /^пон/i, /^уто/i, /^сре/i, /^чет/i, /^пет/i, /^суб/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/cs/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-czech-narrow-weekday-parse",
    title: "parse could not read the Czech narrow weekday",
    summary: "`parse` failed on `čt`, the Czech narrow form of Thursday.",
    example:
      "The narrow values are two letters (`ne`, `po`, `čt`, `pá`, `so`), while the matcher accepted a single letter and the parse table matched only first letters, so `pá` was read as `po` and the two-letter forms were cut short.",
    cause: "The fix matches and parses the two-letter forms, telling `po` from `pá`.",
    action: "checkCzechNarrowDay()",
    observation: "parsedDay",
    actual: -1,
    expected: 4,
    invariant: "keepsDay",
    property:
      "Node formats with the standalone form in the Czech locale, parses the text back and records the field, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same value.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkCzechNarrowDay>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkCzechNarrowDay = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { cs } = await import("./package/pkgs/core/src/locale/cs/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "ccccc", { locale: cs });
const back = parse(text, "ccccc", reference, { locale: cs });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/cs/_lib/match/index.ts b/pkgs/core/src/locale/cs/_lib/match/index.ts
--- a/pkgs/core/src/locale/cs/_lib/match/index.ts
+++ b/pkgs/core/src/locale/cs/_lib/match/index.ts
@@ -63,14 +63,14 @@
 };
\x20
 const matchDayPatterns = {
-  narrow: /^[npuúsčps]/i,
+  narrow: /^(ne|po|[úu]t|st|[čc]t|p[áa]|so)/i,
   short: /^(ne|po|[úu]t|st|[čc]t|p[áa]|so)/i,
   abbreviated: /^(ned|pon|[úu]te|st[rř]|[čc]tv|p[áa]t|sob)/i,
   wide: /^(ned[ěe]le|pond[ěe]l[íi]|[úu]ter[ýy]|st[řr]eda|[čc]tvrtek|p[áa]tek|sobota)/i,
 };
\x20
 const parseDayPatterns = {
-  narrow: [/^n/i, /^p/i, /^[úu]/i, /^s/i, /^[čc]/i, /^p/i, /^s/i] as const,
+  narrow: [/^ne/i, /^po/i, /^[úu]/i, /^st/i, /^[čc]t/i, /^p[áa]/i, /^so/i] as const,
   any: [
     /^ne/i,
     /^po/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ckb/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-sorani-narrow-weekday-parse",
    title: "parse could not read the Central Kurdish narrow weekday",
    summary: "`parse` failed on `پ-ش`, the Kurdish narrow form of Thursday.",
    example:
      "The narrow values are hyphenated pairs (`ی-ش`, `د-ش`, `پ-ش`, …), while the matcher accepted a single letter and left the rest unread.",
    cause: "The fix matches the full narrow forms.",
    action: "checkSoraniNarrowDay()",
    observation: "parsedDay",
    actual: -1,
    expected: 4,
    invariant: "keepsDay",
    property:
      "Node formats with the standalone form in the Central Kurdish locale, parses the text back and records the field, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same value.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkSoraniNarrowDay>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkSoraniNarrowDay = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ckb } = await import("./package/pkgs/core/src/locale/ckb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "ccccc", { locale: ckb });
const back = parse(text, "ccccc", reference, { locale: ckb });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/ckb/_lib/match/index.ts b/pkgs/core/src/locale/ckb/_lib/match/index.ts
--- a/pkgs/core/src/locale/ckb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ckb/_lib/match/index.ts
@@ -68,14 +68,14 @@
 };
\x20
 const matchDayPatterns = {
-  narrow: /^(ش|ی|د|س|چ|پ|هە)/i,
+  narrow: /^(ی-ش|د-ش|س-ش|چ-ش|پ-ش|هە|ش)/i,
   short: /^(یە-شە|دوو-شە|سێ-شە|چو-شە|پێ-شە|هە|شە)/i,
   abbreviated: /^(یەک-شەم|دوو-شەم|سێ-شەم|چوار-شەم|پێنخ-شەم|هەینی|شەمە)/i,
   wide: /^(یەک شەمە|دوو شەمە|سێ شەمە|چوار شەمە|پێنج شەمە|هەینی|شەمە)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^s/i, /^m/i, /^t/i, /^w/i, /^t/i, /^f/i, /^s/i] as const,
-  any: [/^su/i, /^m/i, /^tu/i, /^w/i, /^th/i, /^f/i, /^sa/i] as const,
+  narrow: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
+  any: [/^ی/i, /^د/i, /^س/i, /^چ/i, /^پ/i, /^ه/i, /^ش/i] as const,
 };
\x20
 const matchDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gl/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-galician-narrow-weekday-parse",
    title: "parse could not read the Galician narrow Thursday",
    summary: "`parse` failed on `j`, the Galician narrow form of Thursday.",
    example:
      "The narrow value for `xoves` is `j`, which the matcher's letter class and the parse table did not include.",
    cause: "The fix accepts `j` for that day.",
    action: "checkGalicianNarrowDay()",
    observation: "parsedDay",
    actual: -1,
    expected: 4,
    invariant: "keepsDay",
    property:
      "Node formats with the standalone form in the Galician locale, parses the text back and records the field, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same value.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkGalicianNarrowDay>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkGalicianNarrowDay = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gl } = await import("./package/pkgs/core/src/locale/gl/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "ccccc", { locale: gl });
const back = parse(text, "ccccc", reference, { locale: gl });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/gl/_lib/match/index.ts b/pkgs/core/src/locale/gl/_lib/match/index.ts
--- a/pkgs/core/src/locale/gl/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gl/_lib/match/index.ts
@@ -65,13 +65,13 @@
 };
\x20
 const matchDayPatterns = {
-  narrow: /^[dlmxvs]/i,
+  narrow: /^[dlmjvs]/i,
   short: /^(do|lu|ma|me|xo|ve|sa)/i,
   abbreviated: /^(dom|lun|mar|mer|xov|ven|sab)/i,
   wide: /^(domingo|luns|martes|m[eé]rcores|xoves|venres|s[áa]bado)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^d/i, /^l/i, /^m/i, /^m/i, /^x/i, /^v/i, /^s/i] as const,
+  narrow: [/^d/i, /^l/i, /^m/i, /^m/i, /^[jx]/i, /^v/i, /^s/i] as const,
   any: [/^do/i, /^lu/i, /^ma/i, /^me/i, /^xo/i, /^ve/i, /^sa/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hu/_lib/match/index.ts",
    line: 6,
    project: "date-fns",
    slug: "date-fns-hungarian-narrow-weekday-parse",
    title: "parse could not read the Hungarian narrow Thursday",
    summary: "`parse` failed on `Cs`, the Hungarian narrow form of Thursday.",
    example:
      "The matcher tried the single-letter class before the two-letter `Cs`, so `Cs` was cut to `C` and the `s` left over broke the parse.",
    cause: "The fix tries the two-letter forms first.",
    action: "checkHungarianNarrowDay()",
    observation: "parsedDay",
    actual: -1,
    expected: 4,
    invariant: "keepsDay",
    property:
      "Node formats with the standalone form in the Hungarian locale, parses the text back and records the field, or minus one when the parse fails. The model checks it, and `keepsDay` requires the same value.",
    trace: String.raw`/\ tested = FALSE
/\ parsedDay = -1

State 2: <checkHungarianNarrowDay>
/\ tested = TRUE
/\ parsedDay = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedDay = -1;

export const checkHungarianNarrowDay = () => {
  tested = true;
  parsedDay = outputs.value;
};

export const keepsDay = () => !tested || parsedDay === 4;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hu } = await import("./package/pkgs/core/src/locale/hu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 0, 5, 12);
const text = format(date, "ccccc", { locale: hu });
const back = parse(text, "ccccc", reference, { locale: hu });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCDay(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/hu/_lib/match/index.ts b/pkgs/core/src/locale/hu/_lib/match/index.ts
--- a/pkgs/core/src/locale/hu/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hu/_lib/match/index.ts
@@ -64,7 +64,7 @@
 };
\x20
 const matchDayPatterns = {
-  narrow: /^([vhkpc]|sz|cs|sz)/i,
+  narrow: /^(sz|cs|[vhkp])/i,
   short: /^([vhkp]|sze|cs|szo)/i,
   abbreviated: /^([vhkp]|sze|cs|szo)/i,
   wide: /^(vasárnap|hétfő|kedd|szerda|csütörtök|péntek|szombat)/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/kn/_lib/formatDistance/index.ts",
    line: 24,
    project: "date-fns",
    slug: "date-fns-kannada-weeks",
    title: "formatDuration threw when the duration had weeks",
    summary:
      "`formatDuration({ weeks: 3 }, { locale: kn })` threw, because the Kannada distance table has no week entries.",
    example:
      "`formatDuration` writes each unit by asking the locale's distance table for it, and the Kannada table left out `aboutXWeeks` and `xWeeks` with a TODO. A duration with weeks read `undefined.one` and threw instead of returning text.",
    cause:
      "The fix adds the Kannada week entries and drops the type that allowed them to be missing.",
    action: "checkKannadaWeeks()",
    observation: "rendered",
    actual: false,
    expected: true,
    invariant: "rendersWeeks",
    property:
      "Node formats a three-week duration in Kannada and records whether it returned text instead of throwing. The model checks it, and `rendersWeeks` requires text.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ rendered = FALSE

State 2: <checkKannadaWeeks>
/\ tested = TRUE
/\ rendered = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let rendered = false;

export const checkKannadaWeeks = () => {
  tested = true;
  rendered = outputs.rendered;
};

export const rendersWeeks = () => !tested || rendered;`,
    record: `const { formatDuration } = await import("./package/pkgs/core/src/formatDuration/index.ts");
const { kn } = await import("./package/pkgs/core/src/locale/kn/index.ts");

let rendered = false;
try {
  rendered = formatDuration({ weeks: 3 }, { locale: kn }).length > 0;
} catch {
  rendered = false;
}
console.log(JSON.stringify({ rendered }));`,
    patch: `diff --git a/pkgs/core/src/locale/kn/_lib/formatDistance/index.ts b/pkgs/core/src/locale/kn/_lib/formatDistance/index.ts
--- a/pkgs/core/src/locale/kn/_lib/formatDistance/index.ts
+++ b/pkgs/core/src/locale/kn/_lib/formatDistance/index.ts
@@ -15,13 +15,7 @@
   other: Tense;
 };
\x20
-// note: no implementation for weeks
-type FormatDistanceLocaleNoWeeks = Omit<
-  FormatDistanceLocale<FormatDistanceTokenValue>,
-  "aboutXWeeks" | "xWeeks"
->;
-
-const formatDistanceLocale: FormatDistanceLocaleNoWeeks = {
+const formatDistanceLocale: FormatDistanceLocale<FormatDistanceTokenValue> = {
   lessThanXSeconds: {
     one: {
       default: "1 ಸೆಕೆಂಡ್‌ಗಿಂತ ಕಡಿಮೆ",
@@ -121,11 +115,31 @@
     },
   },
\x20
-  // TODO
-  // aboutXWeeks: {},
+  aboutXWeeks: {
+    one: {
+      default: "ಸುಮಾರು 1 ವಾರ",
+      future: "ಸುಮಾರು 1 ವಾರದಲ್ಲಿ",
+      past: "ಸುಮಾರು 1 ವಾರದ ಹಿಂದೆ",
+    },
+    other: {
+      default: "ಸುಮಾರು {{count}} ವಾರಗಳು",
+      future: "ಸುಮಾರು {{count}} ವಾರಗಳಲ್ಲಿ",
+      past: "ಸುಮಾರು {{count}} ವಾರಗಳ ಹಿಂದೆ",
+    },
+  },
\x20
-  // TODO
-  // xWeeks: {},
+  xWeeks: {
+    one: {
+      default: "1 ವಾರ",
+      future: "1 ವಾರದಲ್ಲಿ",
+      past: "1 ವಾರದ ಹಿಂದೆ",
+    },
+    other: {
+      default: "{{count}} ವಾರಗಳು",
+      future: "{{count}} ವಾರಗಳಲ್ಲಿ",
+      past: "{{count}} ವಾರಗಳ ಹಿಂದೆ",
+    },
+  },
\x20
   aboutXMonths: {
     one: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/az/_lib/match/index.ts",
    line: 18,
    project: "date-fns",
    slug: "date-fns-azerbaijani-anchored-match",
    title: "parse could not read an Azerbaijani month followed by a year",
    summary: "`parse` failed on `İyun 2023`, the Azerbaijani way to write June 2023.",
    example:
      "Every Azerbaijani month and day pattern ended with `$`, so a name matched only when it was the whole remaining text. A month followed by a year, a day followed by a month, or a full localized date could not be parsed at all.",
    cause:
      "The fix drops the end anchors and tries the longer day name `Bazar ertəsi` before `Bazar`.",
    action: "checkAzerbaijaniMonthYear()",
    observation: "parsedMonth",
    actual: -1,
    expected: 5,
    invariant: "keepsMonth",
    property:
      "Node formats June 2023 with the Azerbaijani month pattern, parses the text back and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires June.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ parsedMonth = -1

State 2: <checkAzerbaijaniMonthYear>
/\ tested = TRUE
/\ parsedMonth = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedMonth = -1;

export const checkAzerbaijaniMonthYear = () => {
  tested = true;
  parsedMonth = outputs.value;
};

export const keepsMonth = () => !tested || parsedMonth === 5;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { az } = await import("./package/pkgs/core/src/locale/az/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const text = format(date, "MMMM y", { locale: az });
const back = parse(text, "MMMM y", reference, { locale: az });
console.log(
  JSON.stringify({
    value: Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth(),
  }),
);`,
    patch: `diff --git a/pkgs/core/src/locale/az/_lib/match/index.ts b/pkgs/core/src/locale/az/_lib/match/index.ts
--- a/pkgs/core/src/locale/az/_lib/match/index.ts
+++ b/pkgs/core/src/locale/az/_lib/match/index.ts
@@ -25,9 +25,9 @@
 };
\x20
 const matchMonthPatterns = {
-  narrow: /^[(?-i)yfmaisond]$/i,
-  abbreviated: /^(Yan|Fev|Mar|Apr|May|İyun|İyul|Avq|Sen|Okt|Noy|Dek)$/i,
-  wide: /^(Yanvar|Fevral|Mart|Aprel|May|İyun|İyul|Avgust|Sentyabr|Oktyabr|Noyabr|Dekabr)$/i,
+  narrow: /^[(?-i)yfmaisond]/i,
+  abbreviated: /^(Yan|Fev|Mar|Apr|May|İyun|İyul|Avq|Sen|Okt|Noy|Dek)/i,
+  wide: /^(Yanvar|Fevral|Mart|Aprel|May|İyun|İyul|Avgust|Sentyabr|Oktyabr|Noyabr|Dekabr)/i,
 };
 const parseMonthPatterns = {
   narrow: [
@@ -75,10 +75,10 @@
 };
\x20
 const matchDayPatterns = {
-  narrow: /^(B\\.|B\\.e|Ç\\.a|Ç\\.|C\\.a|C\\.|Ş\\.)$/i,
-  short: /^(B\\.|B\\.e|Ç\\.a|Ç\\.|C\\.a|C\\.|Ş\\.)$/i,
-  abbreviated: /^(Baz\\.e|Çər|Çər\\.a|Cüm|Cüm\\.a|Şə)$/i,
-  wide: /^(Bazar|Bazar ertəsi|Çərşənbə axşamı|Çərşənbə|Cümə axşamı|Cümə|Şənbə)$/i,
+  narrow: /^(B\\.|B\\.e|Ç\\.a|Ç\\.|C\\.a|C\\.|Ş\\.)/i,
+  short: /^(B\\.|B\\.e|Ç\\.a|Ç\\.|C\\.a|C\\.|Ş\\.)/i,
+  abbreviated: /^(Baz\\.e|Çər|Çər\\.a|Cüm|Cüm\\.a|Şə)/i,
+  wide: /^(Bazar ertəsi|Bazar|Çərşənbə axşamı|Çərşənbə|Cümə axşamı|Cümə|Şənbə)/i,
 };
 const parseDayPatterns = {
   narrow: [
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/fi/_lib/formatLong/index.ts",
    line: 5,
    project: "date-fns",
    slug: "date-fns-finnish-full-date-parse",
    title: "parse rejected the Finnish full date that format writes",
    summary:
      "`parse` threw a `RangeError` on `torstaina 15. kesäkuuta 2023`, the text that the Finnish full date format writes.",
    example:
      "The Finnish full date pattern is `eeee d. MMMM y`. The parser refuses a format that contains both the local-day token `e` and the day-of-month token `d`, so the locale's own long date could be written but never read.",
    cause:
      "The fix uses `EEEE`, which prints the identical Finnish text and is allowed beside the day.",
    action: "checkFinnishFullDate()",
    observation: "parsedMonth",
    actual: -1,
    expected: 5,
    invariant: "keepsMonth",
    property:
      "Node formats June 2023 with the locale's own full date pattern, parses the same text with the same pattern and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires June.",
    trace: String.raw`/\ tested = FALSE
/\ parsedMonth = -1

State 2: <checkFinnishFullDate>
/\ tested = TRUE
/\ parsedMonth = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedMonth = -1;

export const checkFinnishFullDate = () => {
  tested = true;
  parsedMonth = outputs.value;
};

export const keepsMonth = () => !tested || parsedMonth === 5;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { fi } = await import("./package/pkgs/core/src/locale/fi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const pattern = fi.formatLong.date({ width: "full" });
const text = format(date, pattern, { locale: fi });
let value = -1;
try {
  const back = parse(text, pattern, reference, { locale: fi });
  value = Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth();
} catch {
  value = -1;
}
console.log(JSON.stringify({ value }));`,
    patch: `diff --git a/pkgs/core/src/locale/fi/_lib/formatLong/index.ts b/pkgs/core/src/locale/fi/_lib/formatLong/index.ts
--- a/pkgs/core/src/locale/fi/_lib/formatLong/index.ts
+++ b/pkgs/core/src/locale/fi/_lib/formatLong/index.ts
@@ -2,7 +2,7 @@
 import { buildFormatLongFn } from "../../../_lib/buildFormatLongFn/index.ts";
\x20
 const dateFormats = {
-  full: "eeee d. MMMM y",
+  full: "EEEE d. MMMM y",
   long: "d. MMMM y",
   medium: "d. MMM y",
   short: "d.M.y",
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/parse/index.ts",
    line: 436,
    project: "date-fns",
    slug: "date-fns-basque-repeated-year-parse",
    title: "parse rejected the Basque full date because it repeats the year",
    summary:
      "`parse` threw a `RangeError` on `osteguna, 2023ko ekainaren 15a 2023ren`, the text that the Basque full date format writes.",
    example:
      "The Basque full pattern names the year twice (`y'ko' … y'ren'`). The parser treats a second token with the same first letter as incompatible even when it is the identical token, so the locale's own long date could be written but never read.",
    cause: "The fix lets the same token appear twice; the repeated year parses to the same value.",
    action: "checkBasqueFullDate()",
    observation: "parsedMonth",
    actual: -1,
    expected: 5,
    invariant: "keepsMonth",
    property:
      "Node formats June 2023 with the locale's own full date pattern, parses the same text with the same pattern and records the month, or minus one when the parse fails. The model checks it, and `keepsMonth` requires June.",
    trace: String.raw`/\ tested = FALSE
/\ parsedMonth = -1

State 2: <checkBasqueFullDate>
/\ tested = TRUE
/\ parsedMonth = -1`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsedMonth = -1;

export const checkBasqueFullDate = () => {
  tested = true;
  parsedMonth = outputs.value;
};

export const keepsMonth = () => !tested || parsedMonth === 5;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { eu } = await import("./package/pkgs/core/src/locale/eu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15, 12);
const pattern = eu.formatLong.date({ width: "full" });
const text = format(date, pattern, { locale: eu });
let value = -1;
try {
  const back = parse(text, pattern, reference, { locale: eu });
  value = Number.isNaN(back.getTime()) ? -1 : back.getUTCMonth();
} catch {
  value = -1;
}
console.log(JSON.stringify({ value }));`,
    patch: `diff --git a/pkgs/core/src/parse/index.ts b/pkgs/core/src/parse/index.ts
--- a/pkgs/core/src/parse/index.ts
+++ b/pkgs/core/src/parse/index.ts
@@ -436,8 +436,9 @@
       if (Array.isArray(incompatibleTokens)) {
         const incompatibleToken = usedTokens.find(
           (usedToken) =>
-            incompatibleTokens.includes(usedToken.token) ||
-            usedToken.token === firstCharacter,
+            usedToken.fullToken !== token &&
+            (incompatibleTokens.includes(usedToken.token) ||
+              usedToken.token === firstCharacter),
         );
         if (incompatibleToken) {
           throw new RangeError(
`,
  },
  {
    name: "semver",
    version: "7.8.6",
    file: "ranges/subset.js",
    line: 211,
    project: "node-semver",
    slug: "semver-subset-wildcard",
    title: "subset said a range with an upper bound was not inside `*`",
    summary: '`subset("<2.0.0", "*")` returned false, though `*` matches every version.',
    example:
      "The wildcard super range matches every version, so any subrange is a subset of it. The code replaced `*` with the synthetic `>=0.0.0` comparator and then applied its one-sided-range rule, which treats a lower bound with no matching upper bound in the subrange as an escape: a subrange with only an upper bound such as `<2.0.0` or `<=1.2.3` was reported as not contained.",
    cause:
      "The fix remembers that the super range was the wildcard and skips the one-sided check for it.",
    action: "checkWildcardSuperset()",
    observation: "isSubset",
    actual: false,
    expected: true,
    invariant: "allowsEverySubset",
    property:
      "The model asks `subset` whether `<2.0.0` and `<=1.2.3` are inside `*`. `allowsEverySubset` requires both to be true.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ isSubset = FALSE

State 2: <checkWildcardSuperset>
/\ tested = TRUE
/\ isSubset = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let isSubset = false;

export const checkWildcardSuperset = () => {
  tested = true;
  isSubset = outputs.upperBound && outputs.inclusiveUpperBound;
};

export const allowsEverySubset = () => !tested || isSubset;`,
    record: `const { default: subset } = await import("./package/ranges/subset.js");

console.log(
  JSON.stringify({
    upperBound: subset("<2.0.0", "*"),
    inclusiveUpperBound: subset("<=1.2.3", "*"),
  }),
);`,
    patch: `diff --git a/ranges/subset.js b/ranges/subset.js
--- a/ranges/subset.js
+++ b/ranges/subset.js
@@ -88,11 +88,13 @@
     }
   }
\x20
+  let domIsAny = false
   if (dom.length === 1 && dom[0].semver === ANY) {
     if (options.includePrerelease) {
       return true
     } else {
       dom = minimumVersion
+      domIsAny = true
     }
   }
\x20
@@ -204,11 +206,11 @@
   // if there was a < or >, and nothing in the dom, then must be false
   // UNLESS it was limited by another range in the other direction.
   // Eg, >1.0.0 <1.0.1 is still a subset of <2.0.0
-  if (gt && hasDomLT && !lt && gtltComp !== 0) {
+  if (gt && hasDomLT && !lt && gtltComp !== 0 && !domIsAny) {
     return false
   }
\x20
-  if (lt && hasDomGT && !gt && gtltComp !== 0) {
+  if (lt && hasDomGT && !gt && gtltComp !== 0 && !domIsAny) {
     return false
   }
\x20
`,
  },
  {
    name: "semver",
    version: "7.8.6",
    file: "ranges/subset.js",
    line: 190,
    project: "node-semver",
    slug: "semver-subset-caret-desugar",
    title: "subset rejected a range against the caret that desugars to it",
    summary:
      '`subset(">=1.2.0 <2.0.0", "^1.2.0")` returned false, although `^1.2.0` desugars to exactly `>=1.2.0 <2.0.0-0`.',
    example:
      "The caret upper bound is written `2.0.0-0` to keep prereleases of 2.0.0 out, so the desugared range differs from the plain comparator only by a prerelease marker on the same version. No released version lies between `2.0.0-0` and `2.0.0`, but `subset` compared the two bounds as plain versions, called the super range stricter, and reported false. The reverse check, `^1.2.0` inside `>=1.2.0 <2.0.0`, returned true.",
    cause:
      "The fix treats a prerelease bound on the same version as equal when the subrange's bound carries no prerelease.",
    action: "checkCaretDesugar()",
    observation: "isSubset",
    actual: false,
    expected: true,
    invariant: "allowsDesugaredRange",
    property:
      "The model asks `subset` whether `>=1.2.0 <2.0.0` and `>=1.2.3 <1.3.0` are inside `^1.2.0` and `~1.2.3`. `allowsDesugaredRange` requires both.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ isSubset = FALSE

State 2: <checkCaretDesugar>
/\ tested = TRUE
/\ isSubset = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let isSubset = false;

export const checkCaretDesugar = () => {
  tested = true;
  isSubset = outputs.caret && outputs.tilde && !outputs.inclusiveUpperBound;
};

export const allowsDesugaredRange = () => !tested || isSubset;`,
    record: `const { default: subset } = await import("./package/ranges/subset.js");

console.log(
  JSON.stringify({
    caret: subset(">=1.2.0 <2.0.0", "^1.2.0"),
    tilde: subset(">=1.2.3 <1.3.0", "~1.2.3"),
    inclusiveUpperBound: subset(">=1.2.3 <=2.0.0", "^1.2.0"),
  }),
);`,
    patch: `diff --git a/ranges/subset.js b/ranges/subset.js
--- a/ranges/subset.js
+++ b/ranges/subset.js
@@ -190,7 +190,14 @@
       if (c.operator === '<' || c.operator === '<=') {
         lower = lowerLT(lt, c, options)
         if (lower === c && lower !== lt) {
-          return false
+          const cHasPrerelease = c.semver.prerelease && c.semver.prerelease.length
+          const ltHasPrerelease = lt.semver.prerelease && lt.semver.prerelease.length
+          const sameTuple = c.semver.major === lt.semver.major &&
+            c.semver.minor === lt.semver.minor &&
+            c.semver.patch === lt.semver.patch
+          if (!(cHasPrerelease && !ltHasPrerelease && sameTuple && lt.operator === '<')) {
+            return false
+          }
         }
       } else if (lt.operator === '<=' && !c.test(lt.semver)) {
         return false
`,
  },
  {
    name: "semver",
    version: "7.8.6",
    file: "ranges/subset.js",
    line: 211,
    project: "node-semver",
    slug: "semver-subset-union-coverage",
    title: "subset could not see that two carets together cover a hyphen range",
    summary:
      '`subset("1.2.3 - 2.3.4", "^1.0.0 || ^2.0.0")` returned false, though the two branches cover the whole hyphen range.',
    example:
      "The hyphen range spans the 2.0.0 boundary. `^1.0.0` covers everything below 2.0.0 and `^2.0.0` covers 2.0.0 and above, so every version in `1.2.3 - 2.3.4` satisfies the super range. `subset` required the subrange to fit inside a single `||` branch and reported false.",
    cause:
      "The fix checks whether the branches together cover the subrange, splitting it at their lower bounds and testing each piece against the branch that covers it.",
    action: "checkUnionCoverage()",
    observation: "isSubset",
    actual: false,
    expected: true,
    invariant: "allowsCoveredRange",
    property:
      "The model asks `subset` whether the hyphen range and a comparator range that spans 2.0.0 are inside a union of two carets that together cover them. `allowsCoveredRange` requires both.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ isSubset = FALSE

State 2: <checkUnionCoverage>
/\ tested = TRUE
/\ isSubset = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let isSubset = false;

export const checkUnionCoverage = () => {
  tested = true;
  isSubset = outputs.hyphenRange && outputs.comparatorRange;
};

export const allowsCoveredRange = () => !tested || isSubset;`,
    record: `const { default: subset } = await import("./package/ranges/subset.js");

console.log(
  JSON.stringify({
    hyphenRange: subset("1.2.3 - 2.3.4", "^1.0.0 || ^2.0.0"),
    comparatorRange: subset(">=1.5.0 <=2.5.0", "^1.0.0 || ^2.0.0"),
  }),
);`,
    patch: `diff --git a/ranges/subset.js b/ranges/subset.js
--- a/ranges/subset.js
+++ b/ranges/subset.js
@@ -64,7 +64,9 @@
     // then we know this isn't a subset, but if EVERY simple range was null,
     // then it is a subset.
     if (sawNonNull) {
-      return false
+      if (!coveredByUnion(simpleSub, dom.set, options)) {
+        return false
+      }
     }
   }
   return true
@@ -190,7 +192,14 @@
       if (c.operator === '<' || c.operator === '<=') {
         lower = lowerLT(lt, c, options)
         if (lower === c && lower !== lt) {
-          return false
+          const cHasPrerelease = c.semver.prerelease && c.semver.prerelease.length
+          const ltHasPrerelease = lt.semver.prerelease && lt.semver.prerelease.length
+          const sameTuple = c.semver.major === lt.semver.major &&
+            c.semver.minor === lt.semver.minor &&
+            c.semver.patch === lt.semver.patch
+          if (!(cHasPrerelease && !ltHasPrerelease && sameTuple)) {
+            return false
+          }
         }
       } else if (lt.operator === '<=' && !c.test(lt.semver)) {
         return false
@@ -245,5 +254,73 @@
     : b.operator === '<' && a.operator === '<=' ? b
     : a
 }
+
+// A subrange that crosses the boundaries between the super range's alternatives
+// is still contained when the alternatives together cover it.
+const coveredByUnion = (simpleSub, domSet, options) => {
+  let subLow = null
+  let subHigh = null
+  for (const c of simpleSub) {
+    if (c.operator === '>') {
+      subLow = higherGT(subLow, c, options)
+    } else if (c.operator === '>=') {
+      subLow = higherGT(subLow, c, options)
+    } else if (c.operator === '<') {
+      subHigh = lowerLT(subHigh, c, options)
+    } else if (c.operator === '<=') {
+      subHigh = lowerLT(subHigh, c, options)
+    } else {
+      return false
+    }
+  }
\x20
+  if (!subLow && !subHigh) {
+    return false
+  }
+
+  const splits = []
+  for (const simpleDom of domSet) {
+    let domLow = null
+    for (const c of simpleDom) {
+      if (c.operator === '>' || c.operator === '>=') {
+        domLow = higherGT(domLow, c, options)
+      }
+    }
+    if (!domLow) {
+      continue
+    }
+    if (subLow && compare(domLow.semver, subLow.semver, options) <= 0) {
+      continue
+    }
+    if (subHigh && compare(domLow.semver, subHigh.semver, options) > 0) {
+      continue
+    }
+    splits.push(domLow)
+  }
+
+  splits.sort((a, b) => compare(a.semver, b.semver, options))
+  const pieces = []
+  let lower = subLow
+  for (const split of splits) {
+    pieces.push([lower, \`<\${split.semver.version}\`])
+    lower = \`>=\${split.semver.version}\`
+  }
+  pieces.push([lower, subHigh ? subHigh.toString() : null])
+
+  for (const [pieceLow, pieceHigh] of pieces) {
+    const comparators = []
+    if (pieceLow) {
+      comparators.push(pieceLow instanceof Comparator ? pieceLow : new Comparator(pieceLow, options))
+    }
+    if (pieceHigh) {
+      comparators.push(new Comparator(pieceHigh, options))
+    }
+    if (!domSet.some((simpleDom) => simpleSubset(comparators, simpleDom, options))) {
+      return false
+    }
+  }
+
+  return true
+}
+
 module.exports = subset
`,
  },
  {
    name: "semver",
    version: "7.8.6",
    file: "ranges/subset.js",
    line: 211,
    project: "node-semver",
    slug: "semver-subset-version-floor",
    title: "subset ignored that no version is below `0.0.0`",
    summary:
      '`subset("<2.0.0", ">=0.0.0")` returned false, though every version below 2.0.0 is at least 0.0.0.',
    example:
      "A subrange with only an upper bound was treated as escaping below the super range's lower bound. But versions cannot be negative, so `<2.0.0` is entirely inside `>=0.0.0`. The rule must still reject `>=1.0.0`, which leaves releases below 1.0.0 uncovered.",
    cause:
      "The fix only allows the escape when the super range's lower bound is above the 0.0.0 floor.",
    action: "checkVersionFloor()",
    observation: "isSubset",
    actual: false,
    expected: true,
    invariant: "respectsVersionFloor",
    property:
      "The model asks `subset` whether `<2.0.0` is inside `>=0.0.0` and whether it is inside `>=1.0.0`. `respectsVersionFloor` requires the first to be true and the second false.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ isSubset = FALSE

State 2: <checkVersionFloor>
/\ tested = TRUE
/\ isSubset = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let isSubset = false;

export const checkVersionFloor = () => {
  tested = true;
  isSubset = outputs.floor && !outputs.escape;
};

export const respectsVersionFloor = () => !tested || isSubset;`,
    record: `const { default: subset } = await import("./package/ranges/subset.js");

console.log(
  JSON.stringify({
    floor: subset("<2.0.0", ">=0.0.0"),
    escape: subset("<2.0.0", ">=1.0.0"),
  }),
);`,
    patch: `diff --git a/ranges/subset.js b/ranges/subset.js
--- a/ranges/subset.js
+++ b/ranges/subset.js
@@ -209,7 +209,12 @@
   }
\x20
   if (lt && hasDomGT && !gt && gtltComp !== 0) {
-    return false
+    const floorOkay = dom.every((c) =>
+      !(c.operator === '>' || c.operator === '>=') ||
+      (c.operator === '>=' && compare(c.semver, '0.0.0', options) <= 0))
+    if (!floorOkay) {
+      return false
+    }
   }
\x20
   // we needed a prerelease range in a specific tuple, but didn't get one
`,
  },
  {
    name: "semver",
    version: "7.8.6",
    file: "ranges/subset.js",
    line: 170,
    project: "node-semver",
    slug: "semver-subset-adjacent-bounds",
    title: "subset did not treat adjacent release bounds as equal",
    summary:
      '`subset(">1.2.3", ">=1.2.4")` and `subset("<1.2.4", "<=1.2.3")` returned false, though no released version lies between those bounds.',
    example:
      "The only versions between 1.2.3 and 1.2.4 are prereleases of 1.2.4, and both ranges exclude prereleases by default. A strict bound on 1.2.3 and an inclusive bound on 1.2.4 therefore admit the same released versions, but the comparison treated the strict bound as lower (or higher) than the adjacent inclusive one and reported no containment.",
    cause:
      "The fix treats a strict bound on a release and an inclusive bound on the next release as the same limit.",
    action: "checkAdjacentBounds()",
    observation: "isSubset",
    actual: false,
    expected: true,
    invariant: "matchesAdjacentBounds",
    property:
      "The model asks `subset` whether `>1.2.3` is inside `>=1.2.4` and `<1.2.4` inside `<=1.2.3`, and whether the strict bounds still escape a farther bound. `matchesAdjacentBounds` requires the first two true and the others false.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ isSubset = FALSE

State 2: <checkAdjacentBounds>
/\ tested = TRUE
/\ isSubset = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let isSubset = false;

export const checkAdjacentBounds = () => {
  tested = true;
  isSubset = outputs.gtBridge && outputs.ltBridge && !outputs.gtEscape && !outputs.ltEscape;
};

export const matchesAdjacentBounds = () => !tested || isSubset;`,
    record: `const { default: subset } = await import("./package/ranges/subset.js");

console.log(
  JSON.stringify({
    gtBridge: subset(">1.2.3", ">=1.2.4"),
    ltBridge: subset("<1.2.4", "<=1.2.3"),
    gtEscape: subset(">1.2.3", ">=1.2.5"),
    ltEscape: subset("<1.2.4", "<=1.2.2"),
  }),
);`,
    patch: `diff --git a/ranges/subset.js b/ranges/subset.js
--- a/ranges/subset.js
+++ b/ranges/subset.js
@@ -172,7 +172,14 @@
       if (c.operator === '>' || c.operator === '>=') {
         higher = higherGT(gt, c, options)
         if (higher === c && higher !== gt) {
-          return false
+          const adjacent = gt.operator === '>' && !gt.semver.prerelease.length &&
+            c.operator === '>=' && !c.semver.prerelease.length &&
+            c.semver.major === gt.semver.major &&
+            c.semver.minor === gt.semver.minor &&
+            c.semver.patch === gt.semver.patch + 1
+          if (!adjacent) {
+            return false
+          }
         }
       } else if (gt.operator === '>=' && !c.test(gt.semver)) {
         return false
@@ -190,7 +197,14 @@
       if (c.operator === '<' || c.operator === '<=') {
         lower = lowerLT(lt, c, options)
         if (lower === c && lower !== lt) {
-          return false
+          const adjacent = lt.operator === '<' && !lt.semver.prerelease.length &&
+            c.operator === '<=' && !c.semver.prerelease.length &&
+            c.semver.major === lt.semver.major &&
+            c.semver.minor === lt.semver.minor &&
+            c.semver.patch + 1 === lt.semver.patch
+          if (!adjacent) {
+            return false
+          }
         }
       } else if (lt.operator === '<=' && !c.test(lt.semver)) {
         return false
`,
  },
  {
    name: "uuid",
    version: "14.0.3",
    bundle: "node",
    entry: "src/index.ts",
    file: "src/regex.ts",
    line: 1,
    project: "uuid",
    slug: "uuid-microsoft-variant",
    title: "validate rejected a well-formed UUID of the Microsoft variant",
    summary:
      '`uuid.validate("a987fbc9-4bed-3078-cf07-9141ba07c9f3")` returned false, and `parse` threw.',
    example:
      "The text is the standard 8-4-4-4-12 hexadecimal form with version 3. Its variant field is `110`, the Microsoft GUID variant that RFC 4122 defines and RFC 9562 reserves, not the `10x` variant of RFC 9562 itself. The shared pattern demands `[89ab]` in the variant nibble, so every Microsoft-variant UUID is reported invalid and cannot be parsed, inspected or round-tripped.",
    cause:
      "The fix accepts any hexadecimal variant nibble while still requiring a known version digit.",
    action: "checkMicrosoftVariant()",
    observation: "matches",
    actual: false,
    expected: true,
    invariant: "keepsMicrosoftVariant",
    property:
      "Node validates the UUID, parses and strings it back, and reads its version. The model checks all three, and `keepsMicrosoftVariant` requires the UUID to be accepted and round-tripped.",
    trace: String.raw`State 1: <Initial predicate>
/\ tested = FALSE
/\ matches = FALSE

State 2: <checkMicrosoftVariant>
/\ tested = TRUE
/\ matches = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let matches = false;

export const checkMicrosoftVariant = () => {
  tested = true;
  matches = outputs.valid && outputs.version === 3 && outputs.roundTrip === outputs.text;
};

export const keepsMicrosoftVariant = () => !tested || matches;`,
    record: `import { validate, parse, stringify, version } from "./module.js";

const text = "a987fbc9-4bed-3078-cf07-9141ba07c9f3";
let roundTrip = null;
let versionNumber = null;
try {
  roundTrip = stringify(parse(text));
  versionNumber = version(text);
} catch {
  roundTrip = null;
  versionNumber = null;
}
console.log(
  JSON.stringify({
    valid: validate(text),
    roundTrip,
    version: versionNumber,
    text,
  }),
);`,
    patch: `diff --git a/src/regex.ts b/src/regex.ts
--- a/src/regex.ts
+++ b/src/regex.ts
@@ -1 +1 @@
-export default /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;
+export default /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[0-9a-f][0-9a-f]{3}-[0-9a-f]{12}|00000000-0000-0000-0000-000000000000|ffffffff-ffff-ffff-ffff-ffffffffffff)$/i;
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/fi/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-finnish-era-parse",
    title: "parse could not read the Finnish narrow era",
    summary: "`parse` failed on `eaa.` and `jaa.`, the Finnish narrow era names.",
    example:
      "The narrow pattern accepted only the first letter (`e` or `j`), while the values are `eaa.` and `jaa.`, so the remaining letters broke the parse.",
    cause: "The fix matches the full narrow forms.",
    action: "checkFinnishEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats the current era with the narrow and the full token in the Finnish locale and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkFinnishEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkFinnishEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { fi } = await import("./package/pkgs/core/src/locale/fi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: fi });
    const back = parse(text, token, reference, { locale: fi });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/fi/_lib/match/index.ts b/pkgs/core/src/locale/fi/_lib/match/index.ts
--- a/pkgs/core/src/locale/fi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/fi/_lib/match/index.ts
@@ -7,7 +7,7 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^(e|j)/i,
+  narrow: /^(eaa\\.?|jaa\\.?)/i,
   abbreviated: /^(eaa.|jaa.)/i,
   wide: /^(ennen ajanlaskun alkua|jälkeen ajanlaskun alun)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/fr/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-french-narrow-era-parse",
    title: "parse could not read the French narrow era",
    summary: "`parse` failed on `av. J.-C` and `ap. J.-C`, the French narrow era names.",
    example:
      "The narrow pattern omitted the spaces and the final dot of `J.-C`, so the values the formatter writes never matched.",
    cause: "The fix matches the written form.",
    action: "checkFrenchEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats the current era with the narrow and the full token in the French locale and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkFrenchEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkFrenchEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { fr } = await import("./package/pkgs/core/src/locale/fr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: fr });
    const back = parse(text, token, reference, { locale: fr });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/fr/_lib/match/index.ts b/pkgs/core/src/locale/fr/_lib/match/index.ts
--- a/pkgs/core/src/locale/fr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/fr/_lib/match/index.ts
@@ -7,7 +7,7 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^(av\\.J\\.C|ap\\.J\\.C|ap\\.J\\.-C)/i,
+  narrow: /^(av\\.? J\\.-C|ap\\.? J\\.-C)/i,
   abbreviated: /^(av\\.J\\.-C|av\\.J-C|apr\\.J\\.-C|apr\\.J-C|ap\\.J-C)/i,
   wide: /^(avant Jésus-Christ|après Jésus-Christ)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ht/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-haitian-narrow-era-parse",
    title: "parse could not read the Haitian era names",
    summary: "`parse` failed on `av. J.-K`, the Haitian narrow era name.",
    example:
      "The narrow pattern omitted the spaces and the final dot of `J.-K`, so `av. J.-K`, which the formatter writes, never matched, and the shared parse table listed only `av`/`ap` while the full name starts `anvan`.",
    cause: "The fix matches the written narrow form and the full word.",
    action: "checkHaitianEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats the current era with the narrow and the full token in the Haitian Creole locale and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkHaitianEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkHaitianEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ht } = await import("./package/pkgs/core/src/locale/ht/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: ht });
    const back = parse(text, token, reference, { locale: ht });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/ht/_lib/match/index.ts b/pkgs/core/src/locale/ht/_lib/match/index.ts
--- a/pkgs/core/src/locale/ht/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ht/_lib/match/index.ts
@@ -7,12 +7,12 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^(av\\.J\\.K|ap\\.J\\.K|ap\\.J\\.-K)/i,
+  narrow: /^(av\\. J\\.-K|ap\\. J\\.-K)/i,
   abbreviated: /^(av\\.J\\.-K|av\\.J-K|apr\\.J\\.-K|apr\\.J-K|ap\\.J-K)/i,
   wide: /^(avan Jezi Kris|apre Jezi Kris)/i,
 };
 const parseEraPatterns = {
-  any: [/^av/i, /^ap/i] as const,
+  any: [/^(av|an)/i, /^ap/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sr/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-serbian-era-parse",
    title: "parse could not read the Serbian era abbreviation",
    summary: "`parse` failed on `АД`, the Serbian narrow name of the current era.",
    example:
      "The parse table listed `пр` for the earlier era and `по`/`нова` for the current one, but not the abbreviation `АД` the formatter writes.",
    cause: "The fix also accepts the abbreviation.",
    action: "checkSerbianEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats the current era with the narrow and the full token in the Serbian locale and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkSerbianEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkSerbianEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sr } = await import("./package/pkgs/core/src/locale/sr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: sr });
    const back = parse(text, token, reference, { locale: sr });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/sr/_lib/match/index.ts b/pkgs/core/src/locale/sr/_lib/match/index.ts
--- a/pkgs/core/src/locale/sr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sr/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(Пре Христа|пре нове ере|После Христа|нова ера)/i,
 };
 const parseEraPatterns = {
-  any: [/^пр/i, /^(по|нова)/i] as const,
+  any: [/^пр/i, /^(по|нова|а)/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/bs/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-bosnian-era-parse",
    title: "parse could not read the Bosnian era abbreviation",
    summary: "`parse` failed on `AD`, the Bosnian narrow name of the current era.",
    example:
      "The parse table listed `pr` for the earlier era and `po`/`nova` for the current one, but not the abbreviation `AD` the formatter writes.",
    cause: "The fix also accepts the abbreviation.",
    action: "checkBosnianEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats the current era with the narrow and the full token in the Bosnian locale and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkBosnianEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkBosnianEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { bs } = await import("./package/pkgs/core/src/locale/bs/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: bs });
    const back = parse(text, token, reference, { locale: bs });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/bs/_lib/match/index.ts b/pkgs/core/src/locale/bs/_lib/match/index.ts
--- a/pkgs/core/src/locale/bs/_lib/match/index.ts
+++ b/pkgs/core/src/locale/bs/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(Prije Hrista|prije nove ere|Poslije Hrista|nova era)/i,
 };
 const parseEraPatterns = {
-  any: [/^pr/i, /^(po|nova)/i] as const,
+  any: [/^pr/i, /^(po|nova|a)/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sl/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-slovenian-narrow-era-parse",
    title: "parse could not read the Slovenian narrow era",
    summary: "`parse` failed on `po n. št.`, the Slovenian narrow name of the current era.",
    example:
      "The era table had an abbreviated and a wide pattern but no narrow one, so the narrow token the formatter writes never matched.",
    cause: "The fix adds the narrow pattern for the two written forms.",
    action: "checkSlovenianEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats 2011 with its era in the Slovenian locale with the narrow and the full token and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkSlovenianEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkSlovenianEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sl } = await import("./package/pkgs/core/src/locale/sl/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: sl });
    const back = parse(text, token, reference, { locale: sl });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/sl/_lib/match/index.ts b/pkgs/core/src/locale/sl/_lib/match/index.ts
--- a/pkgs/core/src/locale/sl/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sl/_lib/match/index.ts
@@ -7,6 +7,7 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
+  narrow: /^(pr\\. n\\. št\\.|po n\\. št\\.)/i,
   abbreviated: /^(pr\\. n\\. št\\.|po n\\. št\\.)/i,
   wide: /^(pred Kristusom|pred na[sš]im [sš]tetjem|po Kristusu|po na[sš]em [sš]tetju|na[sš]ega [sš]tetja)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ja/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-japanese-narrow-era-parse",
    title: "parse could not read the Japanese narrow era",
    summary: "`parse` failed on `AC`, the Japanese narrow name of the current era.",
    example: "The narrow pattern accepted `BC` and `AD` but not `AC`, the value the locale writes.",
    cause: "The fix accepts the `AC` spelling.",
    action: "checkJapaneseEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats 2011 with its era in the Japanese locale with the narrow and the full token and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkJapaneseEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkJapaneseEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ja } = await import("./package/pkgs/core/src/locale/ja/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: ja });
    const back = parse(text, token, reference, { locale: ja });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/ja/_lib/match/index.ts b/pkgs/core/src/locale/ja/_lib/match/index.ts
--- a/pkgs/core/src/locale/ja/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ja/_lib/match/index.ts
@@ -7,7 +7,7 @@
 const parseOrdinalNumberPattern = /\\d+/i;
\x20
 const matchEraPatterns = {
-  narrow: /^(B\\.?C\\.?|A\\.?D\\.?)/i,
+  narrow: /^(B\\.?C\\.?|A\\.?[CD]\\.?)/i,
   abbreviated: /^(紀元[前後]|西暦)/i,
   wide: /^(紀元[前後]|西暦)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hr/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-croatian-era-parse",
    title: "parse could not read the Croatian era abbreviation",
    summary: "`parse` failed on `AD`, the Croatian narrow name of the current era.",
    example:
      "The parse table listed `pr` for the earlier era and `po`/`nova` for the current one, but not the `AD` the formatter writes.",
    cause: "The fix also accepts the abbreviation.",
    action: "checkCroatianEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats 2011 with its era in the Croatian locale with the narrow and the full token and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkCroatianEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkCroatianEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hr } = await import("./package/pkgs/core/src/locale/hr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: hr });
    const back = parse(text, token, reference, { locale: hr });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/hr/_lib/match/index.ts b/pkgs/core/src/locale/hr/_lib/match/index.ts
--- a/pkgs/core/src/locale/hr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hr/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(Prije Krista|prije nove ere|Poslije Krista|nova era)/i,
 };
 const parseEraPatterns = {
-  any: [/^pr/i, /^(po|nova)/i] as const,
+  any: [/^pr/i, /^(po|nova|a)/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ka/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-kannada-era-parse",
    title: "parse could not read the Kannada era abbreviation",
    summary: "`parse` failed on `ჩ.წ`, the Kannada narrow name of the current era.",
    example:
      "The parse table listed only the long forms, so the abbreviation the formatter writes never matched.",
    cause: "The fix also accepts the abbreviated forms.",
    action: "checkKannadaEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats 2011 with its era in the Kannada locale with the narrow and the full token and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkKannadaEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkKannadaEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ka } = await import("./package/pkgs/core/src/locale/ka/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2011, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: ka });
    const back = parse(text, token, reference, { locale: ka });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/ka/_lib/match/index.ts b/pkgs/core/src/locale/ka/_lib/match/index.ts
--- a/pkgs/core/src/locale/ka/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ka/_lib/match/index.ts
@@ -13,8 +13,8 @@
 };
 const parseEraPatterns = {
   any: [
-    /^(ჩვენს წელთაღრიცხვამდე|ქრისტეშობამდე)/i,
-    /^(ჩვენი წელთაღრიცხვით|ქრისტეშობიდან)/i,
+    /^(ჩვენს წელთაღრიცხვამდე|ქრისტეშობამდე|ჩვ?\\.წ-მდე)/i,
+    /^(ჩვენი წელთაღრიცხვით|ქრისტეშობიდან|ჩვ?\\.წ)/i,
   ] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gd/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-gaelic-era-parse",
    title: "parse could not read the Gaelic era names",
    summary: "`parse` failed on `R` and `ro Chrìosta`, the Gaelic earlier-era names.",
    example:
      "The earlier-era pattern was `^b`, which no Gaelic era value starts with, so none of the earlier-era names matched on input.",
    cause: "The fix matches the written forms of both eras.",
    action: "checkGaelicEra()",
    observation: "parsesEra",
    actual: false,
    expected: true,
    invariant: "keepsEra",
    property:
      "Node formats the previous era in the Scottish Gaelic locale with the narrow and the full token and parses each text back, recording whether both parse. The model checks it, and `keepsEra` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesEra = FALSE

State 2: <checkGaelicEra>
/\ tested = TRUE
/\ parsesEra = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesEra = false;

export const checkGaelicEra = () => {
  tested = true;
  parsesEra = outputs.narrow && outputs.wide;
};

export const keepsEra = () => !tested || parsesEra;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gd } = await import("./package/pkgs/core/src/locale/gd/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(-1, 5, 15, 12);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: gd });
    const back = parse(text, token, reference, { locale: gd });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("GGGGG"), wide: parses("GGGG") }));`,
    patch: `diff --git a/pkgs/core/src/locale/gd/_lib/match/index.ts b/pkgs/core/src/locale/gd/_lib/match/index.ts
--- a/pkgs/core/src/locale/gd/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gd/_lib/match/index.ts
@@ -12,7 +12,7 @@
   wide: /^(ro Chrìosta|ron aois choitchinn|anno domini|aois choitcheann)/i,
 };
 const parseEraPatterns = {
-  any: [/^b/i, /^(a|c)/i] as const,
+  any: [/^r/i, /^(a|c)/i] as const,
 };
\x20
 const matchQuarterPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/se/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-northern-sami-day-period",
    title: "parse could not read the Northern Sami day periods",
    summary: "`parse` failed on `maŋŋel gaskabea.`, the Northern Sami afternoon.",
    example:
      "The pattern listed the wide `maŋŋel gaskabeaivvi` and required a `på ` prefix, and the formatter writes neither for the narrow and the abbreviated tokens.",
    cause: "The fix makes the prefix optional and accepts the abbreviated afternoon.",
    action: "checkSamiPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats a date with the narrow and the full flexible day period in the Northern Sami locale and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkSamiPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkSamiPeriod = () => {
  tested = true;
  parsesPeriod = outputs.narrow && outputs.wide;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { se } = await import("./package/pkgs/core/src/locale/se/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15);
date.setUTCHours(12, 30, 0, 0);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: se });
    const back = parse(text, token, reference, { locale: se });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("B"), wide: parses("BBBB") }));`,
    patch: `diff --git a/pkgs/core/src/locale/se/_lib/match/index.ts b/pkgs/core/src/locale/se/_lib/match/index.ts
--- a/pkgs/core/src/locale/se/_lib/match/index.ts
+++ b/pkgs/core/src/locale/se/_lib/match/index.ts
@@ -73,8 +73,8 @@
\x20
 const matchDayPeriodPatterns = {
   narrow:
-    /^(gaskaidja|gaskabeaivvi|(på) (iđđes|maŋŋel gaskabeaivvi|eahkes|ihkku)|[ap])/i,
-  any: /^([ap]\\.?\\s?m\\.?|gaskaidja|gaskabeaivvi|(på) (iđđes|maŋŋel gaskabeaivvi|eahkes|ihkku))/i,
+    /^(gaskaidja|gaskabeaivvi|((på) )?(iđđes|maŋŋel gaska\\w*\\.?|eahkes|ihkku)|[ap])/i,
+  any: /^([ap]\\.?\\s?m\\.?|gaskaidja|gaskabeaivvi|((på) )?(iđđes|maŋŋel gaska\\w*\\.?|eahkes|ihkku))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
@@ -83,7 +83,7 @@
     midnight: /^gaskai/i,
     noon: /^gaskab/i,
     morning: /iđđes/i,
-    afternoon: /maŋŋel gaskabeaivvi/i,
+    afternoon: /maŋŋel gaska/i,
     evening: /eahkes/i,
     night: /ihkku/i,
   },
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/uz/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-uzbek-day-period",
    title: "parse could not read the Uzbek day periods",
    summary: "`parse` failed on `tushdan keyin` and `tun`, the Uzbek afternoon and night.",
    example:
      "The pattern listed each word with a leading space that the formatter never writes, so only the `a.m.` and `p.m.` forms matched.",
    cause: "The fix drops the leading space.",
    action: "checkUzbekPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats a date with the narrow and the full flexible day period in the Uzbek locale and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkUzbekPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkUzbekPeriod = () => {
  tested = true;
  parsesPeriod = outputs.narrow && outputs.wide;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { uz } = await import("./package/pkgs/core/src/locale/uz/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15);
date.setUTCHours(12, 30, 0, 0);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: uz });
    const back = parse(text, token, reference, { locale: uz });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("B"), wide: parses("BBBB") }));`,
    patch: `diff --git a/pkgs/core/src/locale/uz/_lib/match/index.ts b/pkgs/core/src/locale/uz/_lib/match/index.ts
--- a/pkgs/core/src/locale/uz/_lib/match/index.ts
+++ b/pkgs/core/src/locale/uz/_lib/match/index.ts
@@ -72,8 +72,8 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(a|p|y\\.t|p| (ertalab|tushdan keyin|kechqurun|tun))/i,
-  any: /^([ap]\\.?\\s?m\\.?|yarim tun|peshin| (ertalab|tushdan keyin|kechqurun|tun))/i,
+  narrow: /^(a|p|y\\.t|p|(ertalab|tushdan keyin|kechqurun|tun))/i,
+  any: /^([ap]\\.?\\s?m\\.?|yarim tun|peshin|(ertalab|tushdan keyin|kechqurun|tun))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ug/_lib/match/index.ts",
    line: 75,
    project: "date-fns",
    slug: "date-fns-uyghur-day-period",
    title: "parse could not read the Uyghur day periods",
    summary: "`parse` failed on `كىچىدە`, the Uyghur night.",
    example:
      "The pattern listed the shorter day-period names while the formatter writes the suffixed forms. When a suffixed form did start with a listed letter, the match stopped at that letter and left the rest of the text unread.",
    cause: "The fix lists the written forms first and matches the full word.",
    action: "checkUyghurPeriod()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats a date with the narrow and the full flexible day period in the Uyghur locale and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkUyghurPeriod>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkUyghurPeriod = () => {
  tested = true;
  parsesPeriod = outputs.narrow && outputs.wide;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ug } = await import("./package/pkgs/core/src/locale/ug/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const date = new Date(0);
date.setUTCFullYear(2023, 5, 15);
date.setUTCHours(0, 30, 0, 0);
const parses = (token) => {
  try {
    const text = format(date, token, { locale: ug });
    const back = parse(text, token, reference, { locale: ug });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ narrow: parses("B"), wide: parses("BBBB") }));`,
    patch: `diff --git a/pkgs/core/src/locale/ug/_lib/match/index.ts b/pkgs/core/src/locale/ug/_lib/match/index.ts
--- a/pkgs/core/src/locale/ug/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ug/_lib/match/index.ts
@@ -73,19 +73,19 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(ئە|چ|ك|چ|(دە|ئەتىگەن) ( ئە‍|چۈشتىن كىيىن|ئاخشىم|كىچە))/i,
-  any: /^(ئە|چ|ك|چ|(دە|ئەتىگەن) ( ئە‍|چۈشتىن كىيىن|ئاخشىم|كىچە))/i,
+  narrow: /^(ئەتىگەندە|ئاخشامدا|كىچىدە|چۈشتىن كىيىن|ئەتىگەن|ئاخشىم|كىچە|((دە|ئەتىگەن) )?(ئە‍|چۈشتىن كىيىن|ئاخشىم|كىچە)|ئە|چ|ك)/i,
+  any: /^(ئەتىگەندە|ئاخشامدا|كىچىدە|چۈشتىن كىيىن|ئەتىگەن|ئاخشىم|كىچە|((دە|ئەتىگەن) )?(ئە‍|چۈشتىن كىيىن|ئاخشىم|كىچە)|ئە|چ|ك)/i,
 };
 const parseDayPeriodPatterns = {
   any: {
-    am: /^ئە/i,
-    pm: /^چ/i,
-    midnight: /^ك/i,
+    am: /^ئە$/i,
+    pm: /^چ$/i,
+    midnight: /^ك$/i,
     noon: /^چ/i,
     morning: /ئەتىگەن/i,
     afternoon: /چۈشتىن كىيىن/i,
-    evening: /ئاخشىم/i,
-    night: /كىچە/i,
+    evening: /ئاخشىم|ئاخشامدا/i,
+    night: /كىچە|كىچىدە/i,
   },
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sr/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-serbian-narrow-quarter",
    title: "parse could not read the Serbian narrow quarter",
    summary: "`parse` failed on `1.`, the Serbian narrow quarter.",
    example:
      "The narrow pattern matched only the digit and left the trailing dot, so the parser reported the text as invalid.",
    cause: "The fix includes the dot in the narrow pattern.",
    action: "checkSerbianQuarter()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January and July with the narrow quarter token in the Serbian locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkSerbianQuarter>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkSerbianQuarter = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sr } = await import("./package/pkgs/core/src/locale/sr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  try {
    const text = format(date, "QQQQQ", { locale: sr });
    const back = parse(text, "QQQQQ", reference, { locale: sr });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/sr/_lib/match/index.ts b/pkgs/core/src/locale/sr/_lib/match/index.ts
--- a/pkgs/core/src/locale/sr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sr/_lib/match/index.ts
@@ -16,7 +16,7 @@
 };
\x20
 const matchQuarterPatterns = {
-  narrow: /^[1234]/i,
+  narrow: /^[1234]\\./i,
   abbreviated: /^[1234]\\.\\s?кв\\.?/i,
   wide: /^[1234]\\. квартал/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/bs/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-bosnian-narrow-quarter",
    title: "parse could not read the Bosnian narrow quarter",
    summary: "`parse` failed on `1.`, the Bosnian narrow quarter.",
    example:
      "The narrow pattern matched only the digit and left the trailing dot, so the parser reported the text as invalid.",
    cause: "The fix includes the dot in the narrow pattern.",
    action: "checkBosnianQuarter()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January and July with the narrow quarter token in the Bosnian locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkBosnianQuarter>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkBosnianQuarter = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { bs } = await import("./package/pkgs/core/src/locale/bs/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  try {
    const text = format(date, "QQQQQ", { locale: bs });
    const back = parse(text, "QQQQQ", reference, { locale: bs });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/bs/_lib/match/index.ts b/pkgs/core/src/locale/bs/_lib/match/index.ts
--- a/pkgs/core/src/locale/bs/_lib/match/index.ts
+++ b/pkgs/core/src/locale/bs/_lib/match/index.ts
@@ -16,7 +16,7 @@
 };
\x20
 const matchQuarterPatterns = {
-  narrow: /^[1234]/i,
+  narrow: /^[1234]\\./i,
   abbreviated: /^[1234]\\.\\s?kv\\.?/i,
   wide: /^[1234]\\. kvartal/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hr/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-croatian-narrow-quarter",
    title: "parse could not read the Croatian narrow quarter",
    summary: "`parse` failed on `1.`, the Croatian narrow quarter.",
    example:
      "The narrow pattern matched only the digit and left the trailing dot, so the parser reported the text as invalid.",
    cause: "The fix includes the dot in the narrow pattern.",
    action: "checkCroatianQuarter()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January and July with the narrow quarter token in the Croatian locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkCroatianQuarter>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkCroatianQuarter = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hr } = await import("./package/pkgs/core/src/locale/hr/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  try {
    const text = format(date, "QQQQQ", { locale: hr });
    const back = parse(text, "QQQQQ", reference, { locale: hr });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/hr/_lib/match/index.ts b/pkgs/core/src/locale/hr/_lib/match/index.ts
--- a/pkgs/core/src/locale/hr/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hr/_lib/match/index.ts
@@ -16,7 +16,7 @@
 };
\x20
 const matchQuarterPatterns = {
-  narrow: /^[1234]/i,
+  narrow: /^[1234]\\./i,
   abbreviated: /^[1234]\\.\\s?kv\\.?/i,
   wide: /^[1234]\\. kvartal/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ht/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-haitian-narrow-quarter",
    title: "parse could not read the Haitian narrow quarter",
    summary: "`parse` failed on `T1`, the Haitian narrow quarter.",
    example: "The narrow pattern expected a bare digit while the formatter writes the `T` prefix.",
    cause: "The fix accepts the prefix.",
    action: "checkHaitianQuarter()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January and July with the narrow quarter token in the Haitian Creole locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkHaitianQuarter>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkHaitianQuarter = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ht } = await import("./package/pkgs/core/src/locale/ht/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  try {
    const text = format(date, "QQQQQ", { locale: ht });
    const back = parse(text, "QQQQQ", reference, { locale: ht });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/ht/_lib/match/index.ts b/pkgs/core/src/locale/ht/_lib/match/index.ts
--- a/pkgs/core/src/locale/ht/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ht/_lib/match/index.ts
@@ -16,7 +16,7 @@
 };
\x20
 const matchQuarterPatterns = {
-  narrow: /^[1234]/i,
+  narrow: /^T[1234]/i,
   abbreviated: /^t[1234]/i,
   wide: /^[1234](ye|yèm)? trimès/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hu/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-hungarian-narrow-quarter",
    title: "parse could not read the Hungarian narrow quarter",
    summary: "`parse` failed on `I.` and `III.`, the Hungarian narrow quarters.",
    example:
      "The narrow pattern expected digits while the formatter writes Roman numerals, and the parse table only accepted a numeral at the end of the text, not before the dot.",
    cause: "The fix accepts the Roman numerals and matches them before the dot.",
    action: "checkHungarianQuarter()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January and July with the narrow quarter token in the Hungarian locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkHungarianQuarter>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkHungarianQuarter = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hu } = await import("./package/pkgs/core/src/locale/hu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  try {
    const text = format(date, "QQQQQ", { locale: hu });
    const back = parse(text, "QQQQQ", reference, { locale: hu });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/hu/_lib/match/index.ts b/pkgs/core/src/locale/hu/_lib/match/index.ts
--- a/pkgs/core/src/locale/hu/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hu/_lib/match/index.ts
@@ -18,12 +18,12 @@
 };
\x20
 const matchQuarterPatterns = {
-  narrow: /^[1234]\\.?/i,
+  narrow: /^(I|II|III|IV)\\./i,
   abbreviated: /^[1234]?\\.?\\s?n\\.év/i,
   wide: /^([1234]|I|II|III|IV)?\\.?\\s?negyedév/i,
 };
 const parseQuarterPatterns = {
-  any: [/1|I$/i, /2|II$/i, /3|III/i, /4|IV/i] as const,
+  any: [/^(1|I(?![IV]))/i, /^(2|II(?!I))/i, /^(3|III)/i, /^(4|IV)/i] as const,
 };
\x20
 const matchMonthPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gl/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-galician-narrow-months",
    title: "parse could not read the Galician narrow months",
    summary: "`parse` failed on `e` and `j`, the Galician narrow names of January and June.",
    example:
      "The pattern allowed `x`, `f`, `m`, `a`, `s`, `o`, `n` and `d`, while the locale writes `e` for January and `j` for June and July, so those names never matched.",
    cause: "The fix accepts the written letters and maps them back to their months.",
    action: "checkGalicianMonths()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January and June with the narrow month token in the Galician locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkGalicianMonths>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkGalicianMonths = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gl } = await import("./package/pkgs/core/src/locale/gl/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  try {
    const text = format(date, "MMMMM", { locale: gl });
    const back = parse(text, "MMMMM", reference, { locale: gl });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0), second: parses(5) }));`,
    patch: `diff --git a/pkgs/core/src/locale/gl/_lib/match/index.ts b/pkgs/core/src/locale/gl/_lib/match/index.ts
--- a/pkgs/core/src/locale/gl/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gl/_lib/match/index.ts
@@ -29,19 +29,19 @@
 };
\x20
 const matchMonthPatterns = {
-  narrow: /^[xfmasond]/i,
+  narrow: /^[efxajsmond]/i,
   abbreviated: /^(xan|feb|mar|abr|mai|xun|xul|ago|set|out|nov|dec)/i,
   wide: /^(xaneiro|febreiro|marzo|abril|maio|xuño|xullo|agosto|setembro|outubro|novembro|decembro)/i,
 };
 const parseMonthPatterns = {
   narrow: [
-    /^x/i,
+    /^(x|e)/i,
     /^f/i,
     /^m/i,
     /^a/i,
     /^m/i,
+    /^(x|j)/i,
     /^x/i,
-    /^x/i,
     /^a/i,
     /^s/i,
     /^o/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ja/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-japanese-narrow-months",
    title: "parse could not read the Japanese narrow months",
    summary: "`parse` failed on `1` and `12`, the Japanese narrow month numbers.",
    example:
      "The pattern alternation matched a single digit before the two-digit form, so `12` was read as `1` and the leftover `2` made the text invalid. January matched no parse entry because the January pattern required a character after the digit.",
    cause: "The fix matches the two-digit numbers first and lets January end the text.",
    action: "checkJapaneseMonths()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January and December with the narrow month token in the Japanese locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkJapaneseMonths>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkJapaneseMonths = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ja } = await import("./package/pkgs/core/src/locale/ja/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  try {
    const text = format(date, "MMMMM", { locale: ja });
    const back = parse(text, "MMMMM", reference, { locale: ja });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0), second: parses(11) }));`,
    patch: `diff --git a/pkgs/core/src/locale/ja/_lib/match/index.ts b/pkgs/core/src/locale/ja/_lib/match/index.ts
--- a/pkgs/core/src/locale/ja/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ja/_lib/match/index.ts
@@ -26,13 +26,13 @@
 };
\x20
 const matchMonthPatterns = {
-  narrow: /^([123456789]|1[012])/,
+  narrow: /^(1[012]|[123456789])/,
   abbreviated: /^([123456789]|1[012])月/i,
   wide: /^([123456789]|1[012])月/i,
 };
 const parseMonthPatterns = {
   any: [
-    /^1\\D/,
+    /^1(?:\\D|$)/,
     /^2/,
     /^3/,
     /^4/,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ru/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-russian-narrow-december",
    title: "parse could not read the Russian narrow December",
    summary: "`parse` failed on `Д`, the Russian narrow name of December.",
    example:
      "The narrow parse table ended with `/^я/`, a copy of January's entry, so the letter the formatter writes for December never matched.",
    cause: "The fix uses the December letter.",
    action: "checkRussianDecember()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January and December with the narrow month token in the Russian locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkRussianDecember>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkRussianDecember = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ru } = await import("./package/pkgs/core/src/locale/ru/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month, day) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, day, 12);
  try {
    const text = format(date, "MMMMM", { locale: ru });
    const back = parse(text, "MMMMM", reference, { locale: ru });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(11, 1), second: parses(11, 31) }));`,
    patch: `diff --git a/pkgs/core/src/locale/ru/_lib/match/index.ts b/pkgs/core/src/locale/ru/_lib/match/index.ts
--- a/pkgs/core/src/locale/ru/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ru/_lib/match/index.ts
@@ -45,7 +45,7 @@
     /^с/i,
     /^о/i,
     /^н/i,
-    /^я/i,
+    /^д/i,
   ] as const,
   any: [
     /^я/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/lb/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-luxembourgish-narrow-day",
    title: "parse could not read the Luxembourgish narrow weekdays",
    summary: "`parse` failed on `D`, the Luxembourgish narrow name of Tuesday and Thursday.",
    example:
      "The parse table only held the two-letter forms, so the single letters the narrow token writes matched no entry.",
    cause: "The fix maps the narrow letters to their days.",
    action: "checkLuxembourgishDays()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January 2 and January 4 with the narrow day token in the Luxembourgish locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkLuxembourgishDays>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkLuxembourgishDays = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { lb } = await import("./package/pkgs/core/src/locale/lb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month, day) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, day, 12);
  try {
    const text = format(date, "EEEEE", { locale: lb });
    const back = parse(text, "EEEEE", reference, { locale: lb });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0, 2), second: parses(0, 4) }));`,
    patch: `diff --git a/pkgs/core/src/locale/lb/_lib/match/index.ts b/pkgs/core/src/locale/lb/_lib/match/index.ts
--- a/pkgs/core/src/locale/lb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/lb/_lib/match/index.ts
@@ -67,6 +67,7 @@
   wide: /^(sonndeg|méindeg|dënschdeg|mëttwoch|donneschdeg|freideg|samschdeg)/i,
 };
 const parseDayPatterns = {
+  narrow: [/^s/i, /^m/i, /^d/i, /^m/i, /^d/i, /^f/i, /^s/i] as const,
   any: [/^so/i, /^mé/i, /^dë/i, /^më/i, /^do/i, /^f/i, /^sa/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/nb/_lib/match/index.ts",
    line: 9,
    project: "date-fns",
    slug: "date-fns-norwegian-narrow-day",
    title: "parse could not read the Norwegian narrow weekdays",
    summary: "`parse` failed on `T`, the Norwegian narrow name of Tuesday and Thursday.",
    example:
      "The parse table only held the two-letter forms, so the single letters the narrow token writes matched no entry.",
    cause: "The fix maps the narrow letters to their days.",
    action: "checkNorwegianDays()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January 2 and January 4 with the narrow day token in the Norwegian Bokmål locale and parses each text back, recording whether both parse. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkNorwegianDays>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkNorwegianDays = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { nb } = await import("./package/pkgs/core/src/locale/nb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month, day) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, day, 12);
  try {
    const text = format(date, "EEEEE", { locale: nb });
    const back = parse(text, "EEEEE", reference, { locale: nb });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(0, 2), second: parses(0, 4) }));`,
    patch: `diff --git a/pkgs/core/src/locale/nb/_lib/match/index.ts b/pkgs/core/src/locale/nb/_lib/match/index.ts
--- a/pkgs/core/src/locale/nb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/nb/_lib/match/index.ts
@@ -67,6 +67,7 @@
   wide: /^(søndag|mandag|tirsdag|onsdag|torsdag|fredag|lørdag)/i,
 };
 const parseDayPatterns = {
+  narrow: [/^s/i, /^m/i, /^t/i, /^o/i, /^t/i, /^f/i, /^l/i] as const,
   any: [/^s/i, /^m/i, /^ti/i, /^o/i, /^to/i, /^f/i, /^l/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/hi/_lib/match/index.ts",
    line: 29,
    project: "date-fns",
    slug: "date-fns-hindi-narrow-months",
    title: "parse could not read the Hindi narrow months",
    summary: "`parse` failed on `जू` and `दि`, the Hindi narrow names of June and December.",
    example:
      "The narrow pattern was a character class, so it matched one character of a multi-character name and left the rest of the text unread. The parse table matched only the first letter, so longer names collapsed to January, April or June.",
    cause: "The fix matches the full name and anchors each parse entry.",
    action: "checkHindiMonths()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats June and December with the narrow month token in the Hindi locale and parses each text back, recording whether the parse returns the same month. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkHindiMonths>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkHindiMonths = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { hi } = await import("./package/pkgs/core/src/locale/hi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  const text = format(date, "MMMMM", { locale: hi });
  try {
    const back = parse(text, "MMMMM", reference, { locale: hi });
    return !Number.isNaN(back.getTime()) && back.getUTCMonth() === month;
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(5), second: parses(11) }));`,
    patch: `diff --git a/pkgs/core/src/locale/hi/_lib/match/index.ts b/pkgs/core/src/locale/hi/_lib/match/index.ts
--- a/pkgs/core/src/locale/hi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/hi/_lib/match/index.ts
@@ -28,24 +28,24 @@
\x20
 const matchMonthPatterns = {
   // eslint-disable-next-line no-misleading-character-class
-  narrow: /^[जफ़माअप्मईजूनजुअगसिअक्तनदि]/i,
+  narrow: /^(अक्टू|अग|सि|दि|फ़|मा|मई|जू|जु|अ|ज|न)/i,
   abbreviated: /^(जन|फ़र|मार्च|अप्|मई|जून|जुल|अग|सित|अक्तू|नव|दिस)/i,
   wide: /^(जनवरी|फ़रवरी|मार्च|अप्रैल|मई|जून|जुलाई|अगस्त|सितंबर|अक्तूबर|नवंबर|दिसंबर)/i,
 };
 const parseMonthPatterns = {
   narrow: [
-    /^ज/i,
-    /^फ़/i,
-    /^मा/i,
-    /^अप्/i,
-    /^मई/i,
-    /^जू/i,
-    /^जु/i,
-    /^अग/i,
-    /^सि/i,
-    /^अक्तू/i,
-    /^न/i,
-    /^दि/i,
+    /^ज$/i,
+    /^फ़$/i,
+    /^मा$/i,
+    /^अ$/i,
+    /^मई$/i,
+    /^जू$/i,
+    /^जु$/i,
+    /^अग$/i,
+    /^सि$/i,
+    /^अक्टू$/i,
+    /^न$/i,
+    /^दि$/i,
   ] as const,
   any: [
     /^जन/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/az/_lib/match/index.ts",
    line: 27,
    project: "date-fns",
    slug: "date-fns-azerbaijani-narrow-months",
    title: "parse could not read the Azerbaijani narrow June and July",
    summary: "`parse` failed on `İ`, the Azerbaijani narrow name of June and July.",
    example:
      "The pattern put a case-sensitivity modifier inside the character class, where it is read as literal characters, and the class never listed `İ`, so the dotted capital the formatter writes matched nothing. The parse table had the same gap.",
    cause: "The fix lists the written letter in both tables.",
    action: "checkAzerbaijaniMonths()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats June and July with the narrow month token in the Azerbaijani locale and parses each text back, recording whether the parse returns the same month. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkAzerbaijaniMonths>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkAzerbaijaniMonths = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { az } = await import("./package/pkgs/core/src/locale/az/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  const text = format(date, "MMMMM", { locale: az });
  try {
    const back = parse(text, "MMMMM", reference, { locale: az });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(5), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/az/_lib/match/index.ts b/pkgs/core/src/locale/az/_lib/match/index.ts
--- a/pkgs/core/src/locale/az/_lib/match/index.ts
+++ b/pkgs/core/src/locale/az/_lib/match/index.ts
@@ -25,7 +25,7 @@
 };
\x20
 const matchMonthPatterns = {
-  narrow: /^[(?-i)yfmaisond]$/i,
+  narrow: /^[yfmaisondİ]$/i,
   abbreviated: /^(Yan|Fev|Mar|Apr|May|İyun|İyul|Avq|Sen|Okt|Noy|Dek)$/i,
   wide: /^(Yanvar|Fevral|Mart|Aprel|May|İyun|İyul|Avgust|Sentyabr|Oktyabr|Noyabr|Dekabr)$/i,
 };
@@ -36,8 +36,8 @@
     /^[(?-i)m]$/i,
     /^[(?-i)a]$/i,
     /^[(?-i)m]$/i,
-    /^[(?-i)i]$/i,
-    /^[(?-i)i]$/i,
+    /^[(?-i)iİ]$/i,
+    /^[(?-i)iİ]$/i,
     /^[(?-i)a]$/i,
     /^[(?-i)s]$/i,
     /^[(?-i)o]$/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/cy/_lib/match/index.ts",
    line: 28,
    project: "date-fns",
    slug: "date-fns-welsh-narrow-months",
    title: "parse could not read the Welsh narrow months",
    summary: "`parse` failed on `Ma` and `Me`, the Welsh narrow names of March and June.",
    example:
      "The pattern tried the single `m` before the longer names, so it consumed one letter and left the rest of the text unread, and the parse table mapped every `m` name to March.",
    cause: "The fix tries the full names first and anchors their parse entries.",
    action: "checkWelshMonths()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats March and June with the narrow month token in the Welsh locale and parses each text back, recording whether the parse returns the same month. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkWelshMonths>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkWelshMonths = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { cy } = await import("./package/pkgs/core/src/locale/cy/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (month) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, month, 1, 12);
  const text = format(date, "MMMMM", { locale: cy });
  try {
    const back = parse(text, "MMMMM", reference, { locale: cy });
    return !Number.isNaN(back.getTime()) && back.getUTCMonth() === month;
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(2), second: parses(5) }));`,
    patch: `diff --git a/pkgs/core/src/locale/cy/_lib/match/index.ts b/pkgs/core/src/locale/cy/_lib/match/index.ts
--- a/pkgs/core/src/locale/cy/_lib/match/index.ts
+++ b/pkgs/core/src/locale/cy/_lib/match/index.ts
@@ -26,24 +26,24 @@
 };
\x20
 const matchMonthPatterns = {
-  narrow: /^(i|ch|m|e|g|a|h|t|rh)/i,
+  narrow: /^(ch|ma|mi|me|md|rh|i|m|e|g|a|h|t)$/i,
   abbreviated: /^(ion|chwe|maw|ebr|mai|meh|gor|aws|med|hyd|tach|rhag)/i,
   wide: /^(ionawr|chwefror|mawrth|ebrill|mai|mehefin|gorffennaf|awst|medi|hydref|tachwedd|rhagfyr)/i,
 };
 const parseMonthPatterns = {
   narrow: [
-    /^i/i,
-    /^ch/i,
-    /^m/i,
-    /^e/i,
-    /^m/i,
-    /^m/i,
-    /^g/i,
-    /^a/i,
-    /^m/i,
-    /^h/i,
-    /^t/i,
-    /^rh/i,
+    /^i$/i,
+    /^ch$/i,
+    /^ma$/i,
+    /^e$/i,
+    /^mi$/i,
+    /^me$/i,
+    /^g$/i,
+    /^a$/i,
+    /^md$/i,
+    /^h$/i,
+    /^t$/i,
+    /^rh$/i,
   ] as const,
   any: [
     /^io/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/ug/_lib/match/index.ts",
    line: 26,
    project: "date-fns",
    slug: "date-fns-uyghur-narrow-months",
    title: "parse could not read the Uyghur narrow June",
    summary: "`parse` failed on `ى`, the Uyghur narrow name of June and July.",
    example:
      "The narrow pattern listed every month letter except `ى`, and the parse table required a zero-width joiner after it that the formatter does not write.",
    cause: "The fix lists the letter and drops the joiner.",
    action: "checkUyghurMonths()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats June and July with the narrow month token in the Uyghur locale and parses each text back, recording whether the parse succeeds. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkUyghurMonths>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkUyghurMonths = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { ug } = await import("./package/pkgs/core/src/locale/ug/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (value) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, value, 1, 12);
  const text = format(date, "MMMMM", { locale: ug });
  try {
    const back = parse(text, "MMMMM", reference, { locale: ug });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(5), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/ug/_lib/match/index.ts b/pkgs/core/src/locale/ug/_lib/match/index.ts
--- a/pkgs/core/src/locale/ug/_lib/match/index.ts
+++ b/pkgs/core/src/locale/ug/_lib/match/index.ts
@@ -25,7 +25,7 @@
\x20
 const matchMonthPatterns = {
   // eslint-disable-next-line no-misleading-character-class
-  narrow: /^[يفمئامئ‍ئاسۆند]/i,
+  narrow: /^[يفمئامئ‍ئاسۆندى]/i,
   abbreviated:
     /^(يانۋار|فېۋىرال|مارت|ئاپرىل|ماي|ئىيۇن|ئىيول|ئاۋغۇست|سىنتەبىر|ئۆكتەبىر|نويابىر|دىكابىر)/i,
   wide: /^(يانۋار|فېۋىرال|مارت|ئاپرىل|ماي|ئىيۇن|ئىيول|ئاۋغۇست|سىنتەبىر|ئۆكتەبىر|نويابىر|دىكابىر)/i,
@@ -37,8 +37,8 @@
     /^م/i,
     /^ا/i,
     /^م/i,
-    /^ى‍/i,
-    /^ى‍/i,
+    /^ى/i,
+    /^ى/i,
     /^ا‍/i,
     /^س/i,
     /^ۆ/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/uz/_lib/match/index.ts",
    line: 27,
    project: "date-fns",
    slug: "date-fns-uzbek-narrow-months",
    title: "parse could not read the Uzbek narrow June",
    summary: "`parse` failed on `I`, the Uzbek narrow name of June and July.",
    example:
      "The narrow pattern listed `y`, `f`, `m`, `a`, `s`, `o`, `n` and `d` but not `i`, so the formatter's `I` matched nothing.",
    cause: "The fix lists the letter.",
    action: "checkUzbekMonths()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats June and July with the narrow month token in the Uzbek locale and parses each text back, recording whether the parse succeeds. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkUzbekMonths>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkUzbekMonths = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { uz } = await import("./package/pkgs/core/src/locale/uz/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (value) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, value, 1, 12);
  const text = format(date, "MMMMM", { locale: uz });
  try {
    const back = parse(text, "MMMMM", reference, { locale: uz });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(5), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/uz/_lib/match/index.ts b/pkgs/core/src/locale/uz/_lib/match/index.ts
--- a/pkgs/core/src/locale/uz/_lib/match/index.ts
+++ b/pkgs/core/src/locale/uz/_lib/match/index.ts
@@ -25,7 +25,7 @@
 };
\x20
 const matchMonthPatterns = {
-  narrow: /^[yfmasond]/i,
+  narrow: /^[yfmasondi]/i,
   abbreviated: /^(yan|fev|mar|apr|may|iyun|iyul|avg|sen|okt|noy|dek)/i,
   wide: /^(yanvar|fevral|mart|aprel|may|iyun|iyul|avgust|sentabr|oktabr|noyabr|dekabr)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/uz/_lib/match/index.ts",
    line: 27,
    project: "date-fns",
    slug: "date-fns-uzbek-narrow-weekdays",
    title: "parse could not read the Uzbek narrow weekdays",
    summary: "`parse` failed on `CH` and `SH`, the Uzbek narrow names of Wednesday and Saturday.",
    example:
      "The narrow pattern was a character class, so it matched only the first letter of the two-letter names and left the rest of the text unread.",
    cause: "The fix matches the full names.",
    action: "checkUzbekDays()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January 3 and January 6 with the narrow day token in the Uzbek locale and parses each text back, recording whether the parse succeeds. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkUzbekDays>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkUzbekDays = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { uz } = await import("./package/pkgs/core/src/locale/uz/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (value) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, 0, value, 12);
  const text = format(date, "EEEEE", { locale: uz });
  try {
    const back = parse(text, "EEEEE", reference, { locale: uz });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(3), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/uz/_lib/match/index.ts b/pkgs/core/src/locale/uz/_lib/match/index.ts
--- a/pkgs/core/src/locale/uz/_lib/match/index.ts
+++ b/pkgs/core/src/locale/uz/_lib/match/index.ts
@@ -61,7 +61,7 @@
 };
\x20
 const matchDayPatterns = {
-  narrow: /^[ydschj]/i,
+  narrow: /^(ch|sh|y|d|s|p|j)/i,
   short: /^(ya|du|se|cho|pa|ju|sha)/i,
   abbreviated: /^(yak|dush|sesh|chor|pay|jum|shan)/i,
   wide: /^(yakshanba|dushanba|seshanba|chorshanba|payshanba|juma|shanba)/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sv/_lib/match/index.ts",
    line: 64,
    project: "date-fns",
    slug: "date-fns-swedish-narrow-weekdays",
    title: "parse could not read the Swedish narrow Tuesday",
    summary: "`parse` failed on `T`, the Swedish narrow name of Tuesday and Thursday.",
    example:
      "The parse table only held the two-letter forms, so the single letter the narrow token writes matched no entry.",
    cause: "The fix maps the narrow letters to their days.",
    action: "checkSwedishDays()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January 2 and January 4 with the narrow day token in the Swedish locale and parses each text back, recording whether the parse succeeds. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkSwedishDays>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkSwedishDays = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sv } = await import("./package/pkgs/core/src/locale/sv/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (value) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, 0, value, 12);
  const text = format(date, "EEEEE", { locale: sv });
  try {
    const back = parse(text, "EEEEE", reference, { locale: sv });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(2), second: parses(4) }));`,
    patch: `diff --git a/pkgs/core/src/locale/sv/_lib/match/index.ts b/pkgs/core/src/locale/sv/_lib/match/index.ts
--- a/pkgs/core/src/locale/sv/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sv/_lib/match/index.ts
@@ -68,6 +68,7 @@
   wide: /^(söndag|måndag|tisdag|onsdag|torsdag|fredag|lördag)/i,
 };
 const parseDayPatterns = {
+  narrow: [/^s/i, /^m/i, /^t/i, /^o/i, /^t/i, /^f/i, /^l/i] as const,
   any: [/^s/i, /^m/i, /^ti/i, /^o/i, /^to/i, /^f/i, /^l/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/km/_lib/match/index.ts",
    line: 63,
    project: "date-fns",
    slug: "date-fns-khmer-narrow-thursday",
    title: "parse could not read the Khmer narrow Thursday",
    summary: "`parse` failed on `ព្រ`, the Khmer narrow name of Thursday.",
    example:
      "The pattern tried `ព` before the longer `ព្រ`, so it consumed one character and left the rest of the text unread, and the parse table mapped `ព` to Wednesday before Thursday's entry was reached.",
    cause: "The fix tries the longer form first and stops `ព` from matching it.",
    action: "checkKhmerDays()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January 3 and January 4 with the narrow day token in the Khmer locale and parses each text back, recording whether the parse returns the same day. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkKhmerDays>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkKhmerDays = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { km } = await import("./package/pkgs/core/src/locale/km/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (value) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, 0, value, 12);
  const text = format(date, "EEEEE", { locale: km });
  try {
    const back = parse(text, "EEEEE", reference, { locale: km });
    return !Number.isNaN(back.getTime()) && back.getUTCDay() === date.getUTCDay();
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(4), second: parses(3) }));`,
    patch: `diff --git a/pkgs/core/src/locale/km/_lib/match/index.ts b/pkgs/core/src/locale/km/_lib/match/index.ts
--- a/pkgs/core/src/locale/km/_lib/match/index.ts
+++ b/pkgs/core/src/locale/km/_lib/match/index.ts
@@ -61,13 +61,13 @@
 };
\x20
 const matchDayPatterns = {
-  narrow: /^(អា|ច|អ|ព|ព្រ|សុ|ស)/i,
+  narrow: /^(អា|ព្រ|សុ|ច|អ|ព|ស)/i,
   short: /^(អា|ច|អ|ព|ព្រ|សុ|ស)/i,
   abbreviated: /^(អា|ច|អ|ព|ព្រ|សុ|ស)/i,
   wide: /^(អាទិត្យ|ចន្ទ|អង្គារ|ពុធ|ព្រហស្បតិ៍|សុក្រ|សៅរ៍)/i,
 };
 const parseDayPatterns = {
-  narrow: [/^អា/i, /^ច/i, /^អ/i, /^ព/i, /^ព្រ/i, /^សុ/i, /^ស/i] as const,
+  narrow: [/^អា/i, /^ច/i, /^អ/i, /^ព(?!្)/i, /^ព្រ/i, /^សុ/i, /^ស/i] as const,
   any: [/^អា/i, /^ច/i, /^អ/i, /^ព/i, /^ព្រ/i, /^សុ/i, /^សៅ/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/mt/_lib/match/index.ts",
    line: 27,
    project: "date-fns",
    slug: "date-fns-maltese-narrow-june",
    title: "parse could not read the Maltese narrow June",
    summary: "`parse` failed on `Ġ`, the Maltese narrow name of June.",
    example:
      "The narrow pattern listed `j`, `f`, `m`, `a`, `g`, `l`, `s`, `o`, `n` and `d` but not `ġ`, so the letter the formatter writes matched nothing.",
    cause: "The fix lists the letter.",
    action: "checkMalteseJune()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats June and July with the narrow month token in the Maltese locale and parses each text back, recording whether the parse succeeds. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkMalteseJune>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkMalteseJune = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { mt } = await import("./package/pkgs/core/src/locale/mt/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (value) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, value, 1, 12);
  const text = format(date, "MMMMM", { locale: mt });
  try {
    const back = parse(text, "MMMMM", reference, { locale: mt });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(5), second: parses(6) }));`,
    patch: `diff --git a/pkgs/core/src/locale/mt/_lib/match/index.ts b/pkgs/core/src/locale/mt/_lib/match/index.ts
--- a/pkgs/core/src/locale/mt/_lib/match/index.ts
+++ b/pkgs/core/src/locale/mt/_lib/match/index.ts
@@ -25,7 +25,7 @@
 };
\x20
 const matchMonthPatterns = {
-  narrow: /^[jfmaglsond]/i,
+  narrow: /^[jfmaglsondġ]/i,
   abbreviated: /^(jan|fra|mar|apr|mej|ġun|lul|aww|set|ott|nov|diċ)/i,
   wide: /^(jannar|frar|marzu|april|mejju|ġunju|lulju|awwissu|settembru|ottubru|novembru|diċembru)/i,
 };
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/gu/_lib/match/index.ts",
    line: 27,
    project: "date-fns",
    slug: "date-fns-gujarati-narrow-months",
    title: "parse could not read the Gujarati narrow months",
    summary: "`parse` failed on `ઓ` and `ડિ`, the Gujarati narrow names of August and December.",
    example:
      "The narrow pattern was a character class, so it matched one character of the multi-character names and left the rest of the text unread.",
    cause: "The fix matches the full names and anchors each parse entry.",
    action: "checkGujaratiMonths()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats August and December with the narrow month token in the Gujarati locale and parses each text back, recording whether the parse succeeds. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkGujaratiMonths>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkGujaratiMonths = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { gu } = await import("./package/pkgs/core/src/locale/gu/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (value) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, value, 1, 12);
  const text = format(date, "MMMMM", { locale: gu });
  try {
    const back = parse(text, "MMMMM", reference, { locale: gu });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(7), second: parses(11) }));`,
    patch: `diff --git a/pkgs/core/src/locale/gu/_lib/match/index.ts b/pkgs/core/src/locale/gu/_lib/match/index.ts
--- a/pkgs/core/src/locale/gu/_lib/match/index.ts
+++ b/pkgs/core/src/locale/gu/_lib/match/index.ts
@@ -26,24 +26,24 @@
\x20
 const matchMonthPatterns = {
   // eslint-disable-next-line no-misleading-character-class
-  narrow: /^[જાફેમાએમેજૂજુઓસઓનડિ]/i,
+  narrow: /^(જા|ફે|મા|મે|જૂ|જુ|ડિ|એ|ઓ|સ|ન)/i,
   abbreviated: /^(જાન્યુ|ફેબ્રુ|માર્ચ|એપ્રિલ|મે|જૂન|જુલાઈ|ઑગસ્ટ|સપ્ટે|ઓક્ટો|નવે|ડિસે)/i,
   wide: /^(જાન્યુઆરી|ફેબ્રુઆરી|માર્ચ|એપ્રિલ|મે|જૂન|જુલાઇ|ઓગસ્ટ|સપ્ટેમ્બર|ઓક્ટોબર|નવેમ્બર|ડિસેમ્બર)/i,
 };
 const parseMonthPatterns = {
   narrow: [
-    /^જા/i,
-    /^ફે/i,
-    /^મા/i,
-    /^એ/i,
-    /^મે/i,
-    /^જૂ/i,
-    /^જુ/i,
-    /^ઑગ/i,
-    /^સ/i,
-    /^ઓક્ટો/i,
-    /^ન/i,
-    /^ડિ/i,
+    /^જા$/i,
+    /^ફે$/i,
+    /^મા$/i,
+    /^એ$/i,
+    /^મે$/i,
+    /^જૂ$/i,
+    /^જુ$/i,
+    /^ઓ$/i,
+    /^સ$/i,
+    /^ઓ$/i,
+    /^ન$/i,
+    /^ડિ$/i,
   ] as const,
   any: [
     /^જા/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/nn/_lib/match/index.ts",
    line: 63,
    project: "date-fns",
    slug: "date-fns-nynorsk-narrow-weekdays",
    title: "parse could not read the Norwegian Nynorsk narrow Tuesday",
    summary: "`parse` failed on `T`, the Norwegian Nynorsk narrow name of Tuesday and Thursday.",
    example:
      "The parse table only held the two-letter forms, so the single letter the narrow token writes matched no entry.",
    cause: "The fix maps the narrow letters to their days.",
    action: "checkNynorskDays()",
    observation: "parsesNarrow",
    actual: false,
    expected: true,
    invariant: "keepsNarrow",
    property:
      "Node formats January 2 and January 4 with the narrow day token in the Norwegian Nynorsk locale and parses each text back, recording whether the parse succeeds. The model checks it, and `keepsNarrow` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesNarrow = FALSE

State 2: <checkNynorskDays>
/\ tested = TRUE
/\ parsesNarrow = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesNarrow = false;

export const checkNynorskDays = () => {
  tested = true;
  parsesNarrow = outputs.first && outputs.second;
};

export const keepsNarrow = () => !tested || parsesNarrow;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { nn } = await import("./package/pkgs/core/src/locale/nn/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (value) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, 0, value, 12);
  const text = format(date, "EEEEE", { locale: nn });
  try {
    const back = parse(text, "EEEEE", reference, { locale: nn });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses(2), second: parses(4) }));`,
    patch: `diff --git a/pkgs/core/src/locale/nn/_lib/match/index.ts b/pkgs/core/src/locale/nn/_lib/match/index.ts
--- a/pkgs/core/src/locale/nn/_lib/match/index.ts
+++ b/pkgs/core/src/locale/nn/_lib/match/index.ts
@@ -67,6 +67,7 @@
   wide: /^(sundag|måndag|tysdag|onsdag|torsdag|fredag|laurdag)/i,
 };
 const parseDayPatterns = {
+  narrow: [/^s/i, /^m/i, /^t/i, /^o/i, /^t/i, /^f/i, /^l/i] as const,
   any: [/^s/i, /^m/i, /^ty/i, /^o/i, /^to/i, /^f/i, /^l/i] as const,
 };
\x20
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/mt/_lib/match/index.ts",
    line: 69,
    project: "date-fns",
    slug: "date-fns-maltese-short-day",
    title: "parse could not read the Maltese short Sunday",
    summary: "`parse` failed on `Ħa`, the Maltese short name of Sunday and Thursday.",
    example:
      "The parse table listed the narrow, abbreviated and wide forms but no short one, so the short token fell back to the longer entries. `Ħa` is a prefix of both `Ħad` and `Ħam` but matches neither on its own.",
    cause: "The fix lists the short forms in the parse table.",
    action: "checkMalteseShortDay()",
    observation: "parsesDay",
    actual: false,
    expected: true,
    invariant: "keepsDay",
    property:
      "Node formats a Sunday and a Thursday with the short day token in the Maltese locale and parses each text back, recording whether both parse. The model checks it, and `keepsDay` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesDay = FALSE

State 2: <checkMalteseShortDay>
/\ tested = TRUE
/\ parsesDay = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesDay = false;

export const checkMalteseShortDay = () => {
  tested = true;
  parsesDay = outputs.sunday && outputs.thursday;
};

export const keepsDay = () => !tested || parsesDay;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { mt } = await import("./package/pkgs/core/src/locale/mt/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (day) => {
  const date = new Date(0);
  date.setUTCFullYear(2024, 0, day, 12);
  try {
    const text = format(date, "EEEEEE", { locale: mt });
    const back = parse(text, "EEEEEE", reference, { locale: mt });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ sunday: parses(7), thursday: parses(11) }));`,
    patch: `diff --git a/pkgs/core/src/locale/mt/_lib/match/index.ts b/pkgs/core/src/locale/mt/_lib/match/index.ts
--- a/pkgs/core/src/locale/mt/_lib/match/index.ts
+++ b/pkgs/core/src/locale/mt/_lib/match/index.ts
@@ -67,6 +67,7 @@
   wide: /^(il-ħadd|it-tnejn|it-tlieta|l-erbgħa|il-ħamis|il-ġimgħa|is-sibt)/i,
 };
 const parseDayPatterns = {
+  short: [/^ħa/i, /^tn/i, /^tl/i, /^er/i, /^ħa/i, /^ġi/i, /^si/i] as const,
   narrow: [/^ħ/i, /^t/i, /^t/i, /^e/i, /^ħ/i, /^ġ/i, /^s/i] as const,
   any: [
     /^(il-)?ħad/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/se/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-sami-noon",
    title: "parse could not read the Northern Sami noon",
    summary: "`parse` failed on `gaskabeaivi` and `gaskabeavvi`, the Northern Sami noon.",
    example:
      "The pattern listed only `gaskabeaivvi`, so the spellings with one or two `v`s that the narrow and wide tokens write matched nothing.",
    cause: "The fix accepts any continuation of the noon word.",
    action: "checkSamiNoon()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats noon with the narrow and the wide token in the Northern Sami locale with the day period token and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkSamiNoon>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkSamiNoon = () => {
  tested = true;
  parsesPeriod = outputs.first && outputs.second;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { se } = await import("./package/pkgs/core/src/locale/se/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (token, hour) => {
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(hour, 30, 0, 0);
  try {
    const text = format(date, token, { locale: se });
    const back = parse(text, token, reference, { locale: se });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses("b", 12), second: parses("bbbb", 12) }));`,
    patch: `diff --git a/pkgs/core/src/locale/se/_lib/match/index.ts b/pkgs/core/src/locale/se/_lib/match/index.ts
--- a/pkgs/core/src/locale/se/_lib/match/index.ts
+++ b/pkgs/core/src/locale/se/_lib/match/index.ts
@@ -73,7 +73,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow:
-    /^(gaskaidja|gaskabeaivvi|(på) (iđđes|maŋŋel gaskabeaivvi|eahkes|ihkku)|[ap])/i,
+    /^(gaskaidja|gaskabea\\w*|(på) (iđđes|maŋŋel gaskabeaivvi|eahkes|ihkku)|[ap])/i,
   any: /^([ap]\\.?\\s?m\\.?|gaskaidja|gaskabeaivvi|(på) (iđđes|maŋŋel gaskabeaivvi|eahkes|ihkku))/i,
 };
 const parseDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/uz/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-uzbek-narrow-noon",
    title: "parse could not read the Uzbek narrow noon",
    summary: "`parse` failed on `p.`, the Uzbek narrow noon.",
    example:
      "The narrow pattern listed `p` without the dot that the formatter writes, so the dot was left unread and the text was rejected.",
    cause: "The fix accepts the dot.",
    action: "checkUzbekNoon()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats noon with the narrow and the wide token in the Uzbek locale with the day period token and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkUzbekNoon>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkUzbekNoon = () => {
  tested = true;
  parsesPeriod = outputs.first && outputs.second;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { uz } = await import("./package/pkgs/core/src/locale/uz/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (token, hour) => {
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(hour, 30, 0, 0);
  try {
    const text = format(date, token, { locale: uz });
    const back = parse(text, token, reference, { locale: uz });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses("bbbbb", 12), second: parses("bbbb", 12) }));`,
    patch: `diff --git a/pkgs/core/src/locale/uz/_lib/match/index.ts b/pkgs/core/src/locale/uz/_lib/match/index.ts
--- a/pkgs/core/src/locale/uz/_lib/match/index.ts
+++ b/pkgs/core/src/locale/uz/_lib/match/index.ts
@@ -72,7 +72,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(a|p|y\\.t|p| (ertalab|tushdan keyin|kechqurun|tun))/i,
+  narrow: /^(a|p\\.?|y\\.t|p\\.?| (ertalab|tushdan keyin|kechqurun|tun))/i,
   any: /^([ap]\\.?\\s?m\\.?|yarim tun|peshin| (ertalab|tushdan keyin|kechqurun|tun))/i,
 };
 const parseDayPeriodPatterns = {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/vi/_lib/match/index.ts",
    line: 102,
    project: "date-fns",
    slug: "date-fns-vietnamese-narrow-periods",
    title: "parse could not read the Vietnamese narrow day periods",
    summary: "`parse` failed on `am` and `tr`, the Vietnamese narrow morning and noon.",
    example:
      "The narrow pattern matched the first letter of `am` and never listed `tr`, so the rest of each text was left unread.",
    cause: "The fix lists the full forms and accepts `tr` in the parse table.",
    action: "checkVietnamesePeriods()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats morning and noon in the Vietnamese locale with the narrow day period token and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkVietnamesePeriods>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkVietnamesePeriods = () => {
  tested = true;
  parsesPeriod = outputs.first && outputs.second;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { vi } = await import("./package/pkgs/core/src/locale/vi/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (token, hour) => {
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(hour, 30, 0, 0);
  try {
    const text = format(date, token, { locale: vi });
    const back = parse(text, token, reference, { locale: vi });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses("bbbbb", 6), second: parses("bbbbb", 12) }));`,
    patch: `diff --git a/pkgs/core/src/locale/vi/_lib/match/index.ts b/pkgs/core/src/locale/vi/_lib/match/index.ts
--- a/pkgs/core/src/locale/vi/_lib/match/index.ts
+++ b/pkgs/core/src/locale/vi/_lib/match/index.ts
@@ -100,7 +100,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(a|p|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
+  narrow: /^(am|pm|tr|a|p|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
   abbreviated: /^(am|pm|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
   wide: /^(ch[^i]*|sa|nửa đêm|trưa|(giờ) (sáng|chiều|tối|đêm))/i,
 };
@@ -109,7 +109,7 @@
     am: /^(a|sa)/i,
     pm: /^(p|ch[^i]*)/i,
     midnight: /nửa đêm/i,
-    noon: /trưa/i,
+    noon: /^tr/i,
     morning: /sáng/i,
     afternoon: /chiều/i,
     evening: /tối/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/sq/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-albanian-midnight-noon",
    title: "parse could not read the Albanian midnight and noon",
    summary: "`parse` failed on `mesnatë` and `d`, the Albanian midnight and narrow noon.",
    example:
      "The midnight name only appeared inside the `në …` group, and the narrow pattern had no entry for the noon letter `d`.",
    cause: "The fix lists the names on their own and matches the noon letter.",
    action: "checkAlbanianPeriods()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats midnight and noon in the Albanian locale with the day period token and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkAlbanianPeriods>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkAlbanianPeriods = () => {
  tested = true;
  parsesPeriod = outputs.first && outputs.second;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { sq } = await import("./package/pkgs/core/src/locale/sq/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (token, hour) => {
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(hour, 30, 0, 0);
  try {
    const text = format(date, token, { locale: sq });
    const back = parse(text, token, reference, { locale: sq });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses("b", 0), second: parses("bbbbb", 12) }));`,
    patch: `diff --git a/pkgs/core/src/locale/sq/_lib/match/index.ts b/pkgs/core/src/locale/sq/_lib/match/index.ts
--- a/pkgs/core/src/locale/sq/_lib/match/index.ts
+++ b/pkgs/core/src/locale/sq/_lib/match/index.ts
@@ -72,15 +72,15 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(p|m|me|në (mëngjes|mbasdite|mbrëmje|mesnatë))/i,
-  any: /^([pm]\\.?\\s?d\\.?|drek|në (mëngjes|mbasdite|mbrëmje|mesnatë))/i,
+  narrow: /^(p|m|d|mesnatë|me|në (mëngjes|mbasdite|mbrëmje|mesnatë))/i,
+  any: /^([pm]\\.?\\s?d\\.?|drek|mesnatë|në (mëngjes|mbasdite|mbrëmje|mesnatë))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
     am: /^p/i,
     pm: /^m/i,
     midnight: /^me/i,
-    noon: /^dr/i,
+    noon: /^d/i,
     morning: /mëngjes/i,
     afternoon: /mbasdite/i,
     evening: /mbrëmje/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/km/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-khmer-midnight",
    title: "parse could not read the Khmer midnight",
    summary: "`parse` failed on the Khmer midnight, which starts with a zero-width space.",
    example:
      "The midnight value begins with a zero-width space that neither the match pattern nor the parse entry allowed, so the text never matched.",
    cause: "The fix allows the zero-width space.",
    action: "checkKhmerMidnight()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats midnight with the abbreviated and the wide token in the Khmer locale with the day period token and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkKhmerMidnight>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkKhmerMidnight = () => {
  tested = true;
  parsesPeriod = outputs.first && outputs.second;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { km } = await import("./package/pkgs/core/src/locale/km/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (token, hour) => {
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(hour, 30, 0, 0);
  try {
    const text = format(date, token, { locale: km });
    const back = parse(text, token, reference, { locale: km });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses("b", 0), second: parses("bbbb", 0) }));`,
    patch: `diff --git a/pkgs/core/src/locale/km/_lib/match/index.ts b/pkgs/core/src/locale/km/_lib/match/index.ts
--- a/pkgs/core/src/locale/km/_lib/match/index.ts
+++ b/pkgs/core/src/locale/km/_lib/match/index.ts
@@ -72,15 +72,15 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(ព្រឹក|ល្ងាច|ពេលព្រឹក|ពេលថ្ងៃត្រង់|ពេលល្ងាច|ពេលរសៀល|ពេលយប់|ពេលកណ្ដាលអធ្រាត្រ)/i,
-  any: /^(ព្រឹក|ល្ងាច|ពេលព្រឹក|ពេលថ្ងៃត្រង់|ពេលល្ងាច|ពេលរសៀល|ពេលយប់|ពេលកណ្ដាលអធ្រាត្រ)/i,
+  narrow: /^\\u200b?(ព្រឹក|ល្ងាច|ពេលព្រឹក|ពេលថ្ងៃត្រង់|ពេលល្ងាច|ពេលរសៀល|ពេលយប់|ពេលកណ្ដាលអធ្រាត្រ)/i,
+  any: /^\\u200b?(ព្រឹក|ល្ងាច|ពេលព្រឹក|ពេលថ្ងៃត្រង់|ពេលល្ងាច|ពេលរសៀល|ពេលយប់|ពេលកណ្ដាលអធ្រាត្រ)/i,
 };
\x20
 const parseDayPeriodPatterns = {
   any: {
     am: /^ព្រឹក/i,
     pm: /^ល្ងាច/i,
-    midnight: /^ពេលកណ្ដាលអធ្រាត្រ/i,
+    midnight: /^\\u200b?ពេលកណ្ដាលអធ្រាត្រ/i,
     noon: /^ពេលថ្ងៃត្រង់/i,
     morning: /ពេលព្រឹក/i,
     afternoon: /ពេលរសៀល/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/oc/_lib/match/index.ts",
    line: 78,
    project: "date-fns",
    slug: "date-fns-occitan-midnight-noon",
    title: "parse could not read the Occitan midnight and noon",
    summary: "`parse` failed on `mièjanuèch` and `miègjorn`, the Occitan midnight and noon.",
    example:
      "The pattern only allowed the words inside a `del …` group and never listed the two names on their own.",
    cause: "The fix lists them.",
    action: "checkOccitanPeriods()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats midnight and noon in the Occitan locale with the day period token and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkOccitanPeriods>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkOccitanPeriods = () => {
  tested = true;
  parsesPeriod = outputs.first && outputs.second;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { oc } = await import("./package/pkgs/core/src/locale/oc/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (token, hour) => {
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(hour, 30, 0, 0);
  try {
    const text = format(date, token, { locale: oc });
    const back = parse(text, token, reference, { locale: oc });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses("b", 0), second: parses("b", 12) }));`,
    patch: `diff --git a/pkgs/core/src/locale/oc/_lib/match/index.ts b/pkgs/core/src/locale/oc/_lib/match/index.ts
--- a/pkgs/core/src/locale/oc/_lib/match/index.ts
+++ b/pkgs/core/src/locale/oc/_lib/match/index.ts
@@ -76,7 +76,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  any: /(^(a\\.?m|p\\.?m))|(ante meridiem|post meridiem)|((del |de la |de l’)(matin|aprèp-miègjorn|vèspre|ser|nuèch))/i,
+  any: /(^(a\\.?m|p\\.?m))|(ante meridiem|post meridiem)|mièjanuèch|miègjorn|((del |de la |de l’)(matin|aprèp-miègjorn|vèspre|ser|nuèch))/i,
 };
 const parseDayPeriodPatterns = {
   any: {
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/lb/_lib/match/index.ts",
    line: 73,
    project: "date-fns",
    slug: "date-fns-luxembourgish-narrow-pm",
    title: "parse could not read the Luxembourgish narrow afternoon",
    summary: "`parse` failed on `nom.`, the Luxembourgish narrow afternoon.",
    example: "The narrow pattern expected the `ë` in `nomë`, while the formatter writes `nom.`.",
    cause: "The fix makes the `ë` optional.",
    action: "checkLuxembourgishPm()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats midnight and afternoon in the Luxembourgish locale with the narrow day period token and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkLuxembourgishPm>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkLuxembourgishPm = () => {
  tested = true;
  parsesPeriod = outputs.first && outputs.second;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { lb } = await import("./package/pkgs/core/src/locale/lb/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (token, hour) => {
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(hour, 30, 0, 0);
  try {
    const text = format(date, token, { locale: lb });
    const back = parse(text, token, reference, { locale: lb });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses("bbbbb", 0), second: parses("bbbbb", 15) }));`,
    patch: `diff --git a/pkgs/core/src/locale/lb/_lib/match/index.ts b/pkgs/core/src/locale/lb/_lib/match/index.ts
--- a/pkgs/core/src/locale/lb/_lib/match/index.ts
+++ b/pkgs/core/src/locale/lb/_lib/match/index.ts
@@ -71,7 +71,7 @@
 };
\x20
 const matchDayPeriodPatterns = {
-  narrow: /^(mo\\.?|nomë\\.?|Mëtternuecht|mëttes|moies|nomëttes|owes|nuets)/i,
+  narrow: /^(mo\\.?|nom[ëe]?\\.?|Mëtternuecht|mëttes|moies|nomëttes|owes|nuets)/i,
   abbreviated:
     /^(moi\\.?|nomët\\.?|Mëtternuecht|mëttes|moies|nomëttes|owes|nuets)/i,
   wide: /^(moies|nomëttes|Mëtternuecht|mëttes|moies|nomëttes|owes|nuets)/i,
`,
  },
  {
    name: "date-fns",
    version: "4.4.0",
    file: "pkgs/core/src/locale/it/_lib/match/index.ts",
    line: 74,
    project: "date-fns",
    slug: "date-fns-italian-narrow-pm",
    title: "parse could not read the Italian narrow afternoon",
    summary: "`parse` failed on `p.`, the Italian narrow afternoon.",
    example: "The narrow pattern listed `p` without the dot that the formatter writes.",
    cause: "The fix accepts the dot.",
    action: "checkItalianPm()",
    observation: "parsesPeriod",
    actual: false,
    expected: true,
    invariant: "keepsPeriod",
    property:
      "Node formats midnight and afternoon in the Italian locale with the narrow day period token and parses each text back, recording whether both parse. The model checks it, and `keepsPeriod` requires both.",
    trace: String.raw`/\ tested = FALSE
/\ parsesPeriod = FALSE

State 2: <checkItalianPm>
/\ tested = TRUE
/\ parsesPeriod = FALSE`,
    states: 2,
    model: `import { outputs } from "./outputs.ts";

let tested = false;
let parsesPeriod = false;

export const checkItalianPm = () => {
  tested = true;
  parsesPeriod = outputs.first && outputs.second;
};

export const keepsPeriod = () => !tested || parsesPeriod;`,
    record: `const { format } = await import("./package/pkgs/core/src/format/index.ts");
const { parse } = await import("./package/pkgs/core/src/parse/index.ts");
const { it } = await import("./package/pkgs/core/src/locale/it/index.ts");

const reference = new Date(0);
reference.setUTCFullYear(2000, 0, 1, 12);
const parses = (token, hour) => {
  const date = new Date(0);
  date.setUTCFullYear(2023, 5, 15);
  date.setUTCHours(hour, 30, 0, 0);
  try {
    const text = format(date, token, { locale: it });
    const back = parse(text, token, reference, { locale: it });
    return !Number.isNaN(back.getTime());
  } catch {
    return false;
  }
};
console.log(JSON.stringify({ first: parses("bbbbb", 0), second: parses("bbbbb", 15) }));`,
    patch: `diff --git a/pkgs/core/src/locale/it/_lib/match/index.ts b/pkgs/core/src/locale/it/_lib/match/index.ts
--- a/pkgs/core/src/locale/it/_lib/match/index.ts
+++ b/pkgs/core/src/locale/it/_lib/match/index.ts
@@ -73,7 +73,7 @@
\x20
 const matchDayPeriodPatterns = {
   narrow:
-    /^(a|m\\.|p|mezzanotte|mezzogiorno|(di|del) (mattina|pomeriggio|sera|notte))/i,
+    /^(a|m\\.|p\\.?|mezzanotte|mezzogiorno|(di|del) (mattina|pomeriggio|sera|notte))/i,
   any: /^([ap]\\.?\\s?m\\.?|mezzanotte|mezzogiorno|(di|del) (mattina|pomeriggio|sera|notte))/i,
 };
 const parseDayPeriodPatterns = {
`,
  },
];
