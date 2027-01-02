---
"tla": patch
---

The level checker refuses `WITNESS []x`, `TAKE v \in []x` and `PICK v \in []x : P`, as SANY does. It accepted the first two, and left out one of the two errors for `PICK`.
