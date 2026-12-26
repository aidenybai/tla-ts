---
"tla": patch
---

Checks of code that uses `Buffer` run faster. The step engine now runs the reads of a Buffer's memory itself, where it handed each one to the evaluator before.
