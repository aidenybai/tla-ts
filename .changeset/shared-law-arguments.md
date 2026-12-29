---
"tla": patch
---

Checks a law, and a contract of a function that the file doesn't export, with one object as two arguments. Before, `TLA.forall((left: Key, right: Key) => left !== right)` passed without a line, though it is false for `(key, key)`. Where tla-ts doesn't pass one object as two values that a law or contract takes, a line names both.
