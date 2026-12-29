---
"tla": patch
---

Checks a file whose function returns a type that grows without end, such as `type Rows<T> = readonly Rows<T[]>[]`. Such a file stopped with `TlaStackLimitError` before, or never finished. tla-ts checks such a type only 8 levels deep, and prints a line that says so.
