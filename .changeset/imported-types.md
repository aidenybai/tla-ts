---
"tla": patch
---

`tla tlapm` knows the types inside a file that another file imports or re-exports. It used to lose the type of a parameter in a nested `TLA.forall` there, so it refused or couldn't prove a true law.
