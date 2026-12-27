---
"tla": patch
---

Gives `setTimeout` and `setImmediate` their `util.promisify.custom` property, as Node does. Reading it gave `undefined` in a program that didn't use `util.promisify`.
