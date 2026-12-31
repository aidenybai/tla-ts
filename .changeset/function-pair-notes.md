---
"tla": patch
---

Prints a line for an exported function or method that compares two of its values, or writes to one of them, when `tla` never calls it with one object as both. Before, an invariant that only `compare(both, both)` or `key.compare(key)` breaks passed without a line.
