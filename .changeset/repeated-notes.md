---
"tla": patch
---

Fix a check that has to compile the program again to run a Node module, such as `node:util`. It printed one note twice and left out the note of the export that used the module first.
