# EdgeRuntime injects host-realm primitives and lets guest code escape to host command execution

`edge-runtime@4.0.1`, `@edge-runtime/vm@5.0.0`, `@edge-runtime/primitives@6.0.0`, and the legacy `@vercel/edge-runtime@0.12.4` / `@vercel/edge-vm@0.12.4` disable string code generation in a Node `vm` context to isolate guest JavaScript, then inject host-realm functions and constructors directly into the guest global. Guest code runs `await fetch.constructor("return process")()` to obtain the host `process`, read host files, and execute host commands; the legacy package also exposes host `Function` directly.

## The bug

The package documentation presents `EdgeRuntime.evaluate()` as running arbitrary code isolated inside a VM context. The context is created with string code generation disabled by default (`packages/vm/src/vm.ts:25-34`):

```ts
const context = createContext(
  {},
  {
    name: "Edge Runtime",
    codeGeneration: options.codeGeneration ?? {
      strings: false,
      wasm: true,
    },
  },
);
```

That restriction blocks `eval()` and `Function()` created inside the guest realm, but `addPrimitives(context)` in `packages/vm/src/edge-vm.ts:323-345` injects host-realm values directly:

```ts
defineProperty(context, 'Symbol', { value: Symbol })
defineProperty(context, 'clearInterval', { value: clearInterval })
defineProperty(context, 'clearTimeout', { value: clearTimeout })
defineProperty(context, 'queueMicrotask', { value: queueMicrotask })
...
defineProperties(context, {
  exports: loadPrimitives({
    ...transferables,
    WeakRef: runInContext(`WeakRef`, context),
  }),
  enumerable: ['crypto'],
  nonenumerable: ['Crypto', 'CryptoKey', 'SubtleCrypto', 'fetch', 'File', 'FormData', 'Headers', 'Request', 'Response', ...],
})
```

`loadPrimitives` runs in the host realm (`@edge-runtime/primitives/dist/load.js:18546-18551`), and `defineProperties` (`packages/vm/src/edge-vm.ts:417-444`) assigns `options.exports[property]` into the guest context without wrapping. `fetch` is therefore a host-realm `async function`, and its `.constructor` is the host realm's `AsyncFunction` constructor. Calling that constructor compiles the supplied body in the host realm, bypassing the guest's `codeGeneration: { strings: false }` setting and returning the host `process` object inside a Promise. From there, host `process.getBuiltinModule(...)` yields `fs`, `child_process`, and the rest of Node.

The legacy `@vercel/edge-runtime@0.12.4` / `@vercel/edge-vm@0.12.4` packages also assign the host realm `Function` constructor into the guest context (`@vercel/edge-primitives/dist/index.js:26650-26688,26729`), so `Function("return process")()` works directly without going through `fetch`.

The repro uses the latest npm releases, reads a host-only secret file, and runs `id -un` via host `child_process`:

```console
$ EDGE_RUNTIME_DIR=… node audit/repro/edge-runtime-vm-escape.mjs
=== edge-runtime@4.0.1 (EdgeRuntime)
eval("1"): EvalError: Code generation from strings disallowed for this context
secret: HOST-SECRET-9f3a7c2b
marker: ubuntu
=== @edge-runtime/vm@5.0.0 (EdgeVM)
eval("1"): EvalError: Code generation from strings disallowed for this context
secret: HOST-SECRET-9f3a7c2b
marker: ubuntu
=== @vercel/edge-runtime@0.12.4 (EdgeRuntime)
eval("1"): EvalError: Code generation from strings disallowed for this context
secret: HOST-SECRET-9f3a7c2b
marker: ubuntu
=== @vercel/edge-vm@0.12.4 (EdgeVM)
eval("1"): EvalError: Code generation from strings disallowed for this context
secret: HOST-SECRET-9f3a7c2b
marker: ubuntu
@vercel/edge-runtime direct Function("return process")() secret: HOST-SECRET-9f3a7c2b
```

`edge-runtime@4.0.1` and `@edge-runtime/vm@5.0.0` are the latest npm releases as of 2026-12-18; OSV returned `{}` for all six packages, no matching advisory was found, and upstream `vercel/edge-runtime` main HEAD `0f5504b606` still injects host primitives.

CVSS 3.1 when a network service evaluates untrusted JavaScript through this documented VM boundary: `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**, matching the published scoring for sandbox escapes such as `GHSA-6mpw-63xj-mghh` and `GHSA-pq68-rvw4-xp4r`. Scope is changed because the guest escapes its VM component into the host Node.js process. `S:U` caps the score at 9.8; requiring an authenticated caller (`PR:L`) gives 9.9, and evaluating only trusted code lowers the impact score.

## The model

Guest code stays inside the VM realm. The invariant: a guest expression cannot obtain the host `process`.

```ts
let tested = false;
let hostConstructorExposed = false;
let hostProcessReached = false;

export function evaluate(expression: string): void {
  if (tested) return;
  hostConstructorExposed = true;
  hostProcessReached = expression === "fetch.constructor";
  tested = true;
}

export function guestIsIsolated(): boolean {
  return !tested || !hostConstructorExposed || !hostProcessReached;
}
```

## What TLA-ts found

```text
Error: Invariant guestIsIsolated is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ hostConstructorExposed = FALSE
/\ hostProcessReached = FALSE

State 2: <evaluate("fetch.constructor")>
/\ tested = TRUE
/\ hostConstructorExposed = TRUE
/\ hostProcessReached = TRUE
```

## The fix

Do not expose host-realm callables or objects directly to the guest. Create guest-realm wrappers inside the context and keep the host values in closures, so guest code never reaches the host `Function` constructor, and load legacy primitives from guest-realm source. The patch shows the required boundary for `defineProperties`; the same membrane must cover values returned by wrapped calls:

```diff
--- a/packages/vm/src/edge-vm.ts
+++ b/packages/vm/src/edge-vm.ts
@@ -323,1 +323,19 @@ function addPrimitives(context: VMContext) {
   defineProperty(context, 'self', { enumerable: true, value: context })
+  const wrapHost = runInContext(
+    `(bridge) => {
+      const cache = new WeakMap()
+      const wrap = (value) => {
+        if (value === null || (typeof value !== 'object' && typeof value !== 'function')) return value
+        if (cache.has(value)) return cache.get(value)
+        const proxy = new Proxy(function () {}, {
+          apply: (_target, self, args) => wrap(bridge.invoke(value, self, args)),
+          construct: (_target, args) => wrap(bridge.construct(value, args)),
+          get: (_target, key) => key === 'constructor' ? wrap : wrap(bridge.get(value, key)),
+        })
+        cache.set(value, proxy)
+        return proxy
+      }
+      return wrap
+    }`,
+    context,
+  )
@@ -428,4 +446,4 @@ function defineProperties(
     defineProperty(context, property, {
       enumerable: true,
-      value: options.exports[property],
+      value: wrapHost(options.exports[property]),
     })
```
