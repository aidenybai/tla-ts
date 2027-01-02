---
"tla": patch
---

`tla tlapm` no longer proves that sets are equal when their conditions swap two bound variables, such as `{x \in {5} : a < b} = {x \in {5} : b < a}`. The SMT input gave both sets the same symbol.
