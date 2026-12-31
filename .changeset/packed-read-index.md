---
"tla": patch
---

Fixes a wrong read in `tla`. A formula could read the wrong entry of a small function that a `LET` or a recursive operator changes with `EXCEPT`, such as `LET f == [levels EXCEPT ![slots[2]] = 0] IN f[slots[1]] = 0`. So `tla` could miss a violation, leave out states, or add states that the spec never reaches, and still report no error.
