---
"tla": patch
---

Starts every check with about 0.09 billion fewer CPU instructions, and starts the fast engine with fewer still. `tla` now builds the tables for fingerprints only when a check needs them, and it stops a compile pass as soon as the pass can't succeed.
