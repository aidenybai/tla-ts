---
"tla": patch
---

Fixes a false proof about an index or a length that is a BigInt. JavaScript throws a TypeError for `[1].at(0n)` and `new ArrayBuffer(1n)`, but `tla tlapm` converted the BigInt to a number, so it proved that they don't throw.
