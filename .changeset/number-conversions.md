---
"tla": patch
---

Fixes two false proofs about a conversion to a number that throws. `tla tlapm` proved `Math.max(1n as unknown as number) === 1`, but JavaScript throws a TypeError for a BigInt there. It now throws in `Math.max`, `Math.min`, `Math.trunc`, `Math.floor`, `Math.ceil`, `Math.round`, `Math.abs`, `isNaN`, `isFinite` and for the result of a comparison function of `sort`. A symbol on the left of an operator such as `-` now throws before the right side converts, so its `valueOf` doesn't run.
