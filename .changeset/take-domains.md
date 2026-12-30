---
"tla": patch
---

Fixes a `TAKE` step with several variables on a goal with nested quantifiers. `TAKE a \in A, b \in B` on `\A a \in A : \A b \in B : R(a, b)` asked `tla tlapm` to prove `A \subseteq B`, so a correct proof failed. If a definition held the inner quantifier, the run ended with an error. After a `TAKE` or `HAVE` step that doesn't fit the goal, the later steps now keep the goal.
