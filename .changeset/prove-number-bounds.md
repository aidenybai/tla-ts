---
"tla": patch
---

`tla tlapm` now uses what a program has already tested about a number. After `limit >= 1` it no longer follows the path on which `0 >= limit`, so it writes shorter proofs, and a loop on such a path no longer runs without an end.
