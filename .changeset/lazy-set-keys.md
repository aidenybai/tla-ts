---
"tla": patch
---

Applying, updating or combining functions now fails as TLC does when an earlier key can't be compared with the key it looks for, such as `[{"a"} -> {1}]` with `[{1} -> {1, 2}]`.
