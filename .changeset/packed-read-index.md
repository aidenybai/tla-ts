---
"tla": patch
---

`tla` no longer misses a violation where a formula reads a small function that a `LET` or a recursive operator changes with `EXCEPT`, such as `LET f == [levels EXCEPT ![slots[2]] = 0] IN f[slots[1]] = 0`. The check could read the wrong entry and report no error.
