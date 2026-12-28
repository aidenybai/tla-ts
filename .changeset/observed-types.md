---
"tla": patch
---

Compares a recorded trace with the values that a TypeScript program holds. Before, `--trace` accepted the number `1.5` where the program held the string `"1.5"`, and an array or an object where it held a string that looks like it.
