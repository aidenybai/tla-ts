---
"tla": patch
---

Fixes a false "either undefined or not an operator" error. It came from a function in an instantiated module, such as `[i \in S |-> Lib!Up(i)]`, whose body calls an operator of another instance.
