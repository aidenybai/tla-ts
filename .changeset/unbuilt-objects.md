---
"tla": patch
---

`tla` now prints a line for a file where it calls functions with objects but can't build some of them, because it can't list the arguments of the constructors that make them. A throw or a violation that needs such an object stays unseen.
