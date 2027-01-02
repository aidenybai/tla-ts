---
"tla": patch
---

An `INSTANCE` whose `WITH` names a `LET` definition, an alias or an operator of another instance evaluates it once for each operator it enters, as TLC does. tla-ts evaluated it at every use, which gave other values when the definition reaches `TLCSet`, `TLCGet`, `RandomElement` or `PrintT`.
