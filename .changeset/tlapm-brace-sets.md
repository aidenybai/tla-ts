---
"tla": patch
---

Fixes how `tla tlapm` reads a set enumeration that starts with `x \in S`. It read `{x \in S /\ T}` as `{x \in (S /\ T)}`, so it proved a different statement from the one that tlapm reads. It now reads `{(x \in S) /\ T}`, as tlapm does. `tla check` still reads it as TLC does.
