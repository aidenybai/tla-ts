---
"tla": patch
---

Runs a JavaScript function in place of a TLA+ operator. Export `Step` from `Cart.override.js` beside `Cart.tla`, or return it from the new `loadFunctions` option of `check()`. Before, only a Java class that returned a constant could replace an operator.
