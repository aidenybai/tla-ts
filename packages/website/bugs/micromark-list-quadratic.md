# `micromark` copies and rescans nested list event slices quadratically

Nested list markers such as `+ + + ... x` make `micromark` 4.0.2 and 4.0.3 copy and scan a growing event slice for every closing list. A compact input of 4,000 markers takes about 897 ms.

## The bug

During compilation, `micromark/lib/compile.js:281` calls `prepareList(events.slice(listStack.pop(), index))` when a list ends. Each nested list ends at a later `index` while its opener is farther out, so each slice is larger than the last. `prepareList` (`compile.js:332`) then walks the entire slice. The repeated copies and scans make the work quadratic in nesting depth:

```console
$ node audit/repro/micromark-list-quadratic.mjs
nested-list markers=2000: 177.9 ms, output=43999 bytes
nested-list markers=4000: 897.4 ms, output=87999 bytes
nested-list markers=8000: 2758.5 ms, output=175999 bytes
```

Measured with `micromark@4.0.3` on Node v26.13.1. These are one machine's numbers. A second run on Node 24.18.1 measured 275, 1210 and 4658 ms for 2000, 4000 and 8000 markers. The growth of about 4x per doubling reproduces, the absolute numbers do not. The input is `"+ ".repeat(n) + "x"`; 4,000 markers is 8,001 characters and takes about 897 ms, and doubling again takes about 2.8 s. Untrusted markdown with deep list nesting can consume seconds of CPU and allocate many temporary event arrays.

## The model

The model imports `micromark@4.0.3` and counts the events that `Array.prototype.slice` copies while it parses `"+ ".repeat(n) + "x"`. `parse` picks 16, 32 or 64 markers and parses that input and one twice as long. The invariant: doubling the markers at most doubles the copied events.

```ts
import { micromark } from "./node_modules/micromark/index.js";

let tested = false;
let markers = 0;
let copiedEvents = 0;
let copiedEventsAtDouble = 0;

const countCopiedEvents = (count: number) => {
  const slice = Array.prototype.slice;
  let copied = 0;
  Array.prototype.slice = function (this: unknown[], start?: number, end?: number) {
    const result = slice.call(this, start, end);
    const first = result[0];
    if (Array.isArray(first) && (first[0] === "enter" || first[0] === "exit"))
      copied += result.length;
    return result;
  };
  micromark("+ ".repeat(count) + "x");
  Array.prototype.slice = slice;
  return copied;
};

export function parse(count: 16 | 32 | 64): void {
  if (tested) return;
  markers = count;
  copiedEvents = countCopiedEvents(count);
  copiedEventsAtDouble = countCopiedEvents(count * 2);
  tested = true;
}

export function doublingMarkersAtMostDoublesCopies(): boolean {
  return !tested || copiedEventsAtDouble <= 2 * copiedEvents;
}
```

## What TLA-ts found

```text
Error: Invariant doublingMarkersAtMostDoublesCopies is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ markers = 0
/\ copiedEvents = 0
/\ copiedEventsAtDouble = 0

State 2: <parse(16)>
/\ tested = TRUE
/\ markers = 16
/\ copiedEvents = 1726
/\ copiedEventsAtDouble = 5454
```

## The fix

Replace the per-list slice copy and rescan with a single pass that keeps active container state on a stack. Each event updates the innermost list once, so loose-list detection is linear and produces the same HTML. Total parse time stays super-linear at very deep nesting because of the tokenizer. The same change is needed in `dev/lib/compile.js`.

```diff
--- a/lib/compile.js
+++ b/lib/compile.js
@@ -256,8 +256,8 @@
   function compile(events) {
     let index = -1;
     let start = 0;
-    /** @type {Array<number>} */
-    const listStack = [];
+    /** @type {Array<{token: Token, loose: boolean, atMarker: boolean | undefined} | undefined>} */
+    const containerStack = [];
     // As definitions can come after references, we need to figure out the media
     // (urls and titles) defined by them before handling the references.
     // So, we do sort of what HTML does: put metadata at the start (in head), and
@@ -274,11 +274,40 @@
       }

       // Preprocess lists to infer whether the list is loose or not.
-      if (events[index][1].type === "listOrdered" || events[index][1].type === "listUnordered") {
+      if (events[index][1]._container) {
         if (events[index][0] === 'enter') {
-          listStack.push(index);
+          const parent = containerStack[containerStack.length - 1];
+          if (parent) parent.atMarker = undefined;
+          const token = events[index][1];
+          containerStack.push(token.type === "listOrdered" || token.type === "listUnordered" ? {token, loose: false, atMarker: undefined} : undefined);
         } else {
-          prepareList(events.slice(listStack.pop(), index));
+          const frame = containerStack.pop();
+          if (frame) frame.token._loose = frame.loose;
+          const parent = containerStack[containerStack.length - 1];
+          if (parent) parent.atMarker = undefined;
+        }
+      } else if (containerStack.length > 0) {
+        const frame = containerStack[containerStack.length - 1];
+        if (frame) {
+          switch (events[index][1].type) {
+            case "listItemPrefix": {
+              if (events[index][0] === 'exit') frame.atMarker = true;
+              break;
+            }
+            case "linePrefix": {
+              break;
+            }
+            case "lineEndingBlank": {
+              if (events[index][0] === 'enter') {
+                if (frame.atMarker) frame.atMarker = undefined;
+                else frame.loose = true;
+              }
+              break;
+            }
+            default: {
+              frame.atMarker = undefined;
+            }
+          }
         }
       }

@@ -324,64 +353,6 @@
   }

   /**
-   * Figure out whether lists are loose or not.
-   *
-   * @param {ReadonlyArray<Event>} slice
-   * @returns {undefined}
-   */
-  function prepareList(slice) {
-    const length = slice.length;
-    let index = 0; // Skip open.
-    let containerBalance = 0;
-    let loose = false;
-    /** @type {boolean | undefined} */
-    let atMarker;
-    while (++index < length) {
-      const event = slice[index];
-      if (event[1]._container) {
-        atMarker = undefined;
-        if (event[0] === 'enter') {
-          containerBalance++;
-        } else {
-          containerBalance--;
-        }
-      } else {
-        switch (event[1].type) {
-          case "listItemPrefix":
-            {
-              if (event[0] === 'exit') {
-                atMarker = true;
-              }
-              break;
-            }
-          case "linePrefix":
-            {
-              // Ignore
-
-              break;
-            }
-          case "lineEndingBlank":
-            {
-              if (event[0] === 'enter' && !containerBalance) {
-                if (atMarker) {
-                  atMarker = undefined;
-                } else {
-                  loose = true;
-                }
-              }
-              break;
-            }
-          default:
-            {
-              atMarker = undefined;
-            }
-        }
-      }
-    }
-    slice[0][1]._loose = loose;
-  }
-
-  /**
    * @type {CompileContext['setData']}
    */
   function setData(key, value) {
```
