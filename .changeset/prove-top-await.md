---
"tla": patch
---

`tla tlapm` now proves a program that uses `await` at its top level. It still refuses an `await` at the top level of a module that the program imports.
