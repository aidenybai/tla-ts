---
"tla": patch
---

`tla` now keeps at most 16 snapshots of loaded modules in one process. It kept one more for each program that it checked with one import.
