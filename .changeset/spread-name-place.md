---
"tla": patch
---

Prints the error of an undeclared function that a spread calls, as in `{ first: 1, ...missing() }` or `[1, ...missing()]`, with the line and column that Node prints. Before, the check ended with exit code 75.
