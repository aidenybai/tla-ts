---
"tla": patch
---

`tla tlapm` and `prove()` no longer drop a possible invariant without a word. When a file has a law or a contract, they leave out an export that they can't model. If that export writes `count`, then `export const isLow = (): any => count < 2` looked as if it always held, and disappeared from the proof. Now they say that they can't tell whether `isLow` is an invariant.
