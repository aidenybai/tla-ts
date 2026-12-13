# Pending next() calls hung in SolidJS

Two pending `next()` calls on a `from()` iterator left the first promise hanging after the source closed.

## The bug

`from(source)` returns an async iterable over a subscription. Its iterator stored one waiting `next()` call. A second call replaced the first call's resolver.

When the source completed, errored or closed, the first promise never settled. Owner disposal had the same leak.

## The model

The model bundles the real `from.ts`. `finish` makes one to three `next()` calls, then completes, errors or returns, which makes nine cases. `terminalSourceSettlesAllPulls` counts the promises that settled after two microtask checkpoints. The listing leaves out the bundle.

```ts
let started = false;
let checked = false;
let actual = 0;
let expected = 0;

export function finish(count: 1 | 2 | 3, kind: "complete" | "error" | "return"): void {
  if (started) return;
  started = true;
  void (async () => {
    // SolidFrom is the bundled from.ts.
    let complete: () => void;
    let error: (e: unknown) => void;
    const it = SolidFrom.from((_next, e, c) => {
      complete = c;
      error = e;
    })[Symbol.asyncIterator]();
    let settled = 0;
    for (let i = 0; i < count; i++) {
      it.next().then(
        () => {
          settled++;
        },
        () => {
          settled++;
        },
      );
    }
    if (kind === "complete") complete();
    else if (kind === "error") error("source failed");
    else it.return();
    await Promise.resolve();
    await Promise.resolve();
    actual = settled;
    expected = count;
    checked = true;
  })();
}

export function terminalSourceSettlesAllPulls(): boolean {
  return !checked || actual === expected;
}
```

## What TLA-ts found

`npx tla -deadlock` on the code before the fix (trimmed):

```text
Error: Invariant terminalSourceSettlesAllPulls is violated.

State 1: <Initial predicate>
/\ started = FALSE
/\ checked = FALSE
/\ actual = 0
/\ expected = 0

State 2: <finish(2,"error")>
/\ started = TRUE
/\ checked = TRUE
/\ actual = 1
/\ expected = 2
```

Two calls were waiting when the source errored, and one settled. After the fix, the same model checks all 4 distinct states and finds no violation.

## The fix

The iterator now keeps every waiting call, in the order they arrived. Each value goes to the oldest call, and every remaining call settles when the source ends. The [pull request](https://github.com/aidenybai/solid/pull/1) also adds tests.

```diff
--- a/packages/signals/src/from.ts
+++ b/packages/signals/src/from.ts
@@ -166,10 +166,10 @@ export function from<T>(source: FromSource<T>): AsyncIterable<T> {
       let done = false;
       let failed = false;
       let failure: unknown;
-      let waiting: {
+      const waiting = new Set<{
         resolve(r: IteratorResult<T>): void;
         reject(e: unknown): void;
-      } | null = null;
+      }>();
       let unsubscribe: (() => void) | null = null;
       let closed = false;
       let queued = false;
@@ -188,19 +188,17 @@ export function from<T>(source: FromSource<T>): AsyncIterable<T> {
         } catch {}
       };
       const settle = () => {
-        if (!waiting) return;
-        const w = waiting;
-        if (has) {
-          waiting = null;
-          has = false;
-          w.resolve({ value: latest as T, done: false });
-        } else if (failed) {
-          waiting = null;
-          failed = false;
-          w.reject(failure);
-        } else if (done) {
-          waiting = null;
-          w.resolve({ value: undefined, done: true });
+        for (const w of waiting) {
+          if (has) {
+            has = false;
+            w.resolve({ value: latest as T, done: false });
+          } else if (failed) {
+            failed = false;
+            w.reject(failure);
+          } else if (done) {
+            w.resolve(DONE);
+          } else break;
+          waiting.delete(w);
         }
       };

@@ -209,7 +207,7 @@ export function from<T>(source: FromSource<T>): AsyncIterable<T> {
           if (done) return;
           latest = value;
           has = true;
-          if (waiting && !queued) {
+          if (waiting.size && !queued) {
             queued = true;
             queueMicrotask(() => {
               queued = false;
@@ -246,11 +244,10 @@ export function from<T>(source: FromSource<T>): AsyncIterable<T> {
       const finish = (): IteratorResult<T> => {
         close();
         has = false;
-        if (waiting) {
-          const w = waiting;
-          waiting = null;
-          w.resolve(DONE);
-        }
+        failed = false;
+        failure = undefined;
+        for (const w of waiting) w.resolve(DONE);
+        waiting.clear();
         return DONE;
       };

@@ -272,7 +269,7 @@ export function from<T>(source: FromSource<T>): AsyncIterable<T> {
           }
           if (done) return Promise.resolve({ value: undefined, done: true });
           return new Promise((resolve, reject) => {
-            waiting = { resolve, reject };
+            waiting.add({ resolve, reject });
           });
         },
         return(): Promise<IteratorResult<T>> {
```
