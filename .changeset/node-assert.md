---
"tla": patch
---

Runs `node:assert` and `node:assert/strict` from Node's own source: `assert`, `ok`, `equal`, `strictEqual`, `fail`, `match`, `ifError`, `throws`, `rejects`, their negations and `AssertionError`. The check used to stop at each of them. It still stops by name at the deep comparisons, and where a program reads a message that Node writes, such as "Expected values to be strictly equal".
