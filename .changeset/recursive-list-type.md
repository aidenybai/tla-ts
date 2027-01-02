---
"tla": patch
---

`tla tlapm`, `prove()` and contract files no longer crash on a type that holds a list of itself, such as `interface Tree { children: Tree[] }`. They stopped with `RangeError: Maximum call stack size exceeded`. `tla tlapm` now proves contracts on such arguments.
