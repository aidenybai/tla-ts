# A memo kept a stale resource error in Solid 1.x

After a failed fetch, a memo over `createResource` kept showing the old error while the next fetch ran. This is Solid 1.x (solid-js 1.9.21). Solid 2 has no `createResource`.

## The bug

`createResource` stores the last error in a signal and the fetch in flight in a plain variable, `pr`. Its read function throws the error only when no fetch is in flight:

```ts
if (err !== undefined && !pr) throw err;
```

When a fetch fails, a memo that reads the resource catches the error. When the source changes or you call `refetch`, the resource starts a new fetch and sets `pr`. Neither the value signal nor the error signal changes, so the memo doesn't run again. It shows the old error until the new fetch settles, while a direct read of the resource returns the pending value.

## The model

The model imports Solid 1.x's real `src/index.ts`, unchanged. It derives the fetcher from its type, `(source) => Promise<T>`: each call opens a request, and `settle` resolves or rejects any open request, in any order. `set` and `refetch` start fetches, up to four moves in all. `viewIsCurrent` says a memo over the resource must show what a direct read returns.

```ts
import { createMemo, createResource, createRoot, createSignal } from "./src/index.ts";

interface Request {
  resolve: (value: number) => void;
  reject: (error: Error) => void;
  isSettled: boolean;
}

const requests: Request[] = [];
let moves = 0;
const [source, setSource] = createSignal<number | null>(0);
let resource: () => number | undefined = () => undefined;
let refetchResource = () => {};
let view = () => "";

const describe = () => {
  try {
    return `value ${resource()}`;
  } catch (error) {
    return `error ${(error as Error).message}`;
  }
};

createRoot(() => {
  const [read, actions] = createResource(
    source,
    () =>
      new Promise<number>((resolve, reject) => {
        requests.push({ resolve, reject, isSettled: false });
      }),
  );
  resource = read;
  refetchResource = () => void actions.refetch();
  view = createMemo(describe);
});

export const set = (value: 0 | 1 | 2) => {
  if (moves === 4) return;
  moves += 1;
  setSource(value === 2 ? null : value);
};

export const refetch = () => {
  if (moves === 4) return;
  moves += 1;
  refetchResource();
};

export const settle = (index: 0 | 1 | 2, isError: boolean) => {
  const request = requests[index];
  if (!request || request.isSettled) return;
  request.isSettled = true;
  if (isError) request.reject(new Error("offline"));
  else request.resolve(index);
};

export const viewIsCurrent = () => view() === describe();
```

## What TLA-ts found

The fix is proposed. Branch 1.x still has both checks. `npx tla` on the code before the proposed fix (trimmed):

```text
Error: Invariant viewIsCurrent is violated.

State 1: <Initial predicate>
/\ requests = << [reject |-> [function |-> ""], resolve |-> [function |-> ""], isSettled |-> FALSE] >>
/\ moves = 0

State 2: <settle(0,TRUE)>
/\ requests = << [reject |-> [function |-> ""], resolve |-> [function |-> ""], isSettled |-> TRUE] >>
/\ moves = 0

State 3: <set(1)>
/\ requests = << [reject |-> [function |-> ""], resolve |-> [function |-> ""], isSettled |-> TRUE], [reject |-> [function |-> ""], resolve |-> [function |-> ""], isSettled |-> FALSE] >>
/\ moves = 1
```

The first fetch fails, and the memo shows `error offline`. Then the source changes to 1, and a second fetch starts. The memo still shows `error offline`, while a direct read returns `value undefined`. After the proposed fix, the same model checks all 5,434 distinct states and finds no violation.

## The fix

While an error is stored, the read function now also reads `track`. `load` already triggers `track` each time a fetch starts, so a memo that caught the error runs again and sees the new fetch. The `latest` getter had the same check and gets the same fix.

```diff
--- a/packages/solid/src/reactive/signal.ts
+++ b/packages/solid/src/reactive/signal.ts
@@ -685,7 +685,10 @@
     const c = SuspenseContext && useContext(SuspenseContext),
       v = value(),
       err = error();
-    if (err !== undefined && !pr) throw err;
+    if (err !== undefined) {
+      track();
+      if (!pr) throw err;
+    }
     if (Listener && !Listener.user && c) {
       createComputed(() => {
         track();
@@ -761,7 +764,10 @@
       get() {
         if (!resolved) return read();
         const err = error();
-        if (err && !pr) throw err;
+        if (err) {
+          track();
+          if (!pr) throw err;
+        }
         return value();
       }
     }
```
