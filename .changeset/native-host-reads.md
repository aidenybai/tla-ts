---
"tla": patch
---

Stops a check where `bind` reads a function's length or name made from `Math.random`, or a proxy trap compares such a value with a frozen property. Before, the check went on with a length of 0 or an empty name, or took the two values as different.
