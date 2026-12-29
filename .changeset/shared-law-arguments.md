---
"tla": patch
---

Checks a law, and a contract of a function that the file doesn't export, with one object as two arguments. Before, `TLA.forall((left: Key, right: Key) => left !== right)` passed without a line, though it is false for `(key, key)`. Where tla-ts can't pass one object, a line names the law and the two parameters.
