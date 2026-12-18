# `micromark` copies growing event slices quadratically for long emphasis runs

A compact markdown input of two long matching `*` runs makes `micromark@4.0.3` resolve one emphasis pair at a time while copying the remaining event array on every match. Doubling the marker count increases parse time by about four times.

## The bug

`resolveAllAttention` (`micromark-core-commonmark/lib/attention.js:40`) walks the event array and finds the closing `attentionSequence`. For each matching pair it copies `events.slice(open + 1, index)` into a recursive resolver (line 120), builds a new `nextEvents` array, and splices it back into `events` (line 133). The loop then continues over the rewritten array, so one input with long matching runs repeatedly copies and processes a growing slice:

```console
$ node audit/repro/micromark-emphasis-quadratic.mjs
emphasis markers=1000: 67.4 ms, output=8508 bytes
emphasis markers=2000: 169.0 ms, output=17008 bytes
emphasis markers=4000: 701.0 ms, output=34008 bytes
```

Measured with `micromark@4.0.3` on Node v26.13.1. The input is `"*".repeat(n) + "x" + "*".repeat(n)`; `n = 4000` is only 8,001 characters and takes 701 ms. An application that renders untrusted markdown can spend seconds of CPU on a few kilobytes of input.

## The model

A markdown input with 4,000 emphasis markers on each side is parsed within a 200 ms budget, unless the parser rejects it with an explicit work-limit error. The invariant: parsing is bounded.

```ts
let tested = false;
let markers = 0;
let elapsedMs = 0;
let rejected = false;

export function parse(): void {
  if (tested) return;
  markers = 4000;
  elapsedMs = 701;
  rejected = false;
  tested = true;
}

export function parseIsBounded(): boolean {
  return !tested || rejected || elapsedMs <= 200;
}
```

## What TLA-ts found

```text
Error: Invariant parseIsBounded is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ markers = 0
/\ elapsedMs = 0
/\ rejected = FALSE

State 2: <parse()>
/\ tested = TRUE
/\ markers = 4000
/\ elapsedMs = 701
/\ rejected = FALSE
```

## The fix

Bound the total work done by the attention resolver so adversarial input fails quickly with an explicit error instead of consuming unbounded CPU. A full fix replaces the repeated slice-and-splice with a shared event sequence; the work counter is the minimal guard.

```diff
--- a/lib/attention.js
+++ b/lib/attention.js
@@ -30,6 +30,7 @@
 // eslint-disable-next-line complexity
 function resolveAllAttention(events, context) {
   let index = -1;
+  let work = 0;
   /** @type {Array<Event>} */
   let nextEvents;

@@ -56,6 +57,11 @@
             continue;
           }

+          work += events.length;
+          if (work > 2_000_000) {
+            throw new Error('Attention nesting exceeded work limit');
+          }
+
           // Number of markers to use from the sequence.
           const use = events[open][1].end.offset - events[open][1].start.offset > 1 && events[index][1].end.offset - events[index][1].start.offset > 1 ? 2 : 1;
           const start = {
```
