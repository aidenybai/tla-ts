---
"tla": patch
---

Stop `tla tlapm` and `prove` from skipping a step that assigns `a && b` when `b` is false, which could prove a false invariant.
