---
"tla": patch
---

Refuses a program that uses a name starting with `$tla`, which tla-ts keeps for its own helpers. `tla tlapm` could prove false claims about such a program. A program's own `$tlaEq` replaced the function that `TLA.eq` calls, and `tla tlapm` didn't read what other functions with such a name do.

Valid programs that use such a name are refused too. Rename it, for example from `$tlaStep` to `step`.
