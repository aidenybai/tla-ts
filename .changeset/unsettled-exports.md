---
"tla": patch
---

`tla tlapm` and `prove()` no longer pass a false invariant whose state a left-out export writes. When a file has a law or a contract, they leave out an export that they can't model, such as one with an `unknown` parameter. If that export writes `count`, then `export const isLow = (one: number): boolean => count < 2` was proved, and `export const isLow = (): any => count < 2` disappeared from the proof. Now they refuse the first, and say that they can't tell whether the second is an invariant. A left-out export that only reads `count` no longer stops the proof.
