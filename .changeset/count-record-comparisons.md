---
"tla": patch
---

`-coverage` now shows the same costs as TLC for a filtered set that mixes records with functions, such as `{[a |-> 1], [i \in {"a"} |-> 0]}`. Before, tla-ts missed some of the comparisons that TLC counts.
