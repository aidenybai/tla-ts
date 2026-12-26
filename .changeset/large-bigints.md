---
"tla": patch
---

Fixes a wrong `RangeError` for large BigInts. `2n ** 1000001n` and `0n << 2n ** 70n` threw in a check, though Node computes both (#2725). Where Node computes a value that tla-ts can't, the check now stops with an error that says so.
