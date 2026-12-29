---
"tla": patch
---

Refuses a program that uses a name starting with `$tla`, which tla-ts keeps for its own helpers. `tla tlapm` didn't read what a function with such a name does, so it could prove a false claim. A program's own `$tlaEq` even replaced the one that `TLA.eq` calls. `tla` stopped with a syntax error if the name was already taken.
