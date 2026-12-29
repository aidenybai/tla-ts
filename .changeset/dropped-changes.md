---
"tla": patch
---

Prints a line when a `TLA.invariant` calls code that changes the state, as in `open.clear(); return open.size === 0;`. The check drops such a change, so the rule can hold where the program's own state breaks it.
