---
"tla": patch
---

Code that a module builds from text no longer sees the variables of that module, as in Node. This happened where the module reached the `Function` constructor without its name, such as `[].filter.constructor("return count")`. A check could report a false error, or pass where Node throws a `ReferenceError`.
