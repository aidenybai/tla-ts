---
"tla": patch
---

tla-ts now builds arguments with a default export that is a function without a name, or a class. Before, a check passed when only such a function built the value that breaks an invariant. A check that needed an object of the class stopped with `default is not defined`.
