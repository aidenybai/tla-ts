# protobufjs 8.8.1 option paths traverse inherited Object.prototype members and mutate shared built-in functions

`protobufjs@8.8.1` (latest npm release, published 2026-10-11) lets a dot-separated option path in an untrusted `.proto` schema walk through inherited `Object.prototype` properties in `util.setProperty()`. The helper rejects only `__proto__`, `prototype` and `constructor`, then reads `dst[part]` without checking whether it is an own property. A path such as `(foo).toString.injected` therefore descends into the shared built-in `Object.prototype.toString` function object and writes `injected` onto it. A second path, `(foo).hasOwnProperty.call`, resolves the inherited function and replaces `Object.prototype.hasOwnProperty.call` with an array, breaking every later `Object.prototype.hasOwnProperty.call(...)` in the Node process, including subsequent `protobuf.parse()` calls. Two open upstream pull requests add an own-property check, but the bug remains unpatched in `8.8.1` and on `master`.

## The bug

In a fresh install of `protobufjs@8.8.1`, `src/util.js:224-251` implements `util.setProperty` by recursively reading `dst[part]` and writing back to `dst[part]`:

```js
util.setProperty = function setProperty(dst, path, value, ifNotSet) {
    function setProp(dst, path, value) {
        var part = path.shift();
        if (util.isUnsafeProperty(part))
            return dst;
        if (path.length > 0) {
            dst[part] = setProp(dst[part] || {}, path, value);
        } else {
            var prevValue = dst[part];
            if (prevValue && ifNotSet)
                return dst;
            if (prevValue)
                value = [].concat(prevValue).concat(value);
            dst[part] = value;
        }
        return dst;
    }
```

For `.proto` text, `src/parse.js:805` calls `setParsedOption`, which reaches `src/parse.js:911-913`; `src/object.js:313-335` passes the attacker-controlled `propName` to `util.setProperty` at lines 330 and 334, and `src/object.js:288-294` does the same for `features.*` option names. The same code is present in `dist/protobuf.js:8352`.

Because `dst` is a plain object, `dst["toString"]` resolves to the shared built-in function object `Object.prototype.toString`. With a multi-segment path, `setProp` recurses into that function object and assigns own properties onto it. With a leaf segment naming an inherited method, `prevValue = dst[part]` resolves the inherited value and `[].concat(prevValue).concat(value)` stores an array. Both mutations are visible to every module in the process.

A fresh exact install (`protobufjs@8.8.1`) was served on non-loopback `172.31.2.11:39637`. The server returned two `.proto` payloads to the same process over HTTP; the first was parsed before shutting down the server, and the second was parsed after the server closed. Payload A, `syntax = "proto2"; message TestA { option (foo).toString.injected = "x"; }`, added `injected` onto `Object.prototype.toString`. Payload B, `syntax = "proto2"; message TestB { option (foo).hasOwnProperty.call = "x"; }`, replaced `Object.prototype.hasOwnProperty.call` with an array and made both a direct call and a subsequent `protobuf.parse()` throw `TypeError: Object.prototype.hasOwnProperty.call is not a function`:

```console
$ PROTOBUFJS_NODE_MODULES=…/node_modules node audit/repro/protobufjs-util-setproperty-inherited-write.mjs
protobufjs=8.8.1 listening=http://172.31.2.11:39637
server request GET /evil-a.proto from=172.31.2.11
server request GET /evil-b.proto from=172.31.2.11
serverClosed=true
A before Object.prototype.toString.injected=undefined
A after Object.prototype.toString.injected=x
A own prop on built-in Object.prototype.toString=true
B before typeof Object.prototype.hasOwnProperty.call=function
B after typeof Object.prototype.hasOwnProperty.call=object
B after Array.isArray(Object.prototype.hasOwnProperty.call)=true
B direct hasOwnProperty.call threw: TypeError: Object.prototype.hasOwnProperty.call is not a function
B subsequent protobuf.parse threw: TypeError: Object.prototype.hasOwnProperty.call is not a function
```

An exact-version OSV query for `protobufjs@8.8.1` returned `{}`. The package has a separate OSV record, `CVE-2026-144580`, for digit-leading field names causing generated-code `SyntaxError`; that is a different bug whose GIT-only range does not match this npm version. Upstream `master` `src/util.js:224-251` and `package.json` still report `8.8.1` and contain the same unguarded code as of 2026-12-19. Open PRs `#2457` (opened 2026-11-17, "Only descend into own properties in util.setProperty") and `#2472` (opened 2026-12-05, "Don't write through inherited properties in util.setProperty") both add an own-property check before reading or descending, but neither is merged and no newer npm release exists.

Preconditions: an application parses attacker-influenced `.proto` schema text with `protobuf.parse()` or `protobuf.load()` (for example a schema upload, multi-tenant API, build service, or untrusted repository). The attacker must control an option path in that schema. Impact: persistent global mutation of shared built-in function objects and process-wide denial of service when a commonly called built-in method such as `Object.prototype.hasOwnProperty.call` becomes non-callable; any subsequent code relying on the mutated method fails. The proof did not establish remote code execution or confidentiality loss, so the honest CVSS 3.1 vector is **8.1** (`AV:N/AC:L/PR:N/UI:N/S:U/C:N/I:L/A:H`). If schemas are trusted developer-only input, impact is lower. The proof process exited normally after printing; port `39637` was verified closed.

## The model

Parsing an untrusted schema option must not modify shared global built-ins visible to other code. The invariant: parsing leaves `Object.prototype.hasOwnProperty.call` usable for the rest of the process.

```ts
let untrustedSchemaAccepted = false;
let optionPathNamesInheritedMember = false;
let inheritedBuiltinVisited = false;
let sharedBuiltinFunctionMutated = false;
let otherCodeCallsMutatedBuiltin = false;
let processWideTypeError = false;

export function acceptUntrustedProtoSchema(): void {
  if (untrustedSchemaAccepted) return;
  untrustedSchemaAccepted = true;
}

export function craftOptionPathWithInheritedMember(): void {
  if (!untrustedSchemaAccepted || optionPathNamesInheritedMember) return;
  optionPathNamesInheritedMember = true;
}

export function descendIntoInheritedProperty(): void {
  if (!optionPathNamesInheritedMember || inheritedBuiltinVisited) return;
  inheritedBuiltinVisited = true;
}

export function writeOntoSharedBuiltinFunction(): void {
  if (!inheritedBuiltinVisited || sharedBuiltinFunctionMutated) return;
  sharedBuiltinFunctionMutated = true;
}

export function callHasOwnPropertyDotCall(): void {
  if (!sharedBuiltinFunctionMutated || otherCodeCallsMutatedBuiltin) return;
  otherCodeCallsMutatedBuiltin = true;
}

export function throwTypeErrorAcrossProcess(): void {
  if (!otherCodeCallsMutatedBuiltin || processWideTypeError) return;
  processWideTypeError = true;
}

export function parsingSchemaLeavesGlobalsIntact(): boolean {
  return !processWideTypeError;
}
```

## What TLA-ts found

```text
Error: Invariant parsingSchemaLeavesGlobalsIntact is violated.

State 1: <Initial predicate>
/\ untrustedSchemaAccepted = FALSE
/\ optionPathNamesInheritedMember = FALSE
/\ inheritedBuiltinVisited = FALSE
/\ sharedBuiltinFunctionMutated = FALSE
/\ otherCodeCallsMutatedBuiltin = FALSE
/\ processWideTypeError = FALSE

State 2: <acceptUntrustedProtoSchema>
/\ untrustedSchemaAccepted = TRUE
/\ optionPathNamesInheritedMember = FALSE
/\ inheritedBuiltinVisited = FALSE
/\ sharedBuiltinFunctionMutated = FALSE
/\ otherCodeCallsMutatedBuiltin = FALSE
/\ processWideTypeError = FALSE

State 3: <craftOptionPathWithInheritedMember>
/\ untrustedSchemaAccepted = TRUE
/\ optionPathNamesInheritedMember = TRUE
/\ inheritedBuiltinVisited = FALSE
/\ sharedBuiltinFunctionMutated = FALSE
/\ otherCodeCallsMutatedBuiltin = FALSE
/\ processWideTypeError = FALSE

State 4: <descendIntoInheritedProperty>
/\ untrustedSchemaAccepted = TRUE
/\ optionPathNamesInheritedMember = TRUE
/\ inheritedBuiltinVisited = TRUE
/\ sharedBuiltinFunctionMutated = FALSE
/\ otherCodeCallsMutatedBuiltin = FALSE
/\ processWideTypeError = FALSE

State 5: <writeOntoSharedBuiltinFunction>
/\ untrustedSchemaAccepted = TRUE
/\ optionPathNamesInheritedMember = TRUE
/\ inheritedBuiltinVisited = TRUE
/\ sharedBuiltinFunctionMutated = TRUE
/\ otherCodeCallsMutatedBuiltin = FALSE
/\ processWideTypeError = FALSE

State 6: <callHasOwnPropertyDotCall>
/\ untrustedSchemaAccepted = TRUE
/\ optionPathNamesInheritedMember = TRUE
/\ inheritedBuiltinVisited = TRUE
/\ sharedBuiltinFunctionMutated = TRUE
/\ otherCodeCallsMutatedBuiltin = TRUE
/\ processWideTypeError = FALSE

State 7: <throwTypeErrorAcrossProcess>
/\ untrustedSchemaAccepted = TRUE
/\ optionPathNamesInheritedMember = TRUE
/\ inheritedBuiltinVisited = TRUE
/\ sharedBuiltinFunctionMutated = TRUE
/\ otherCodeCallsMutatedBuiltin = TRUE
/\ processWideTypeError = TRUE
```

## The fix

Both open upstream pull requests confine option-path traversal to own properties. The core change proposed by PR `#2472`:

```diff
diff --git a/src/util.js b/src/util.js
index a1298ecb6..38fcfbca3 100644
--- a/src/util.js
+++ b/src/util.js
@@ -226,10 +226,15 @@ util.setProperty = function setProperty(dst, path, value, ifNotSet) {
         var part = path.shift();
         if (util.isUnsafeProperty(part))
             return dst;
+        // Only ever look at own properties, so that a path segment naming an
+        // inherited member (toString, hasOwnProperty, ...) cannot be traversed
+        // into or concatenated with.
+        var prevValue = Object.prototype.hasOwnProperty.call(dst, part)
+            ? dst[part]
+            : undefined;
         if (path.length > 0) {
-            dst[part] = setProp(dst[part] || {}, path, value);
+            dst[part] = setProp(prevValue || {}, path, value);
         } else {
-            var prevValue = dst[part];
             if (prevValue && ifNotSet)
                 return dst;
             if (prevValue)
```
