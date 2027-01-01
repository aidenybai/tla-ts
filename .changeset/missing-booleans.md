---
"tla": patch
---

`tla tlapm` no longer proves a false claim about a boolean that is `undefined`, such as `!!flags[0] === flags[0]` for an empty array. It took the result of `&&`, `||` and `!!` for a boolean.
