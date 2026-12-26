---
"tla": patch
---

Leaves unused library code out of a check when a CommonJS package has the word `with`, `eval` or `import(` only in a comment or a string. Before, one such word made the check compile every library in full. A check of a schema parsed with `valibot` beside `encodeurl` runs about a third fewer instructions.
