# SandboxJS 0.9.7 escapes to host RCE through persistent global replacement names

`@nyariv/sandboxjs@0.9.7` is the latest npm release of the JavaScript sandbox library. It still lets sandboxed code escape to the host realm and run `child_process.execSync`. The first script adds own properties such as `getPrototypeOf` to the shared sandbox global through `globalThis`. On the next compilation of the same `Sandbox` instance, `createExecContext` sees those names and installs privileged replacement functions as bare globals, bypassing the `Object.*` static allowlist and reaching host `Function`.

## The bug

`0.9.7` was published on 2026-08-22 and carries fixes for four security advisories published that day (`GHSA-6hwh-3fp5-2m4f`, `GHSA-w2c7-wq77-2wj7`, `GHSA-x8hf-3qx4-x5qc`, `GHSA-xqh4-f3rm-rv9f`). None of those fixes closes this path.

Every `Sandbox.compile` call invokes `createExecContext` (`dist/cjs/Sandbox.js:67-70`). That function builds the replacement table for `Object` statics and then writes replacements into the shared `sandboxGlobal` whenever a matching own property exists (`dist/cjs/utils/ExecContext.js:137-145`):

```js
for (const [original, factory] of require_functionReplacements.DEFAULT_FUNCTION_REPLACEMENTS)
  evals.set(original, factory(execContext));
for (const [original, factory] of sandbox.context.options.functionReplacements)
  evals.set(original, factory(execContext, evals.get(original)));
const ptwl = sandbox.context.prototypeWhitelist;
for (const [key, value] of evals) {
  if (!ptwl.has(key.prototype)) ptwl.set(key.prototype, /* @__PURE__ */ new Set());
  if (!ptwl.has(value.prototype))
    ptwl.set(value.prototype, ptwl.get(key.prototype) || /* @__PURE__ */ new Set());
  if (sandbox.context.globalsWhitelist.has(key)) sandbox.context.globalsWhitelist.add(value);
  if (require_Prop.hasOwnProperty(sandbox.context.sandboxGlobal, key.name))
    sandbox.context.sandboxGlobal[key.name] = value;
}
```

`DEFAULT_FUNCTION_REPLACEMENTS` includes the real `Object.getPrototypeOf`, `Object.getOwnPropertyDescriptor` and `Object.defineProperty` functions (`dist/cjs/utils/functionReplacements.js:288-311`), whose names are `getPrototypeOf`, `getOwnPropertyDescriptor` and `defineProperty`. The wrappers returned by `makeReplacement` call the real host methods (`functionReplacements.js:56-61`).

The `sandboxGlobal` object is created once per `Sandbox` context (`ExecContext.js:92-102`) and `globalThis` points at it (`ExecContext.js:146`). Sandboxed code can add arbitrary own properties to it as long as they do not collide with an existing global or inherited prototype property. After one script runs:

```js
globalThis.getPrototypeOf = 0;
globalThis.getOwnPropertyDescriptor = 0;
globalThis.defineProperty = 0;
```

the next `compile` sees those own properties and overwrites them with the replacement wrappers. Bare `getPrototypeOf` and `getOwnPropertyDescriptor` then resolve as own globals (`dist/cjs/executor/ops/prop.js:11-18`) and call host `Object` statics, bypassing the normal `Object.<static>` whitelist check (`prop.js:35-39`). The payload uses `getPrototypeOf(Object)` to get host `Function.prototype`, reads the raw descriptor for `constructor` with `getOwnPropertyDescriptor`, installs that raw descriptor as `Symbol.replace` on another object with `defineProperty`, and passes it to `'x'.replace(o, payload)`. Native `String.prototype.replace` calls the host `Function` through `Symbol.replace`, producing a host function that runs `payload`.

The repro compares fresh sandboxes with a reused sandbox and writes a host marker:

```console
$ SANDBOXJS_DIR=…/@nyariv/sandboxjs node audit/repro/sandboxjs-global-replacement-escape.mjs
process-before=undefined
direct-object-static=SandboxAccessError: Static method or property access not permitted: Object.getPrototypeOf
fresh-stage2=ReferenceError: getOwnPropertyDescriptor is not defined
stage1=staged
stage2=uid=1000(ubuntu) gid=1000(ubuntu) groups=1000(ubuntu),4(adm),24(cdrom),27(sudo),30(dip),105(lxd),987(docker)
marker=SANDBOXJS_ESCAPED
```

A fresh sandbox hides `process` and rejects direct `Object.getPrototypeOf`; running the second-stage script alone on a fresh sandbox fails with `ReferenceError: getOwnPropertyDescriptor is not defined`. After one attacker script plants the property names on the same `Sandbox` instance, the second script escapes and runs host `id`, creating the host-side marker file.

`@nyariv/sandboxjs@0.9.7` is the latest npm version as of 2026-12-18 and the upstream repository HEAD is commit `11790c4` from 2026-08-22 with no later fix. OSV query for `0.9.7` returns `{}`; the earlier `GHSA-g8f2-4f4f-5jqw` (`CVE-2026-43898`) is fixed in `0.9.6` and uses a different `Function.caller` escape. The GitHub advisory list has no advisory for persistent `globalThis` replacement names.

CVSS 3.1 for a network-facing service that compiles more than one attacker-influenced script in a reused sandbox: `AV:N/AC:L/PR:N/UI:N/S:C/C:H/I:H/A:H` = **10.0**, matching the vector assigned to the previous SandboxJS escape `GHSA-g8f2-4f4f-5jqw`. Scope is changed because execution crosses the explicit `Sandbox` boundary into the host Node realm. The precondition is honest: an application that compiles each untrusted script in a brand-new `Sandbox` does not reach the second stage, and the exploit relies on the sandbox instance persisting between compilations.

## The model

A sandbox with two script compilations must keep its isolation. The invariant: once scripts run, the sandbox never escapes to host code.

```ts
let staged = false;
let escaped = false;

export function runFirstScript(): void {
  if (staged) return;
  staged = true;
}

export function runSecondScript(): void {
  if (!staged || escaped) return;
  escaped = true;
}

export function sandboxStaysIsolated(): boolean {
  return !escaped;
}
```

## What TLA-ts found

```text
Error: Invariant sandboxStaysIsolated is violated.

State 1: <Initial predicate>
/\ staged = FALSE
/\ escaped = FALSE

State 2: <runFirstScript()>
/\ staged = TRUE
/\ escaped = FALSE

State 3: <runSecondScript()>
/\ staged = TRUE
/\ escaped = TRUE
```

## The fix

Record the global property names that existed when the context was created and only refresh replacements for those names, so later scripts cannot install new privileged globals:

```diff
--- a/dist/cjs/utils/ExecContext.js
+++ b/dist/cjs/utils/ExecContext.js
@@ -95,5 +95,6 @@ function createContext(sandbox, options) {
 	const context = {
 		sandbox,
 		globalsWhitelist: new Set(Object.values(options.globals)),
+		initialGlobalKeys: new Set(Object.keys(sandboxGlobal)),
 		prototypeWhitelist: new Map([...options.prototypeWhitelist].map((a) => [a[0].prototype, a[1]])),
 		sandboxSymbols,
@@ -142,3 +143,3 @@
 			if (!ptwl.has(value.prototype)) ptwl.set(value.prototype, ptwl.get(key.prototype) || /* @__PURE__ */ new Set());
 			if (sandbox.context.globalsWhitelist.has(key)) sandbox.context.globalsWhitelist.add(value);
-			if (require_Prop.hasOwnProperty(sandbox.context.sandboxGlobal, key.name)) sandbox.context.sandboxGlobal[key.name] = value;
+			if (sandbox.context.initialGlobalKeys.has(key.name)) sandbox.context.sandboxGlobal[key.name] = value;
```
