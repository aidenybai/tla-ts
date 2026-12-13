export const NPM_STUDIES = [
  {
    name: "eventemitter3",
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
    model: `import { isExists } from "./package/pkgs/core/src/isExists/index.ts";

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
    isBundled: true,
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
    isBundled: true,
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
    invariant: "keepsYear",
    property:
      "`start` moves June 15 to the start of the month or year. It tries years 1, 99 and 100. `keepsYear` compares the year before and after each call.",
    trace: String.raw`State 1: <Initial predicate>
/\ before = 0
/\ after = 0

State 2: <start(1,"year")>
/\ before = 1
/\ after = 1901`,
    states: 4,
    isBundled: true,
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
    file: "_createRound.js",
    line: 26,
    project: "Lodash",
    title: "Rounding a large integer returned NaN in Lodash",
    summary: "`round(1e308, 1)` returned `NaN` because shifting the decimal point overflowed.",
    example:
      "Lodash shifts the decimal point before rounding. For `round(1e308, 1)`, JavaScript read the shifted value `1e309` as `Infinity`. Shifting back produced the string `Infinitye-1`, which converts to `NaN`.",
    cause:
      "An integer already has no fractional part. The shared rounding function returns it unchanged when the caller asks for decimal places.",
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
`,
  },
  {
    name: "split2",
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
      "Node writes `ab` or `abc`, then ends the stream with or without a newline. It records the four results in `outputs.ts`. TLA-ts checks those results because it can't run Node streams directly. `skipsOverflow` requires the reader to receive `ab` and discard `abc` in either case.",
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
      "Node runs `shallow()` on four pairs of `URLSearchParams` and records the results in `outputs.ts`. The second query can change the first tag or move `page=1` to the front. `comparesAllTags` requires the result to change only when the tag changes.",
    trace: String.raw`State 1: <Initial predicate>
/\ isEqual = FALSE
/\ hasSameTags = FALSE

State 2: <compare("two",FALSE)>
/\ isEqual = TRUE
/\ hasSameTags = FALSE`,
    states: 2,
    isBundled: true,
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
    isBundled: true,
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
    isBundled: true,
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
];
