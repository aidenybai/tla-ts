---
"tla": patch
---

`tla tlapm` no longer tells a prover without integer arithmetic, such as Zipperposition, that every value above 0 is at least 1. It now says so only for integers, since it's false for `1/2`.
