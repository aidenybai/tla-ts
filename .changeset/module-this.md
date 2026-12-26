---
"tla": patch
---

A check of an ES module now reads a top-level `this` as `undefined`, and no longer finds the module's own functions and variables on `globalThis`. Before, a check could report a violation that Node never reaches, or miss one that it does.
