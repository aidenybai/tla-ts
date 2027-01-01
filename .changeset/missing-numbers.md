---
"tla": patch
---

`tla tlapm` no longer proves a false claim about a number that is `NaN`, such as `items[0] + 1 === items[0] + 1` for an empty array or `count % 0 === count % 0`. It took every number for an integer.
