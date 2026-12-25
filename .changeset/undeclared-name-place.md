---
"tla": patch
---

An error for an undeclared name now shows the same line and column as Node does in object literals, templates, spreads, class fields and assignments, where the run ended with exit code 75, and in arrow functions and loop conditions, where the column could be wrong.
