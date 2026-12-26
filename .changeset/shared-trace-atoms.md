---
"tla": patch
---

`-simulate` checks a spec with several temporal properties faster. It evaluates each state and step predicate once per behavior instead of once for each branch of the temporal formula. `SimpleAllocator` from `tlaplus/Examples` takes 2 to 4 times fewer CPU instructions.
