---
"tla": patch
---

Evaluate the value given to an instance's constant once when an `ENABLED` in that module reads it several times, as TLC does. A random value could make an invariant fail that holds.
