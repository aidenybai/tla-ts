---
"tla": patch
---

Prints an error that the engine throws in an imported file, such as a call of `undefined`, as Node does, with the file's line and exit code 1. Before, the run ended with exit code 75 and no line.
