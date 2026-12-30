---
"tla": patch
---

With `-simulate`, tla-ts no longer repeats work when it checks a behavior against the temporal properties a second time, so a `PrintT` in a property prints fewer duplicate lines and `-coverage` counts are closer to TLC's.
