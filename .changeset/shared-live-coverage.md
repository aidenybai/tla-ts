---
"tla": patch
---

Checks temporal properties and fairness faster under `-coverage`. tla-ts now evaluates a liveness check once for each state or step unless the check adds to a cost in the coverage report. `SchedulingAllocator` in `tlaplus/Examples` takes 8 times fewer CPU instructions.
