---
"tla": patch
---

Fixes a wrong state count for a function expression with its own name, such as `const count = function step() { … step() … }`. Where the module had another function `step`, the check called that one.
