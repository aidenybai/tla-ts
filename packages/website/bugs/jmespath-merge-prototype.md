# `jmespath` `merge` turns a JSON `__proto__` key into the result's prototype

`jmespath@0.16.0` merges objects with `for...in` and assigns `merged[key] = current[key]`. When untrusted JSON has an own `__proto__` property, that assignment invokes the prototype setter, so the returned object inherits attacker fields that are absent from its own keys. Field lookup uses `value[node.name]`, so the inherited fields are also visible to JMESPath expressions.

## The bug

`_functionMerge` (`jmespath.js:1396`) copies every enumerable key into a plain object:

```js
_functionMerge: function(resolvedArgs) {
  var merged = {};
  for (var i = 0; i < resolvedArgs.length; i++) {
    var current = resolvedArgs[i];
    for (var key in current) {
      merged[key] = current[key];
    }
  }
  return merged;
}
```

`JSON.parse('{"__proto__":{"role":"admin"},"name":"u"}')` creates `__proto__` as an own data property. The `for...in` loop yields it, and `merged["__proto__"] = current["__proto__"]` replaces `merged`'s prototype. The returned object has only `name` in `Object.keys`, but `role` resolves through the attacker-controlled prototype. The field visitor at `jmespath.js:874` uses `field = value[node.name]`, which reads inherited properties too, including `constructor` on an ordinary object:

```console
$ node audit/repro/jmespath-merge-prototype.mjs
input own keys        => ["__proto__","name"]
input role            => null
merged own keys       => ["name"]
merged role           => admin
merged prototype role => admin
constructor lookup    => function
constructor name      => Object
```

Measured with `jmespath@0.16.0` on Node v26.13.1. The pollution is limited to the returned object's prototype, not `Object.prototype`, but an application that merges untrusted JSON through `merge(@)` and then checks a field such as `role` or `isAdmin` can accept a value the input never had as an own property.

## The model

An object with its own `__proto__` is merged into a plain object. The invariant: a role visible on the merged object is an own role.

```ts
let tested = false;
let ownRole = false;
let visibleRole = "";

export function merge(): void {
  if (tested) return;
  ownRole = false;
  visibleRole = "admin";
  tested = true;
}

export function mergedRoleIsOwn(): boolean {
  return !tested || visibleRole === "" || ownRole;
}
```

## What TLA-ts found

```text
Error: Invariant mergedRoleIsOwn is violated.

State 1: <Initial predicate>
/\ tested = FALSE
/\ ownRole = FALSE
/\ visibleRole = ""

State 2: <merge()>
/\ tested = TRUE
/\ ownRole = FALSE
/\ visibleRole = "admin"
```

## The fix

Check own properties during the copy and define them instead of assigning through the prototype setter. The field lookup also checks own properties so expressions cannot read inherited names such as `constructor`.

```diff
--- a/jmespath.js
+++ b/jmespath.js
@@ -871,7 +871,9 @@
           switch (node.type) {
             case "Field":
               if (value !== null && isObject(value)) {
-                  field = value[node.name];
+                  field = Object.prototype.hasOwnProperty.call(value, node.name)
+                      ? value[node.name]
+                      : undefined;
                   if (field === undefined) {
                       return null;
                   } else {
@@ -1398,7 +1400,14 @@
       for (var i = 0; i < resolvedArgs.length; i++) {
         var current = resolvedArgs[i];
         for (var key in current) {
-          merged[key] = current[key];
+          if (Object.prototype.hasOwnProperty.call(current, key)) {
+            Object.defineProperty(merged, key, {
+              value: current[key],
+              enumerable: true,
+              writable: true,
+              configurable: true,
+            });
+          }
         }
       }
       return merged;
```
