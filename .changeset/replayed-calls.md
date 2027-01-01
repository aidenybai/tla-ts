---
"tla": patch
---

A contract file such as `largest.tla.ts` runs its module's functions in fewer steps. tla-ts makes no call past the last one that it checks, and it makes a second call once for each state that the first calls reach. The number of states that it prints now counts each call that it makes, as TLC's "states generated" does.
