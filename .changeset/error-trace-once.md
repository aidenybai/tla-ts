---
"tla": patch
---

With `-coverage`, `-simulate` and `-generate` now count the comparisons between the states of a violation's trace as often as TLC does. The counts were off when a step replaced a tuple or a record with a function.
