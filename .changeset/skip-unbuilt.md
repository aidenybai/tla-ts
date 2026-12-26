---
"tla": patch
---

Skip a function that reads the program's state when tla-ts can't build any value for one of its parameters, and check the others. Before, the whole check stopped with exit 75.
