---
"tla": patch
---

Refuses a rule that assigns the state itself, such as `TLA.invariant(() => (count = 2) < 3)`. The check dropped the assignment and passed, so `=` in place of `===` could hide a broken invariant. A rule can still call a function that changes the state.
