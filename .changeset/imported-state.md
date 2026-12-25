---
"tla": patch
---

Finds bugs in an exported function that changes or reads state only through a file it imports. Before, tla-ts could call such a function in the first state only, and report no error for a program that breaks later.
