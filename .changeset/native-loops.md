---
"tla": patch
---

Models run faster when a function has a `for`, `while` or `do` loop, a `switch`, or a local variable that it assigns more than once. Three examples with 5,461 states each take about 1 s of CPU time instead of 3 s (#2828).

A model whose function declares a `using` variable with an object that has no `Symbol.dispose` method no longer passes. Node throws a `TypeError` there.
