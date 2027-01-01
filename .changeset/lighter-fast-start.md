---
"tla": patch
---

Starts every check with fewer CPU instructions, which matters most for small specs. `tla` now builds the tables for fingerprints only when a check needs them. It also reads a spec that mentions the word "algorithm" with less work, and sets up V8 for several workers only when they start. A spec with symmetry sets up its search with less work too.
